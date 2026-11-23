import type { Context } from '@opentelemetry/api';
import type { ScheduleRunResult } from './runtime.js';
/** Instrumentation never owns execution or changes a scheduling outcome. */
export declare function observe<T>(operation: () => T): T | undefined;
/**
 * One execution boundary; payloads, lock keys and private causes are never attributes.
 * `parent` is the context the span starts under: the caller's active context when omitted (a `trigger`),
 * `ROOT_CONTEXT` for a tick the runtime fires itself, so the tick starts a new trace.
 */
export declare function observeSchedule(name: string, run: () => Promise<ScheduleRunResult>, parent?: Context): Promise<ScheduleRunResult>;
//# sourceMappingURL=telemetry.d.ts.map