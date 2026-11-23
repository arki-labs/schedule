import { ROOT_CONTEXT } from '@opentelemetry/api';
import { Cron } from 'croner';
import { z } from 'zod';
import { isFailure, UnexpectedDefect } from '@arki/failure';
import { getLogger } from '@arki/log';
import { lockCodeSchema, SCHEDULE_ERROR_CODES, ScheduleDurableStartFailed, ScheduleError, ScheduleLockFailed, } from './errors.js';
import { DEFAULT_LOCK_HOLD_MS, parseEveryInterval } from './index.js';
import { observe, observeSchedule } from './telemetry.js';
const debugSchedule = getLogger('arki:schedule');
const log = getLogger('arki:schedule');
/** A `LockError`-like failure: only its string `code` is read, without importing the lock library. */
const lockErrorSchema = z.object({ code: z.string() });
/** The `code` of a `LockError`-like failure, or `undefined` when the value has none. */
function lockErrorCode(error) {
    const parsed = lockErrorSchema.safeParse(error);
    return parsed.success ? parsed.data.code : undefined;
}
function hasUnref(value) {
    return 'unref' in value;
}
function unref(timer) {
    if (hasUnref(timer))
        timer.unref();
}
function randomDelay(max) {
    if (max <= 0)
        return 0;
    return Math.floor(Math.random() * (max + 1));
}
/** What `start()` resolves when there is nothing to report. */
// eslint-disable-next-line unicorn/no-useless-undefined -- the resolved value is the `undefined` half of start()'s result type
const STARTED_CLEAN = Promise.resolve(undefined);
function ignorePromiseSettlement() {
    return;
}
function assertUniqueSchedules(schedules) {
    const seen = new Set();
    for (const schedule of schedules) {
        if (seen.has(schedule.name)) {
            throw new ScheduleError({
                code: SCHEDULE_ERROR_CODES.duplicateSchedule,
                message: `[schedule] schedule "${schedule.name}" is declared more than once.`,
                remediation: 'Schedule names must be unique within one schedule(...) plugin.',
            });
        }
        seen.add(schedule.name);
    }
}
/**
 * A durable schedule needs a durable backend. Thrown at Dot boot by the
 * `schedule()` plugin and at `start()` by a bare runtime.
 */
export function assertDurableBackend(schedules, durable) {
    if (durable !== undefined)
        return;
    const first = schedules.find(schedule => schedule.durable);
    if (first === undefined)
        return;
    throw new ScheduleError({
        code: SCHEDULE_ERROR_CODES.durableBackendMissing,
        message: `[schedule] schedule "${first.name}" is durable, but no durable backend is available.`,
        remediation: 'Mount durableScheduler({ connection }) from @arki/queue/dot before schedule(...) and pass durable: DurableSchedules to schedule(...), or drop durable: true from the schedule.',
    });
}
/**
 * A host clock and a durable backend would both fire the same schedule.
 * Thrown at Dot boot by the `schedule()` plugin and at construction by a
 * bare runtime.
 */
export function assertSingleClock(schedules, durable, clock) {
    if (clock !== 'host')
        return;
    const first = schedules.find(schedule => schedule.durable);
    if (first === undefined && durable === undefined)
        return;
    throw new ScheduleError({
        code: SCHEDULE_ERROR_CODES.durableWithHostClock,
        message: first === undefined
            ? `[schedule] clock: 'host' was given a durable backend; the host and the backend would both fire schedules.`
            : `[schedule] schedule "${first.name}" is durable, but clock: 'host' lets only the host fire schedules.`,
        remediation: "With clock: 'host', drop durable: true from every schedule and do not pass a durable backend. Use the internal clock to run durable schedules.",
    });
}
export function createScheduleRuntime(options) {
    assertUniqueSchedules(options.schedules);
    const clock = options.clock ?? 'internal';
    assertSingleClock(options.schedules, options.durable, clock);
    const byName = new Map(options.schedules.map(schedule => [schedule.name, schedule]));
    const running = new Map();
    const cronJobs = [];
    const timers = [];
    const inflight = new Set();
    let stopped = false;
    let handlerFailures = 0;
    let lockContention = 0;
    let lockFailures = 0;
    let lockLost = 0;
    let durableStarted = false;
    /**
     * A schedule with its own lock (`lock:` in `schedules(core, …)`): the lock
     * is held for the whole handler, however long it runs, and for at least
     * `holdAtLeastMs` (the store releases only after that). `tryRun` resolves
     * after the release, so this run, and a shutdown drain waiting on it, end
     * only then.
     */
    async function runExclusive(schedule, lock) {
        // Set once the handler has finished: from then on its outcome stands, even if the lock is lost in the hold.
        let finished;
        try {
            const locked = await lock.locks.mutex(lock.key).tryRun(async (held) => {
                finished = await runHandler(schedule, held);
                return finished;
            }, { holdAtLeast: lock.holdAtLeastMs ?? DEFAULT_LOCK_HOLD_MS });
            if (!isFailure(locked))
                return locked;
            // Only explicit contention may skip work. Store failure and lost ownership are never busy.
            if (locked.code !== 'lock.held') {
                if (locked.code === 'lock.lost' && finished !== undefined) {
                    lockLost += 1;
                    return finished;
                }
                if (locked.code === 'lock.lost')
                    lockLost += 1;
                else
                    lockFailures += 1;
                const parsed = lockCodeSchema.safeParse(locked.code.startsWith('lock.') ? locked.code.slice(5) : undefined);
                const cause = UnexpectedDefect.is(locked) ? locked : parsed.success
                    ? ScheduleLockFailed({ lockCode: parsed.data }, { cause: locked })
                    : UnexpectedDefect({ cause: locked });
                return { name: schedule.name, status: 'lock-failed', cause };
            }
            lockContention += 1;
            observe(() => debugSchedule.debug('[{scheduleName}] lock {lockKey} is held elsewhere; skipped', {
                scheduleName: schedule.name,
                lockKey: lock.key,
            }));
            return { name: schedule.name, status: 'skipped-lock' };
        }
        catch (error) {
            // runHandler reports handler errors as `handler-failed` and never throws,
            // so whatever lands here came from taking, keeping or releasing the lock.
            const code = observe(() => lockErrorCode(error));
            if (code === 'lost' && finished !== undefined) {
                lockLost += 1;
                observe(() => log.warn('lock lost during the hold — another replica may run this tick', {
                    schedule: schedule.name,
                    lock: lock.key,
                }));
                return finished;
            }
            if (code === 'lost')
                lockLost += 1;
            else
                lockFailures += 1;
            const lockCode = lockCodeSchema.safeParse(code);
            const cause = lockCode.success
                ? ScheduleLockFailed({ lockCode: lockCode.data }, { cause: error })
                : UnexpectedDefect({ cause: error });
            observe(() => log.error('schedule lock failed', { schedule: schedule.name, code: cause.code }));
            return { name: schedule.name, status: 'lock-failed', cause };
        }
    }
    /** `parent` omitted: the run nests under the caller (`trigger`). */
    function run(schedule, parent) {
        return observeSchedule(schedule.name, () => execute(schedule), parent);
    }
    /**
     * A tick the runtime fires itself (timer, cron, durable backend) starts a new trace. Its callback carries
     * the async context that armed it (in Dot, the ended `dot.unit.start` span), and a background job is not
     * part of app startup.
     */
    function runTick(schedule) {
        return run(schedule, ROOT_CONTEXT);
    }
    async function execute(schedule) {
        if (stopped)
            return { name: schedule.name, status: 'unavailable' };
        const active = running.get(schedule.name) ?? 0;
        if (schedule.overlap === 'skip' && active > 0) {
            return { name: schedule.name, status: 'skipped-overlap' };
        }
        // Reserve the slot before the first await: a second trigger arriving
        // while the lock call is pending must see this run as active.
        running.set(schedule.name, active + 1);
        try {
            if (schedule.lock !== undefined)
                return await runExclusive(schedule, schedule.lock);
            return await runHandler(schedule);
        }
        finally {
            const nextActive = (running.get(schedule.name) ?? 1) - 1;
            if (nextActive <= 0) {
                running.delete(schedule.name);
            }
            else {
                running.set(schedule.name, nextActive);
            }
        }
    }
    async function runHandler(schedule, held) {
        try {
            const scheduleContext = options.createContext === undefined ? undefined : await options.createContext();
            const value = await schedule.handler(scheduleContext, held === undefined ? {} : { lock: { signal: held.signal, fence: held.fence } });
            if (UnexpectedDefect.is(value))
                return recordHandlerFailure(schedule.name, value);
            if (isFailure(value)) {
                handlerFailures += 1;
                return { name: schedule.name, status: 'refused', failure: value };
            }
            return { name: schedule.name, status: 'ran', value };
        }
        catch (error) {
            return recordHandlerFailure(schedule.name, error);
        }
    }
    function recordHandlerFailure(scheduleName, error) {
        handlerFailures += 1;
        const cause = UnexpectedDefect.is(error) ? error : UnexpectedDefect({ cause: error });
        observe(() => debugSchedule.debug('[{scheduleName}] handler failed', { scheduleName }));
        observe(() => log.error('schedule handler failed', { schedule: scheduleName, code: cause.code }));
        return { name: scheduleName, status: 'handler-failed', cause };
    }
    function trackPromise(promise) {
        const drained = promise.then(ignorePromiseSettlement, ignorePromiseSettlement);
        inflight.add(drained);
        void drained.finally(() => {
            inflight.delete(drained);
        });
        return promise;
    }
    function track(schedule) {
        void trackPromise(runTick(schedule));
    }
    function armEvery(schedule) {
        const every = schedule.every;
        if (every === undefined)
            return;
        const intervalMs = parseEveryInterval(every);
        const armNext = () => {
            if (stopped)
                return;
            const timer = setTimeout(() => {
                track(schedule);
                armNext();
            }, intervalMs + randomDelay(options.jitterMs ?? 0));
            unref(timer);
            timers.push(timer);
        };
        armNext();
    }
    function durableRegistration(schedule) {
        const runOnce = () => trackPromise(runTick(schedule));
        if (schedule.cron !== undefined) {
            return [
                {
                    name: schedule.name,
                    cron: schedule.cron,
                    ...(schedule.timezone === undefined ? {} : { timezone: schedule.timezone }),
                    run: runOnce,
                },
            ];
        }
        if (schedule.every !== undefined) {
            return [{ name: schedule.name, everyMs: parseEveryInterval(schedule.every), run: runOnce }];
        }
        return [];
    }
    async function startDurable(durable, schedules) {
        durableStarted = true;
        try {
            await trackPromise(durable.start(schedules.flatMap(schedule => durableRegistration(schedule))));
            return undefined;
        }
        catch (error) {
            const failure = ScheduleDurableStartFailed({ cause: error });
            observe(() => log.error('schedule durable registration failed', {
                schedules: schedules.map(schedule => schedule.name).join(','),
                code: failure.code,
            }));
            return failure;
        }
    }
    return {
        start() {
            if (stopped)
                return STARTED_CLEAN;
            // The host owns the clock: nothing is armed; runs come only from trigger.
            if (clock === 'host')
                return STARTED_CLEAN;
            assertDurableBackend(options.schedules, options.durable);
            const durableSchedules = options.schedules.filter(schedule => schedule.durable);
            const durableStart = options.durable !== undefined && durableSchedules.length > 0
                ? startDurable(options.durable, durableSchedules)
                : STARTED_CLEAN;
            for (const schedule of options.schedules) {
                if (schedule.durable)
                    continue;
                if (schedule.cron === undefined) {
                    armEvery(schedule);
                    continue;
                }
                cronJobs.push(new Cron(schedule.cron, {
                    name: schedule.name,
                    timezone: schedule.timezone,
                    unref: true,
                }, () => {
                    track(schedule);
                }));
            }
            return durableStart;
        },
        async stop() {
            stopped = true;
            for (const job of cronJobs)
                job.stop();
            for (const timer of timers)
                clearTimeout(timer);
            // Closing the backend waits for an active durable run and cancels a
            // registration still waiting on the store, so inflight can drain.
            if (durableStarted)
                await options.durable?.stop();
            await Promise.allSettled(inflight);
        },
        async trigger(name) {
            const schedule = byName.get(name);
            if (schedule === undefined) {
                throw new ScheduleError({
                    code: SCHEDULE_ERROR_CODES.invalidDefinition,
                    message: `[schedule] schedule "${name}" is not registered.`,
                    remediation: 'Trigger only schedules listed in this runtime.',
                });
            }
            return trackPromise(run(schedule));
        },
        get handlerFailures() {
            return handlerFailures;
        },
        get lockContention() {
            return lockContention;
        },
        get lockFailures() {
            return lockFailures;
        },
        get lockLost() {
            return lockLost;
        },
    };
}
//# sourceMappingURL=runtime.js.map