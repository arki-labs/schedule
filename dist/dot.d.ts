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
import type { AnyDefinedFeature, AnyFeatureCore, EntrypointBinder, EntrypointServicesOf } from '@arki/dot/feature';
import type { CtxOf, EmptyShape, NeedsShape, WireNeeds } from '@arki/dot/unit';
import type { SuccessOf } from '@arki/failure';
import type { LockDuration, Locker, ScheduleDef, ScheduleInterval, ScheduleOverlap, ScheduleRun } from './index.js';
import type { DurableScheduler, ScheduleClock, ScheduleOutcome, ScheduleRefusal } from './runtime.js';
import { SCHEDULE_ACTION_META_SCHEMA } from './action-meta.js';
type JsonValue = string | number | boolean | null | JsonValue[] | JsonObject;
type JsonObject = {
    [key: string]: JsonValue;
};
export type ScheduleDotAction = {
    readonly id: string;
    readonly binding: 'schedule';
    readonly direction: 'in';
    readonly address: string;
    readonly metaSchema: typeof SCHEDULE_ACTION_META_SCHEMA;
    readonly meta: JsonObject;
};
type NoReservedKeys = Readonly<Record<`$${string}`, never>>;
/**
 * The durable backend service. `durableScheduler()` from `@arki/queue/dot`
 * provides it under this key; `schedule({ durable: DurableSchedules })`
 * needs it, so the app builder rejects the app when no provider is mounted.
 * It is the adapter's own need, not a feature slice.
 */
export declare const DurableSchedules: import("@arki/dot/unit").Token<DurableScheduler, "arki.schedule.durable">;
export type DurableSchedulesToken = typeof DurableSchedules;
type DurableNeeds<TDurable extends DurableSchedulesToken | undefined> = [TDurable] extends [DurableSchedulesToken] ? WireNeeds<{
    readonly durable: DurableSchedulesToken;
}> : EmptyShape;
type ScheduleBaseOptions<TContext> = {
    /**
     * App-level schedules no feature owns. Feature schedules come from the
     * bound features' `schedules(...)` slices; both run on one runtime.
     */
    readonly schedules?: readonly ScheduleDef<TContext>[];
    readonly jitterMs?: number;
    /**
     * Who fires the schedules. Default `'internal'`: in-process timers (and
     * the durable backend). `'host'`: nothing fires on its own; the host
     * runs each schedule through the `scheduler` service. A durable schedule
     * or backend with `'host'` fails boot with a coded error (two clocks).
     */
    readonly clock?: ScheduleClock;
};
/**
 * The service the `schedule()` driver provides as `scheduler`. `trigger`
 * runs one schedule now and reports `unknown` for a name it does not run
 * and `unavailable` once the app has stopped. Use `composeSchedules` for a
 * client typed from the features' declarations.
 */
export type ScheduleService = {
    readonly clock: ScheduleClock;
    /** Every schedule this driver runs: app-level, then feature schedules in mount order. */
    readonly names: readonly string[];
    trigger(name: string): Promise<ScheduleOutcome<unknown>>;
};
/** What the `schedule()` driver adds to the app's services. */
export type SchedulerProvides = {
    readonly scheduler: ScheduleService;
};
type ScheduleDurableOption<TDurable extends DurableSchedulesToken | undefined> = {
    /** Pass `DurableSchedules` to run `durable: true` schedules on the mounted durable backend. */
    readonly durable?: TDurable;
};
/** No `context`: every schedule — feature and app-level — takes no context. */
export type ScheduleNoContextOptions<TDurable extends DurableSchedulesToken | undefined = undefined> = ScheduleBaseOptions<undefined> & ScheduleDurableOption<TDurable> & {
    readonly needs?: never;
    readonly context?: never;
};
/**
 * With `context`: the value every handler receives, built at boot from
 * the adapter's own `needs`. One plain object type (no union) so the
 * compiler infers `TNeeds` first and types `context`'s parameter from it.
 */
export type ScheduleOptions<TNeeds extends NeedsShape & NoReservedKeys, TContext, TDurable extends DurableSchedulesToken | undefined = undefined> = ScheduleBaseOptions<TContext> & ScheduleDurableOption<TDurable> & {
    readonly needs?: TNeeds;
    readonly context: (services: CtxOf<TNeeds>) => TContext | Promise<TContext>;
};
/** What a locked schedule asks for, resolved: the key, and the minimum hold in milliseconds. */
type LockPlan = {
    readonly key: string;
    readonly holdAtLeastMs: number;
    readonly locks?: Locker;
    /** The key is the schedule name (`lock: true` or no key), so an instance qualifies it. */
    readonly byName?: boolean;
};
/**
 * The manifest line for a locked schedule:
 * `lock ns:key  [store · kind · scope · crash→x · fence y · hold≥1s]`. The
 * `ns:` and the bracket appear only when the locker says its namespace and
 * store. A declaration cannot say them (the locker exists only at boot), so
 * the static action text has just `lock key`; boot completes it with the full
 * line (`dot doctor` shows it).
 */
export declare function lockSummary(plan: LockPlan): string;
export declare function scheduleActions<TContext>(schedules: readonly ScheduleDef<TContext>[], clock?: ScheduleClock): readonly ScheduleDotAction[];
/** The `@arki/dot/feature` slice contract a `schedules(...)` declaration produces. */
export type ScheduleFeatureSlice<TDefinitions extends readonly ScheduleDef<never>[]> = {
    /** Lets a `defineFeature` feature list it in `.entrypoints(...)`. */
    readonly kind: 'schedules';
    readonly key: 'schedules';
    readonly actions: readonly ScheduleDotAction[];
    readonly resolve: (services: unknown) => TDefinitions;
    readonly definitions: TDefinitions;
};
/** Exactly one of `cron` or `every`. */
type FeatureScheduleTiming = {
    readonly cron: string;
    readonly every?: never;
} | {
    readonly every: ScheduleInterval;
    readonly cron?: never;
};
/** The ways a feature schedule asks for a lock. */
export type FeatureLockOption = true | string | {
    readonly key?: string;
    readonly holdAtLeast?: LockDuration;
};
/**
 * One schedule a feature owns, written as a plain option object inside
 * `schedules(core, [...])` so the handler's parameter is typed from
 * the core. The handler may return a value; `composeSchedules` types the
 * `ran` outcome with it. No `durable: true` (see the module docs).
 */
export type FeatureScheduleOptions<TServices> = FeatureScheduleTiming & {
    readonly name: string;
    readonly timezone?: string;
    readonly overlap?: ScheduleOverlap;
    readonly durable?: false;
    /**
     * Keep this job to one replica at a time, for as long as it runs: `true`
     * locks on the schedule name, a string on that key (share one key to make
     * two jobs exclude each other), the object form sets `key` and
     * `holdAtLeast`. A run that finds the lock held reports `skipped-lock`.
     * The feature needs a `locks` service — mount
     * `locks({ namespace, needs, store })` from `@arki/lock/dot` (a compile
     * error otherwise).
     *
     * The lock stays held at least `holdAtLeast` (default `'1s'`, `0` turns it
     * off). A job that ends in 10 ms would otherwise free the key at once, and
     * a replica whose clock runs a little behind would start the same tick
     * again. The hold applies on shutdown too: the app waits for the release.
     */
    readonly lock?: FeatureLockOption;
    /** The second argument carries `run.lock` (`signal`, `fence`) when `lock` is declared. */
    readonly handler: (services: TServices, run: ScheduleRun) => unknown;
};
/** Defs that declare `lock`. */
type LockedDefs<D extends readonly unknown[]> = Extract<D[number], {
    readonly lock: FeatureLockOption;
}>;
/** A `lock:` schedule needs a `locks` service among the handler's services. */
type LockGuard<TServices, D extends readonly unknown[]> = [LockedDefs<D>] extends [never] ? unknown : TServices extends {
    readonly locks: Locker;
} ? unknown : {
    readonly 'SCHEDULE: a lock needs a `locks` service — add locks({ namespace, needs, store }) from @arki/lock/dot to the app .infra(), or need it as `locks`': never;
};
/**
 * The slice `schedules(core, defs)` produces. `resolve` binds each
 * handler to the feature's services (the driver runs the closed handlers
 * and ignores its own context for them); `definitions` keeps the declared
 * objects so `composeSchedules` can read their names and result types.
 */
export type FeatureScheduleSlice<TDefs extends readonly FeatureScheduleOptions<never>[], TServices> = {
    readonly kind: 'schedules';
    readonly key: 'schedules';
    readonly actions: readonly ScheduleDotAction[];
    readonly resolve: (services: TServices) => readonly ScheduleDef<unknown>[];
    readonly definitions: TDefs;
};
/**
 * Declare a feature's in-process schedules, in its `.entrypoints(...)`
 * (`defineFeature(...)….entrypoints(schedules(...))`). The payload lands
 * under `schedules` in the feature's slice record — where the
 * `.entrypoints(schedule(...))` entrypoint collects it — and the derived actions
 * join the feature's manifest.
 *
 * - `schedules(defs)`: `defineSchedule(...)` results; handlers receive the
 *   driver's `context`.
 * - `schedules(core, defs)`: for a `defineFeature` feature, in its
 *   `.entrypoints(...)`. Handlers receive what the feature's entrypoints get —
 *   `usecases` and its `entrypointOnly(...)` needs — typed from the core, so a
 *   schedules file of its own needs no annotation:
 *   `export const digestSchedules = (c: typeof core) => schedules(c, [{ name, cron, handler: ({ usecases }) => usecases.sendDue() }])`.
 */
export declare function schedules<const TDefinitions extends readonly ScheduleDef<never>[]>(defs: TDefinitions): ScheduleFeatureSlice<TDefinitions>;
export declare function schedules<C extends AnyFeatureCore, const D extends readonly FeatureScheduleOptions<EntrypointServicesOf<C>>[]>(core: C, defs: D & LockGuard<EntrypointServicesOf<C>, D>): FeatureScheduleSlice<D, EntrypointServicesOf<C>>;
/**
 * The scheduler entrypoint. See the module docs for the wiring. It
 * provides `scheduler` ({@link ScheduleService}) to the app.
 */
export declare function schedule<TDurable extends DurableSchedulesToken | undefined = undefined>(options: ScheduleNoContextOptions<TDurable>): EntrypointBinder<DurableNeeds<TDurable>, SchedulerProvides>;
export declare function schedule<TContext, TNeeds extends NeedsShape & NoReservedKeys = EmptyShape, TDurable extends DurableSchedulesToken | undefined = undefined>(options: ScheduleOptions<TNeeds, TContext, TDurable>): EntrypointBinder<WireNeeds<TNeeds> & DurableNeeds<TDurable>, SchedulerProvides>;
/** A feature's declarations: its `entrypoints`. */
type DeclarationsOf<F> = F extends {
    readonly entrypoints: readonly (infer TSlice)[];
} ? TSlice : never;
/** The option objects every `schedules(core, defs)` declaration of one feature lists. */
type FeatureScheduleDefsOf<F> = DeclarationsOf<F> extends infer TSlice ? TSlice extends {
    readonly key: 'schedules';
    readonly definitions: readonly (infer TDef extends Pick<FeatureScheduleOptions<never>, 'name' | 'handler'>)[];
} ? TDef : never : never;
/**
 * A feature and every feature nested under it (`.features(...)`), as a
 * union. Bounded to eight levels, so a loosely typed list
 * (`readonly AnyDefinedFeature[]`) cannot recurse without end.
 */
type FeatureTreeOf<F, TDepth extends readonly unknown[] = []> = TDepth['length'] extends 8 ? F : F | (F extends {
    readonly features: readonly (infer TChild)[];
} ? FeatureTreeOf<TChild, [...TDepth, 1]> : never);
/** The instance of a mounted feature name: `reports#eu` and `reports#eu.audit` give `eu`. */
type InstanceSegmentOf<TName> = TName extends `${string}#${infer TRest}` ? TRest extends `${infer THead}.${string}` ? THead : TRest : never;
/** The name a schedule is registered under: qualified only when its feature is an instance. */
type RegisteredName<F, TName extends string> = [
    InstanceSegmentOf<F extends {
        readonly name: infer N;
    } ? N : never>
] extends [never] ? TName : `${TName}#${InstanceSegmentOf<F extends {
    readonly name: infer N;
} ? N : never>}`;
/** Every feature-owned schedule name the feature tuple declares, nested children included, as registered. */
export type ScheduleNameOf<TFeatures extends readonly AnyDefinedFeature[]> = FeatureTreeOf<TFeatures[number]> extends infer F ? F extends unknown ? RegisteredName<F, FeatureScheduleDefsOf<F>['name']> : never : never;
/** The resolved value of the handler named `TName`. */
export type ScheduleValueOf<TFeatures extends readonly AnyDefinedFeature[], TName extends string> = FeatureTreeOf<TFeatures[number]> extends infer F ? F extends unknown ? FeatureScheduleDefsOf<F> extends infer TDef ? TDef extends {
    readonly name: infer N extends string;
    readonly handler: (services: never, run: ScheduleRun) => infer TResult;
} ? RegisteredName<F, N> extends TName ? Awaited<TResult> : never : never : never : never : never;
/** Successful values and returned failures inferred from the named handler. */
export type ScheduleSuccessOf<TFeatures extends readonly AnyDefinedFeature[], TName extends string> = SuccessOf<() => ScheduleValueOf<TFeatures, TName>>;
export type ScheduleFailureOf<TFeatures extends readonly AnyDefinedFeature[], TName extends string> = ScheduleRefusal<ScheduleValueOf<TFeatures, TName>>;
/** A `scheduler` service typed from the features' own schedule declarations. */
export type ScheduleClient<TFeatures extends readonly AnyDefinedFeature[]> = {
    trigger<TName extends ScheduleNameOf<TFeatures>>(name: TName): Promise<ScheduleOutcome<ScheduleValueOf<TFeatures, TName>>>;
};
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
export declare function composeSchedules<const TFeatures extends readonly AnyDefinedFeature[]>(features: TFeatures, scheduler: ScheduleService): ScheduleClient<TFeatures>;
export type { ScheduleClock, ScheduleOutcome, ScheduleRuntime } from './runtime.js';
export { SCHEDULE_ACTION_META_SCHEMA } from './action-meta.js';
//# sourceMappingURL=dot.d.ts.map