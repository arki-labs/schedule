import type { Failure, FailureIn } from '@arki/failure';
import { UnexpectedDefect } from '@arki/failure';
import type { SCHEDULE_RUNTIME_FAILURES } from './errors.js';
import type { ScheduleDef } from './index.js';
import { ScheduleDurableStartFailed } from './errors.js';
/**
 * One durable schedule handed to a {@link DurableScheduler}. Exactly one of
 * `cron` or `everyMs` is set. `run` executes the handler with the schedule's
 * context and resolves the same result `trigger` reports.
 */
export type DurableScheduleRegistration = {
    readonly name: string;
    readonly cron: string;
    readonly timezone?: string;
    readonly run: () => Promise<ScheduleRunResult>;
} | {
    readonly name: string;
    readonly everyMs: number;
    readonly run: () => Promise<ScheduleRunResult>;
};
/**
 * The port a durable backend implements (`@arki/queue` ships the BullMQ one).
 * `start` registers every durable schedule and begins running them; `stop`
 * stops running them and must be safe to call more than once.
 */
export type DurableScheduler = {
    readonly start: (schedules: readonly DurableScheduleRegistration[]) => Promise<void>;
    readonly stop: () => Promise<void>;
};
/**
 * Who fires the schedules. `internal` (default): in-process timers, plus the
 * durable backend for `durable: true` schedules. `host`: nothing fires on its
 * own — the host (a platform cron, an HTTP endpoint) calls `trigger`.
 */
export type ScheduleClock = 'internal' | 'host';
type ScheduleRuntimeBaseOptions<TContext> = {
    readonly schedules: readonly ScheduleDef<TContext>[];
    readonly jitterMs?: number;
    /** Backend for schedules declared with `durable: true`. Required when any exists. */
    readonly durable?: DurableScheduler;
    /** Default `'internal'`. `'host'` arms no timers and allows no durable schedule or backend. */
    readonly clock?: ScheduleClock;
};
type ScheduleRuntimeContextOptions<TContext> = {
    readonly createContext: () => TContext | Promise<TContext>;
} | ([TContext] extends [undefined] ? {
    readonly createContext?: () => TContext | Promise<TContext>;
} : never);
export type ScheduleRuntimeOptions<TContext = undefined> = ScheduleRuntimeBaseOptions<TContext> & ScheduleRuntimeContextOptions<TContext>;
/**
 * What one run reports. `ran` keeps the handler's resolved value; a failure
 * keeps its cause; `unavailable` means the runtime was already stopped.
 */
export type ScheduleRefusal<T> = Exclude<FailureIn<T>, ReturnType<typeof UnexpectedDefect>>;
export type ScheduleRunResult<T = unknown> = {
    readonly name: string;
    readonly status: 'ran';
    readonly value: Exclude<T, Failure>;
} | {
    readonly name: string;
    readonly status: 'refused';
    readonly failure: ScheduleRefusal<T>;
} | {
    readonly name: string;
    readonly status: 'skipped-overlap' | 'skipped-lock';
} | {
    readonly name: string;
    readonly status: 'handler-failed';
    readonly cause: ReturnType<typeof UnexpectedDefect>;
} | {
    readonly name: string;
    readonly status: 'lock-failed';
    readonly cause: ReturnType<(typeof SCHEDULE_RUNTIME_FAILURES)[keyof typeof SCHEDULE_RUNTIME_FAILURES]>;
} | {
    readonly name: string;
    readonly status: 'unavailable';
};
/** A run result, or `unknown` when no schedule has that name (the `scheduler` service's `trigger`). */
export type ScheduleOutcome<T> = ScheduleRunResult<T> | {
    readonly name: string;
    readonly status: 'unknown';
};
export type ScheduleRunStatus = ScheduleRunResult['status'];
/** A named definition is the sole source of its resolved handler result. */
type RuntimeValueOf<TDefinitions extends readonly ScheduleDef<never>[], TName extends string> = TDefinitions[number] extends infer TDefinition ? TDefinition extends ScheduleDef<never> ? TName extends TDefinition['name'] ? Awaited<ReturnType<TDefinition['handler']>> : never : never : never;
export type ScheduleRuntime<TDefinitions extends readonly ScheduleDef<never>[] = readonly ScheduleDef<never>[]> = {
    /**
     * Arm the in-process timers, then register the durable schedules. Resolves
     * `schedule.durable_start_failed` when the durable backend refuses, so the
     * caller (the Dot `start` hook) fails at start instead of running without
     * its durable schedules. In-process timers are armed before the first await.
     */
    start(): Promise<ReturnType<typeof ScheduleDurableStartFailed> | undefined>;
    /** Stop firing, refuse new triggers (`unavailable`) and wait for accepted runs to finish. */
    stop(): Promise<void>;
    /** Returned business refusals and supervised handler defects. Scheduling skips do not increment this. */
    readonly handlerFailures: number;
    /** Runs skipped because another holder had the lock (`skipped-lock`). */
    readonly lockContention: number;
    /** Runs that never started: the lock store failed taking the lock. */
    readonly lockFailures: number;
    /**
     * Runs whose lock was lost during the run or the hold. Lost while the
     * handler ran: `lock-failed`. Lost after it finished, during the hold: the
     * handler's outcome stands.
     */
    readonly lockLost: number;
} & (string extends TDefinitions[number]['name'] ? {
    trigger(name: string): Promise<ScheduleRunResult>;
} : {
    /** Runs before start, refuses after stop, and rejects undeclared names at compile time. */
    trigger<TName extends TDefinitions[number]['name']>(name: TName): Promise<ScheduleRunResult<RuntimeValueOf<TDefinitions, TName>>>;
});
/**
 * A durable schedule needs a durable backend. Thrown at Dot boot by the
 * `schedule()` plugin and at `start()` by a bare runtime.
 */
export declare function assertDurableBackend<TContext>(schedules: readonly ScheduleDef<TContext>[], durable: DurableScheduler | undefined): void;
/**
 * A host clock and a durable backend would both fire the same schedule.
 * Thrown at Dot boot by the `schedule()` plugin and at construction by a
 * bare runtime.
 */
export declare function assertSingleClock<TContext>(schedules: readonly ScheduleDef<TContext>[], durable: DurableScheduler | undefined, clock: ScheduleClock): void;
export declare function createScheduleRuntime<const TDefinitions extends readonly ScheduleDef<undefined>[]>(options: ScheduleRuntimeOptions<undefined> & {
    readonly schedules: TDefinitions;
}): ScheduleRuntime<TDefinitions>;
export declare function createScheduleRuntime<TContext, const TDefinitions extends readonly ScheduleDef<TContext>[] = readonly ScheduleDef<TContext>[]>(options: ScheduleRuntimeOptions<TContext> & {
    readonly schedules: TDefinitions;
}): ScheduleRuntime<TDefinitions>;
export {};
//# sourceMappingURL=runtime.d.ts.map