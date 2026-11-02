import { CronPattern } from 'croner';
import { SCHEDULE_ERROR_CODES, ScheduleError } from './errors.js';
import { foldStages } from './with.js';
/** How long a lock stays held after the job started, when the schedule does not say. See `holdAtLeast` on feature schedules. */
export const DEFAULT_LOCK_HOLD_MS = 1000;
/** Milliseconds in a {@link LockDuration}. */
export function lockDurationMs(value) {
    if (typeof value === 'number') {
        if (Number.isFinite(value) && value >= 0)
            return value;
    }
    else {
        const match = /^(.+?)(ms|[smh])$/.exec(value);
        const amount = Number(match?.[1]);
        if (match !== null && Number.isFinite(amount) && amount >= 0) {
            const unit = match[2];
            if (unit === 'ms')
                return amount;
            if (unit === 's')
                return amount * 1000;
            if (unit === 'm')
                return amount * 60_000;
            return amount * 3_600_000;
        }
    }
    throw invalid(`[schedule] holdAtLeast must be a non-negative number of milliseconds or a string like "500ms", "1s", "2m", "1h"; received ${String(value)}.`);
}
function invalid(message, cause) {
    return new ScheduleError({
        code: SCHEDULE_ERROR_CODES.invalidDefinition,
        message,
        remediation: 'Define each schedule with a non-empty name, exactly one of cron or every, and a valid cron expression or positive interval.',
        cause,
    });
}
export function parseEveryInterval(value) {
    const match = /^([1-9]\d*)([smh])$/.exec(value);
    if (match === null) {
        throw invalid(`[schedule] every must use a positive interval like "30s", "5m", or "1h"; received "${value}".`);
    }
    const amount = Number.parseInt(match[1] ?? '', 10);
    const unit = match[2];
    if (unit === 's')
        return amount * 1000;
    if (unit === 'm')
        return amount * 60_000;
    return amount * 3_600_000;
}
// Erasure seam: the fold's types depend on the tuple `TWith`, which a runtime loop cannot
// follow, so the body is written against the widest shapes and the overloads carry the types.
export function defineSchedule(options) {
    const name = options.name;
    const handler = options.with === undefined ? options.handler : foldStages(options.with, options.handler);
    if (name.trim() === '' || name !== name.trim()) {
        throw invalid('[schedule] schedule name must be a non-empty string without surrounding spaces.');
    }
    const durable = options.durable ?? false;
    if (durable && name.includes(':')) {
        throw new ScheduleError({
            code: SCHEDULE_ERROR_CODES.invalidDefinition,
            message: `[schedule] durable schedule "${name}" cannot contain ":" in its name.`,
            remediation: 'Rename the schedule without ":" (use "." or "-"). The durable backend uses the name as a queue name.',
        });
    }
    const hasCron = 'cron' in options && options.cron !== undefined;
    const hasEvery = 'every' in options && options.every !== undefined;
    if (hasCron === hasEvery) {
        throw invalid(`[schedule] "${name}" must define exactly one of cron or every.`);
    }
    if (hasCron) {
        try {
            new CronPattern(options.cron, options.timezone);
        }
        catch (error) {
            throw invalid(`[schedule] "${name}" has an invalid cron expression.`, error);
        }
        return {
            name,
            cron: options.cron,
            ...(options.timezone === undefined ? {} : { timezone: options.timezone }),
            overlap: options.overlap ?? 'skip',
            durable,
            handler,
        };
    }
    parseEveryInterval(options.every);
    return {
        name,
        every: options.every,
        ...(options.timezone === undefined ? {} : { timezone: options.timezone }),
        overlap: options.overlap ?? 'skip',
        durable,
        handler,
    };
}
export { ScheduleDurableStartFailed, ScheduleError, ScheduleLockFailed, SCHEDULE_ERROR_CODES, SCHEDULE_RUNTIME_FAILURES } from './errors.js';
export const initSchedule = {
    context() {
        return {
            create() {
                return {
                    define: defineSchedule,
                };
            },
        };
    },
    create() {
        return {
            define: defineSchedule,
        };
    },
};
//# sourceMappingURL=index.js.map