import type { LockRunFailure } from '@arki/lock';
import type { Failure } from '@arki/failure';
import type { CheckedStages, ContextAfter, StageRefusals } from './with.js';
export type ScheduleInterval = `${number}${'s' | 'm' | 'h'}`;
export type ScheduleOverlap = 'skip' | 'concurrent';
type BaseScheduleOptions = {
    readonly name: string;
    readonly timezone?: string;
    readonly overlap?: ScheduleOverlap;
    /**
     * `true` hands this schedule to a durable backend (a BullMQ job scheduler
     * through `@arki/queue`): workers distribute ticks across replicas. A tick
     * missed while down runs when a worker comes back. Delivery is at least once;
     * handlers must make external effects idempotent.
     * Default `false`: an in-process timer that skips ticks missed while down.
     */
    readonly durable?: boolean;
};
/**
 * What a handler learns about the lock it runs under. Present only when the
 * schedule declared a `lock`. `signal` aborts when the lock is known lost, so a
 * long job can stop; `fence` is the store's fencing token (`undefined` on a
 * store that hands none out).
 */
export type ScheduleLock = {
    readonly signal: AbortSignal;
    readonly fence: bigint | undefined;
};
/**
 * The second handler argument. `lock` is optional (not tied to the schedule's
 * declaration) because a schedule's handler type is shared by locked and
 * unlocked schedules.
 */
export type ScheduleRun = {
    readonly lock?: ScheduleLock;
};
/** The handler's resolved value is kept on a `ran` result (`ScheduleRunResult`). */
type ScheduleHandler<TContext, TResult> = (ctx: TContext, run: ScheduleRun) => Promise<TResult>;
type BaseScheduleOptionsWithContext<TContext, TResult, TName extends string> = Omit<BaseScheduleOptions, 'name'> & {
    readonly name: TName;
    readonly handler: ScheduleHandler<TContext, TResult>;
};
/** The definition options for a handler that receives `THandlerContext`. */
type ScheduleOptionsOf<THandlerContext, TResult, TName extends string> = (BaseScheduleOptionsWithContext<THandlerContext, TResult, TName> & {
    readonly cron: string;
    readonly every?: never;
}) | (BaseScheduleOptionsWithContext<THandlerContext, TResult, TName> & {
    readonly every: ScheduleInterval;
    readonly cron?: never;
});
export type DefineScheduleOptions<TContext = undefined, TResult = unknown, TName extends string = string> = ScheduleOptionsOf<TContext, TResult, TName> & {
    /** Steps and arounds to run before the handler. See the `with` overload of {@link defineSchedule}. */
    readonly with?: never;
};
/** A number of milliseconds, or a string with unit `ms`, `s`, `m` or `h`: the same shape `@arki/lock` takes. */
export type LockDuration = number | `${number}${'ms' | 's' | 'm' | 'h'}`;
/** The callback value or the lock provider's canonical failure protocol. The runtime distinguishes contention from failed ownership. */
export type LockerRun<T, F extends Failure = LockRunFailure> = T | F;
/**
 * The lock port, and all a `lock:` schedule needs: `mutex(key).tryRun` runs
 * `fn` only if nobody holds `key`, holds `key` until `fn` settles (and at least
 * `holdAtLeast`), and resolves after the release. Structural, so this package
 * needs no lock library: the `Locks` returned by `createLocks` or the `locks`
 * service of `locks(...)` from `@arki/lock/dot` fits with any store.
 * `namespace` and `store` are optional: when present they put the key space and
 * the store's promises into the manifest text.
 */
export type Locker<F extends Failure = LockRunFailure> = {
    mutex(key: string): {
        tryRun<T>(fn: (lock: ScheduleLock) => T | Promise<T>, opts?: {
            readonly holdAtLeast?: LockDuration;
        }): Promise<LockerRun<Awaited<T>, F>>;
    };
    readonly namespace?: string;
    readonly store?: {
        readonly name: string;
        readonly guarantees: {
            readonly kind: string;
            readonly scope: string;
            readonly fence: string | false;
            readonly releasedOnCrash: string;
        };
    };
};
/** How long a lock stays held after the job started, when the schedule does not say. See `holdAtLeast` on feature schedules. */
export declare const DEFAULT_LOCK_HOLD_MS = 1000;
/** Milliseconds in a {@link LockDuration}. */
export declare function lockDurationMs(value: LockDuration): number;
export type ScheduleDef<TContext = undefined, TResult = unknown, TName extends string = string> = {
    readonly name: TName;
    readonly cron?: string;
    readonly every?: ScheduleInterval;
    readonly timezone?: string;
    readonly overlap: ScheduleOverlap;
    readonly durable: boolean;
    readonly handler: ScheduleHandler<TContext, TResult>;
    /**
     * Run only while holding `key` in `locks`; a run that finds it held is
     * `skipped-lock`. Bound by `schedules(core, [{ lock }])` at boot. The key is
     * held while the handler runs, however long, and for at least
     * `holdAtLeastMs` after it started (default {@link DEFAULT_LOCK_HOLD_MS}).
     */
    readonly lock?: {
        readonly key: string;
        readonly locks: Locker;
        readonly holdAtLeastMs?: number;
    };
};
export declare function parseEveryInterval(value: ScheduleInterval): number;
export declare function defineSchedule<TContext = undefined, TResult = unknown, const TName extends string = string>(options: DefineScheduleOptions<TContext, TResult, TName>): ScheduleDef<TContext, TResult, TName>;
/**
 * With `with: [...]`: steps and arounds, plain functions listed directly, run in
 * declaration order before the handler (an around wraps everything after it and
 * the handler). Each element is checked against the context built so far; the
 * handler's context is `TContext` plus every step's additions. A step that
 * returns a `Failure` refuses the run: the handler does not run and the run is
 * `refused`, with that failure, like a handler that returned it.
 */
export declare function defineSchedule<TContext = undefined, TResult = unknown, const TName extends string = string, const TWith extends readonly unknown[] = readonly []>(options: ScheduleOptionsOf<ContextAfter<TContext, TWith>, TResult, TName> & {
    readonly with: TWith & CheckedStages<TContext, TWith>;
}): ScheduleDef<TContext, TResult | StageRefusals<TWith>, TName>;
export { ScheduleDurableStartFailed, ScheduleError, ScheduleLockFailed, SCHEDULE_ERROR_CODES, SCHEDULE_RUNTIME_FAILURES } from './errors.js';
export type { DurableScheduleRegistration, DurableScheduler, ScheduleClock, ScheduleOutcome, ScheduleRefusal, ScheduleRunResult, ScheduleRunStatus, } from './runtime.js';
export type { ScheduleAround, ScheduleStage, ScheduleStep } from './with.js';
export type ScheduleBuilder<TContext> = {
    define<TResult, const TName extends string>(options: DefineScheduleOptions<TContext, TResult, TName>): ScheduleDef<TContext, TResult, TName>;
    define<TResult, const TName extends string, const TWith extends readonly unknown[]>(options: ScheduleOptionsOf<ContextAfter<TContext, TWith>, TResult, TName> & {
        readonly with: TWith & CheckedStages<TContext, TWith>;
    }): ScheduleDef<TContext, TResult | StageRefusals<TWith>, TName>;
};
export declare const initSchedule: {
    context<TContext>(): {
        create(): ScheduleBuilder<TContext>;
    };
    create(): ScheduleBuilder<undefined>;
};
//# sourceMappingURL=index.d.ts.map