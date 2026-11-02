import type { ScheduleRunResult } from './runtime.js';
/** Instrumentation never owns execution or changes a scheduling outcome. */
export declare function observe<T>(operation: () => T): T | undefined;
/** One execution boundary; payloads, lock keys and private causes are never attributes. */
export declare function observeSchedule(name: string, run: () => Promise<ScheduleRunResult>): Promise<ScheduleRunResult>;
//# sourceMappingURL=telemetry.d.ts.map