type JsonValue = string | number | boolean | null | JsonValue[] | {
    [key: string]: JsonValue;
};
type JsonObject = {
    [key: string]: JsonValue;
};
type ScheduleActionLike = {
    readonly id: string;
    readonly plugin: string;
    readonly binding: string;
    readonly direction: 'in' | 'out';
    readonly address?: string;
    readonly metaSchema?: string;
    readonly meta?: JsonObject;
};
type ManifestLike = {
    readonly app: {
        readonly name: string;
    };
    readonly actions: readonly ScheduleActionLike[];
};
export type ScheduleTableDocument = {
    readonly format: 'schedule-table';
    readonly schedules: readonly {
        readonly id: string;
        readonly name: string;
        readonly plugin: string;
        readonly kind: 'cron' | 'every';
        readonly address: string;
        readonly timezone?: string;
        readonly overlap: string;
        readonly locked: boolean;
        readonly durable: boolean;
    }[];
};
export declare function project(manifest: ManifestLike): ScheduleTableDocument;
export {};
//# sourceMappingURL=projection.d.ts.map