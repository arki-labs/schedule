/**
 * DOT adapter for `@arki/schedule` — the `schedule()` entrypoint.
 *
 * `schedule()` is an entrypoint: `.entrypoints(schedule(...))` binds it to the
 * features the app mounted and runs every feature's `schedules(...)` slice,
 * plus any app-level `schedules` passed here. The app lists its features
 * once:
 *
 * ```ts
 * defineApp('shop')
 *   .infra(db({ url }))
 *   .features([billing, reports])           // each lists `schedules(core, [...])` in `.entrypoints(...)`
 *   .entrypoints(schedule({ needs: { db: service<Db>() }, context: ({ db }) => ({ db }) }));
 * ```
 *
 * A feature declares its schedules in one of two forms:
 *
 * - `schedules(core, [{ name, cron | every, handler: s => ... }])` — the
 *   feature owns them. Each handler receives what the feature's entrypoints
 *   get (`usecases` and its `entrypointOnly(...)` needs), typed from the core
 *   with no annotation (a missing need is a compile error). Not durable: a
 *   durable run happens in another process that does not hold these services.
 * - `schedules([defineSchedule(...)])` — handlers receive the driver's
 *   `context`. The features are bound at runtime, so the compiler cannot
 *   check that these schedules expect that context: keep one context type
 *   per app (e.g. via `initSchedule.context<Ctx>()`).
 *
 * `clock: 'host'` hands the clock to the host (a platform cron, an HTTP
 * endpoint): nothing fires on its own; schedules run only through the
 * `scheduler` service the driver provides. `composeSchedules(features,
 * app.services.scheduler)` turns that service into a typed client: the
 * names and each handler's result type come from the features' own
 * declarations.
 */
import { allFeatures, entrypoint, handlerObserverOf, instanceOf, sliceOf } from '@arki/dot/feature';
import { token } from '@arki/dot/unit';
import { is, recordSchema } from '@arki/schema';
import { SCHEDULE_ACTION_META_SCHEMA } from './action-meta.js';
import { SCHEDULE_ERROR_CODES, ScheduleError } from './errors.js';
import { DEFAULT_LOCK_HOLD_MS, defineSchedule, lockDurationMs } from './index.js';
import { assertDurableBackend, assertSingleClock, createScheduleRuntime } from './runtime.js';
/**
 * The durable backend service. `durableScheduler()` from `@arki/queue/dot`
 * provides it under this key; `schedule({ durable: DurableSchedules })`
 * needs it, so the app builder rejects the app when no provider is mounted.
 * It is the adapter's own need, not a feature slice.
 */
export const DurableSchedules = token()('arki.schedule.durable');
// Local alias for the durable need. Dotted so it cannot clash with a
// caller's own `needs` alias.
const DURABLE_ALIAS = 'schedule.durable';
function isDurableScheduler(value) {
    return (typeof value === 'object' &&
        value !== null &&
        'start' in value &&
        typeof value.start === 'function' &&
        'stop' in value &&
        typeof value.stop === 'function');
}
function durableBackend(services) {
    const value = services[DURABLE_ALIAS];
    return isDurableScheduler(value) ? value : undefined;
}
/** `1000` -> `1s`, `1500` -> `1500ms`: the shortest whole unit, for manifest text. */
function formatHold(ms) {
    if (ms >= 3_600_000 && ms % 3_600_000 === 0)
        return `${ms / 3_600_000}h`;
    if (ms >= 60_000 && ms % 60_000 === 0)
        return `${ms / 60_000}m`;
    if (ms >= 1000 && ms % 1000 === 0)
        return `${ms / 1000}s`;
    return `${ms}ms`;
}
/**
 * The manifest line for a locked schedule:
 * `lock ns:key  [store · kind · scope · crash→x · fence y · hold≥1s]`. The
 * `ns:` and the bracket appear only when the locker says its namespace and
 * store. A declaration cannot say them (the locker exists only at boot), so
 * the static action text has just `lock key`; boot completes it with the full
 * line (`dot doctor` shows it).
 */
export function lockSummary(plan) {
    const { locks, key, holdAtLeastMs } = plan;
    const name = locks?.namespace === undefined ? key : `${locks.namespace}:${key}`;
    const store = locks?.store;
    if (store === undefined)
        return `lock ${name}`;
    const { kind, scope, fence, releasedOnCrash } = store.guarantees;
    const parts = [
        store.name,
        kind,
        scope,
        `crash→${releasedOnCrash}`,
        `fence ${fence === false ? 'none' : fence}`,
        ...(holdAtLeastMs > 0 ? [`hold≥${formatHold(holdAtLeastMs)}`] : []),
    ];
    return `lock ${name}  [${parts.join(' · ')}]`;
}
/**
 * What `dot explain` warns about an unlocked schedule. On the in-process
 * clock every replica fires it; on the host's clock nothing fires on its own,
 * but two triggers that overlap can both run.
 */
function noLockSummary(clock) {
    return clock === 'host' ? 'NO LOCK — overlapping triggers can both run' : 'NO LOCK — runs on every replica';
}
function actionForSchedule(schedule, clock, declared) {
    const kind = schedule.cron === undefined ? 'every' : 'cron';
    const address = schedule.cron ?? schedule.every ?? '';
    const plan = declared ??
        (schedule.lock === undefined
            ? undefined
            : { ...schedule.lock, holdAtLeastMs: schedule.lock.holdAtLeastMs ?? DEFAULT_LOCK_HOLD_MS });
    // A durable run reaches one worker through its backend: no lock, nothing to warn about.
    const summary = plan === undefined ? (schedule.durable ? undefined : noLockSummary(clock)) : lockSummary(plan);
    const store = plan?.locks?.store;
    return {
        id: `${schedule.name}.fire`,
        binding: 'schedule',
        direction: 'in',
        address,
        ...(summary === undefined ? {} : { summary }),
        metaSchema: SCHEDULE_ACTION_META_SCHEMA,
        meta: {
            kind,
            ...(schedule.cron === undefined ? {} : { cron: schedule.cron }),
            ...(schedule.every === undefined ? {} : { every: schedule.every }),
            ...(schedule.timezone === undefined ? {} : { timezone: schedule.timezone }),
            overlap: schedule.overlap,
            locked: plan !== undefined,
            // The lock this schedule runs under, so `dot explain` shows which jobs exclude each other.
            ...(plan === undefined ? {} : { lock: plan.key, holdAtLeastMs: plan.holdAtLeastMs }),
            ...(store === undefined ? {} : { lockStore: store.name }),
            durable: schedule.durable,
        },
    };
}
export function scheduleActions(schedules, clock = 'internal') {
    return schedules.map(definition => actionForSchedule(definition, clock));
}
/** The lock a def asks for, if any: the schedule name for `true`, the default hold unless it sets one. */
function lockPlanOf(def) {
    const option = def.lock;
    if (option === undefined)
        return undefined;
    const requested = typeof option === 'object' ? option.key : option === true ? undefined : option;
    const key = requested ?? def.name.trim();
    if (key.trim() === '') {
        throw new ScheduleError({
            code: SCHEDULE_ERROR_CODES.invalidDefinition,
            message: `[schedule] schedule "${def.name}" has an empty lock key.`,
            remediation: 'Use lock: true to lock on the schedule name, or give a non-empty key.',
        });
    }
    const holdAtLeast = typeof option === 'object' ? option.holdAtLeast : undefined;
    return {
        key,
        holdAtLeastMs: holdAtLeast === undefined ? DEFAULT_LOCK_HOLD_MS : lockDurationMs(holdAtLeast),
        ...(requested === undefined ? { byName: true } : {}),
    };
}
function isLocker(value) {
    return is(value, recordSchema) && 'mutex' in value && typeof value.mutex === 'function';
}
/** The feature's `locks` service, read at boot — a missing one fails the boot, not the first tick. */
function locksOf(services, schedule) {
    const locks = is(services, recordSchema) ? Reflect.get(services, 'locks') : undefined;
    if (!isLocker(locks)) {
        throw new ScheduleError({
            code: SCHEDULE_ERROR_CODES.lockServiceMissing,
            message: `[schedule] schedule "${schedule}" declares a lock, but its feature has no "locks" service.`,
            remediation: 'Add locks({ namespace, needs, store }) from @arki/lock/dot to the app .infra(), or need it as `locks`.',
        });
    }
    return locks;
}
function validateFeatureSchedule(def) {
    // The type already forbids it; this backstop catches callers that skip types.
    const durable = def.durable;
    if (durable === true) {
        throw new ScheduleError({
            code: SCHEDULE_ERROR_CODES.durableFeatureSchedule,
            message: `[schedule] feature schedule "${def.name}" cannot be durable.`,
            remediation: 'A durable run happens in another process that does not hold the feature services. Drop durable: true, or declare the schedule with defineSchedule() and schedules([...]) on the driver context.',
        });
    }
    if (def.name !== def.name.trim()) {
        throw new ScheduleError({
            code: SCHEDULE_ERROR_CODES.invalidDefinition,
            message: `[schedule] feature schedule name "${def.name}" has leading or trailing spaces.`,
            remediation: 'Write the name exactly as callers will trigger it, without surrounding spaces.',
        });
    }
    return defineSchedule({
        ...def,
        handler: (services, run) => Promise.resolve(def.handler(services, run)),
    });
}
function featureOwnedSchedules(defs) {
    // Validated at declaration, like defineSchedule(): a bad cron fails at import.
    const validated = defs.map(def => ({
        definition: validateFeatureSchedule(def),
        lockPlan: lockPlanOf(def),
    }));
    return {
        kind: 'schedules',
        key: 'schedules',
        // The driver's clock is not known yet: a host-clock driver rewrites the unlocked text at configure.
        actions: validated.map(({ definition, lockPlan }) => actionForSchedule(definition, 'internal', lockPlan)),
        resolve: services => {
            const observer = observerOf(services);
            return validated.map(({ definition, lockPlan }) => ({
                ...definition,
                handler: (_context, run) => observer.run({ transport: 'schedule', name: definition.name }, () => definition.handler(services, run)),
                ...(lockPlan === undefined ? {} : { lock: boundLock(definition.name, lockPlan, services) }),
            }));
        },
        definitions: defs,
    };
}
/** The unit's handler observer; a bag that is not an object (a hand-made test value) just runs the call. */
function observerOf(services) {
    return handlerObserverOf(is(services, recordSchema) ? services : {});
}
/** The same schedules, each run bracketed by handler events from the declaring unit's observer. */
function observedSchedules(defs, services) {
    const observer = observerOf(services);
    return defs.map(definition => ({
        ...definition,
        handler: (context, run) => observer.run({ transport: 'schedule', name: definition.name }, () => definition.handler(context, run)),
    }));
}
/** The plan joined to the feature's `locks` service. */
function boundLock(schedule, plan, services) {
    const locks = locksOf(services, schedule);
    return { key: plan.key, holdAtLeastMs: plan.holdAtLeastMs, locks, ...(plan.byName === true ? { byName: true } : {}) };
}
function isScheduleDefList(value) {
    return Array.isArray(value);
}
export function schedules(coreOrDefs, defs) {
    if (isScheduleDefList(coreOrDefs)) {
        return {
            kind: 'schedules',
            key: 'schedules',
            actions: scheduleActions(coreOrDefs),
            // The declaring unit's observer: runs emit handler events as that feature (or as `schedule` for app-level lists).
            resolve: (services) => observedSchedules(coreOrDefs, services),
            definitions: coreOrDefs,
        };
    }
    // The core is a type witness: the feature hands its own services to `resolve`.
    if (defs === undefined) {
        throw new ScheduleError({
            code: SCHEDULE_ERROR_CODES.invalidDefinition,
            message: '[schedule] schedules(core, defs) was called without defs.',
            remediation: 'Pass the schedule list as the second argument: schedules(core, [{ name, cron, handler }]).',
        });
    }
    return featureOwnedSchedules(defs);
}
function isScheduleList(value) {
    return (Array.isArray(value) &&
        value.every((item) => typeof item === 'object' &&
            item !== null &&
            'name' in item &&
            typeof item.name === 'string' &&
            'handler' in item &&
            typeof item.handler === 'function'));
}
function collectFeatureSchedules(ctx, features) {
    const collected = [];
    for (const f of features) {
        const defs = sliceOf(ctx, f)['schedules'];
        if (defs === undefined)
            continue;
        if (!isScheduleList(defs)) {
            throw new ScheduleError({
                code: SCHEDULE_ERROR_CODES.invalidDefinition,
                message: `[schedule] feature "${f.name}" published a "schedules" slice that is not a list of schedules.`,
                remediation: 'Declare feature schedules with schedules([...]) or schedules(core, [...]) from @arki/schedule/dot.',
            });
        }
        // Only an instance ('reports#eu') gets a qualified name; a plain feature's names, and the lock
        // keys hashed from them, must stay byte-identical.
        const instance = instanceOf(f.name);
        for (const def of defs) {
            if (instance === undefined) {
                collected.push(def);
                continue;
            }
            const name = `${def.name}#${instance}`;
            // A default lock key follows the name (own lock per instance); a custom key is shared on purpose.
            const lock = def.lock !== undefined && 'byName' in def.lock && def.lock.byName === true
                ? { ...def.lock, key: name }
                : def.lock;
            const qualified = { ...def, name, declaredName: def.name, ...(lock === undefined ? {} : { lock }) };
            collected.push(qualified);
        }
    }
    return collected;
}
/** The ids of a `schedules` slice's actions that declare no lock and are not durable. */
function unlockedActionIds(slice) {
    if (!('actions' in slice) || !Array.isArray(slice.actions))
        return [];
    return slice.actions.flatMap((action) => typeof action === 'object' &&
        action !== null &&
        'id' in action &&
        typeof action.id === 'string' &&
        'summary' in action &&
        action.summary === noLockSummary('internal')
        ? [action.id]
        : []);
}
function schedulerService(clock, names, runtime) {
    const known = new Set(names);
    return {
        clock,
        names,
        async trigger(name) {
            if (!known.has(name))
                return { name, status: 'unknown' };
            return runtime.trigger(name);
        },
    };
}
export function schedule(options) {
    const own = options.schedules ?? [];
    const clock = options.clock ?? 'internal';
    const needs = {
        ...options.needs,
        ...(options.durable === undefined ? {} : { [DURABLE_ALIAS]: options.durable }),
    };
    const actions = scheduleActions(own, clock);
    // Erasure seam: the needs record is runtime-built (own needs + the
    // optional durable alias); the overloads carry the precise shape.
    return entrypoint.fromFeatures({
        name: 'schedule',
        needs,
        state: () => ({ runtime: undefined }),
        // App-level schedules only: feature schedules already joined each
        // feature's manifest through their `schedules(...)` slice.
        actions,
        configure(ctx) {
            ctx.registerProjection({
                format: 'schedule-table',
                binding: 'schedule',
                module: '@arki/schedule/projection',
            });
            ctx.declareProvides('schedule-runtime');
            if (clock === 'host') {
                // Feature schedules declared before the driver knew its clock: fix the unlocked warning.
                for (const f of ctx.$features) {
                    for (const slice of f.entrypoints) {
                        for (const action of slice.key === 'schedules' ? unlockedActionIds(slice) : []) {
                            ctx.describeAction(action, { summary: noLockSummary(clock) });
                        }
                    }
                }
            }
        },
        provides: {
            scheduler: ctx => {
                const durable = durableBackend(ctx);
                const all = [
                    ...observedSchedules(own, ctx),
                    ...collectFeatureSchedules(ctx, ctx.$features),
                ];
                for (const definition of all) {
                    const lock = definition.lock;
                    // A locker that can say its store lets the action show the whole line: `dot doctor` prints it.
                    if (lock?.locks.store === undefined)
                        continue;
                    ctx.$describeAction(`${definition.declaredName ?? definition.name}.fire`, {
                        summary: lockSummary({
                            key: lock.key,
                            holdAtLeastMs: lock.holdAtLeastMs ?? DEFAULT_LOCK_HOLD_MS,
                            locks: lock.locks,
                        }),
                    });
                }
                assertSingleClock(all, durable, clock);
                assertDurableBackend(all, durable);
                const shared = {
                    clock,
                    ...(options.jitterMs === undefined ? {} : { jitterMs: options.jitterMs }),
                    ...(durable === undefined ? {} : { durable }),
                };
                const context = options.context;
                const created = context === undefined
                    ? createScheduleRuntime({
                        // Erasure seam: public overloads only allow missing context for `TContext = undefined`.
                        schedules: all,
                        ...shared,
                    })
                    : createScheduleRuntime({
                        schedules: all,
                        ...shared,
                        createContext: () => context(ctx),
                    });
                ctx.$state.runtime = created;
                return schedulerService(clock, all.map(definition => definition.name), created);
            },
        },
        start({ $state }) {
            return $state.runtime?.start();
        },
        async stop({ $state }) {
            await $state.runtime?.stop();
        },
        async dispose({ $state }) {
            await $state.runtime?.stop();
            $state.runtime = undefined;
        },
    });
}
/** The names a `schedules(core, defs)` slice declared; `[]` for any other slice. */
function declaredNames(slice) {
    if (slice.key !== 'schedules' || !('definitions' in slice) || !Array.isArray(slice.definitions))
        return [];
    return slice.definitions.flatMap((definition) => is(definition, recordSchema) && 'name' in definition && typeof definition.name === 'string'
        ? [definition.name]
        : []);
}
/**
 * A typed client over the `scheduler` service: `trigger` accepts only the
 * names the features declared with `schedules(core, defs)` — nested
 * children included — and a `ran`
 * outcome's `value` is that handler's resolved return type. Throws a coded
 * error when the scheduler does not run one of those schedules (the
 * features were not mounted on this app).
 *
 * ```ts
 * const schedules = composeSchedules(features, app.services.scheduler);
 * const outcome = await schedules.trigger('send-digest');
 * ```
 */
export function composeSchedules(features, scheduler) {
    const served = new Set(scheduler.names);
    for (const f of allFeatures(features)) {
        const instance = instanceOf(f.name);
        for (const declared of f.entrypoints.flatMap(slice => declaredNames(slice))) {
            const name = instance === undefined ? declared : `${declared}#${instance}`;
            if (served.has(name))
                continue;
            throw new ScheduleError({
                code: SCHEDULE_ERROR_CODES.scheduleNotServed,
                message: `[schedule] feature "${f.name}" declares schedule "${name}", but the scheduler does not run it.`,
                remediation: 'Pass the same features the app mounts with .features([...]), and the scheduler of an app that serves schedule(...).',
            });
        }
    }
    return {
        trigger(name) {
            // Erasure seam: the scheduler service is untyped at runtime; the
            // feature tuple carries each handler's result type for this name.
            return scheduler.trigger(name);
        },
    };
}
export { SCHEDULE_ACTION_META_SCHEMA } from './action-meta.js';
//# sourceMappingURL=dot.js.map