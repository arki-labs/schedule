import { SCHEDULE_ACTION_META_SCHEMA } from './action-meta.js';
function scheduleName(action) {
    return action.id.endsWith('.fire') ? action.id.slice(0, -'.fire'.length) : action.id;
}
export function project(manifest) {
    return {
        format: 'schedule-table',
        schedules: manifest.actions
            .filter(action => action.binding === 'schedule' && action.metaSchema === SCHEDULE_ACTION_META_SCHEMA)
            .map(action => ({
            id: action.id,
            name: scheduleName(action),
            plugin: action.plugin,
            kind: action.meta?.['kind'] === 'cron' ? 'cron' : 'every',
            address: action.address ?? '',
            ...(typeof action.meta?.['timezone'] === 'string' ? { timezone: action.meta['timezone'] } : {}),
            overlap: typeof action.meta?.['overlap'] === 'string' ? action.meta['overlap'] : 'skip',
            locked: action.meta?.['locked'] === true,
            durable: action.meta?.['durable'] === true,
        })),
    };
}
//# sourceMappingURL=projection.js.map