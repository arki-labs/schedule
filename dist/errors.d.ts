import { z } from 'zod';
export declare const SCHEDULE_ERROR_CODES: {
    /**
     * A schedule definition has an invalid name, timing or configuration.
     * @fix Correct the schedule name, timing and configuration reported by the error; trigger only registered schedules.
     * @verify bun run test -- src/schedule.test.ts src/outcomes.test.ts src/feature-schedules.test.ts src/schedule-locks.test.ts
     */
    readonly invalidDefinition: 'ARKI_SCHEDULE_E001';
    /**
     * Two schedules use the same name in one schedule plugin.
     * @fix Give each schedule a unique name within the schedule plugin.
     * @verify bun run test -- src/schedule.test.ts src/outcomes.test.ts src/feature-schedules.test.ts src/schedule-locks.test.ts
     */
    readonly duplicateSchedule: 'ARKI_SCHEDULE_E002';
    /**
     * Retired code for a schedule handler that threw during execution.
     * @fix Inspect the schedule handler failure and repair its private cause before triggering again; this legacy code is no longer emitted by the runtime.
     * @verify bun run test -- src/schedule.test.ts src/outcomes.test.ts src/feature-schedules.test.ts src/schedule-locks.test.ts
     */
    readonly handlerFailure: 'ARKI_SCHEDULE_E003';
    /**
     * Retired code for a lock provider that failed to acquire a schedule lock.
     * @fix Inspect the lock provider and restore lock acquisition before triggering again; current runtimes return schedule.lock_failed instead.
     * @verify bun run test -- src/schedule.test.ts src/outcomes.test.ts src/feature-schedules.test.ts src/schedule-locks.test.ts
     */
    readonly lockAcquireFailure: 'ARKI_SCHEDULE_E004';
    /**
     * A durable schedule has no durable backend.
     * @fix Mount durableScheduler from @arki/queue/dot and pass its durable backend, or remove durable: true.
     * @verify bun run test -- src/schedule.test.ts src/outcomes.test.ts src/feature-schedules.test.ts src/schedule-locks.test.ts
     */
    readonly durableBackendMissing: 'ARKI_SCHEDULE_E005';
    /** A feature-owned schedule (`schedules(needs, defs)`) declared `durable: true`.
     * @fix Remove durable: true from the feature-owned schedule or declare a driver-context durable schedule.
     * @verify bun run test -- src/schedule.test.ts src/outcomes.test.ts src/feature-schedules.test.ts src/schedule-locks.test.ts
     */
    readonly durableFeatureSchedule: 'ARKI_SCHEDULE_E006';
    /** `clock: 'host'` combined with a durable schedule or backend: two clocks would fire it.
     * @fix Use the scheduler clock with durable schedules, or remove the durable backend and durable declarations when the host owns timing.
     * @verify bun run test -- src/schedule.test.ts src/outcomes.test.ts src/feature-schedules.test.ts src/schedule-locks.test.ts
     */
    readonly durableWithHostClock: 'ARKI_SCHEDULE_E007';
    /** `composeSchedules` names a schedule the scheduler service does not run.
     * @fix Compose the same mounted features and an app scheduler that serves their schedules.
     * @verify bun run test -- src/schedule.test.ts src/outcomes.test.ts src/feature-schedules.test.ts src/schedule-locks.test.ts
     */
    readonly scheduleNotServed: 'ARKI_SCHEDULE_E008';
    /** A schedule declared `lock`, but the feature has no `locks` service to take it from.
     * @fix Provide the feature with the locks service from @arki/lock/dot.
     * @verify bun run test -- src/schedule.test.ts src/outcomes.test.ts src/feature-schedules.test.ts src/schedule-locks.test.ts
     */
    readonly lockServiceMissing: 'ARKI_SCHEDULE_E009';
};
export declare class ScheduleError extends Error {
    readonly code: (typeof SCHEDULE_ERROR_CODES)[keyof typeof SCHEDULE_ERROR_CODES];
    readonly remediation: string;
    constructor(args: {
        readonly code: (typeof SCHEDULE_ERROR_CODES)[keyof typeof SCHEDULE_ERROR_CODES];
        readonly message: string;
        readonly remediation: string;
        readonly cause?: unknown;
    });
}
/** The lock provider codes a schedule reports; any other provider code stays a private defect. */
export declare const lockCodeSchema: z.ZodEnum<{
    lost: "lost";
    store: "store";
}>;
/** The lock provider refused execution; the original provider error remains private.
 * @fix Inspect the lock provider before triggering this schedule again.
 * @verify bun run test -- src/schedule.test.ts src/outcomes.test.ts src/feature-schedules.test.ts src/schedule-locks.test.ts
 */
export declare const ScheduleLockFailed: import("@arki/failure").FailureDefinition<"schedule.lock_failed", import("@standard-schema/spec").StandardSchemaV1<{
    lockCode: "lost" | "store";
}, {
    lockCode: "lost" | "store";
}>>;
/** The durable backend refused to register the durable schedules, so none of them will run.
 * @fix Restore the durable backend (for BullMQ, the Redis connection) and start the runtime again.
 * @verify bun run test -- src/schedule.test.ts
 */
export declare const ScheduleDurableStartFailed: import("@arki/failure").FailureDefinition<"schedule.durable_start_failed", undefined>;
export declare const SCHEDULE_RUNTIME_FAILURES: {
    readonly lock: import("@arki/failure").FailureDefinition<"schedule.lock_failed", import("@standard-schema/spec").StandardSchemaV1<{
        lockCode: "lost" | "store";
    }, {
        lockCode: "lost" | "store";
    }>>;
    readonly defect: import("@arki/failure").FailureDefinition<"failure.unexpected_defect", undefined>;
};
//# sourceMappingURL=errors.d.ts.map