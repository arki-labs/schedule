/**
 * `@arki/schedule/orpc` — serve feature schedules as oRPC cron procedures.
 *
 * `POST /<name>` triggers the schedule named `<name>`. This file is machinery
 * only: the contract shape, the reply values and the dispatch. What each
 * outcome answers (status, body, who reports it) is the app's policy, and
 * the auth scheme is the app's middleware. RFC:
 * `docs/rfcs/2026-10-15-dot-feature-builder-cron.md`.
 *
 * No `node:` import, no auth, no logging — it runs on every runtime.
 */
import type { AnySchema, InferSchemaOutput, Schema } from '@orpc/contract';
import type { Router } from '@orpc/server';
import { ORPCError } from '@orpc/server';
import type { AnyDefinedFeature } from '@arki/dot/feature';
import { UnexpectedDefect } from '@arki/failure';
import type { ScheduleNameOf, ScheduleOutcome, ScheduleValueOf } from './dot.js';
/** The 200 body a cron answers when another run holds its lock (unless its spec says otherwise). */
export declare const lockHeld: {
    readonly skipped: 'lock-held';
};
/** Per cron, by hand: the 200 body schema and, rarely, a legacy lock-held body (also a 200). */
export type CronSpec = AnySchema | {
    readonly body: AnySchema;
    readonly skipped: Readonly<Record<string, unknown>>;
};
export type CronSpecs = Readonly<Record<string, CronSpec>>;
export type BodyOf<S extends CronSpec> = S extends {
    readonly body: infer B extends AnySchema;
} ? B : S;
type SkippedOf<S extends CronSpec> = S extends {
    readonly skipped: infer K;
} ? K : typeof lockHeld;
/** The body type a cron's spec puts on the wire for a run. */
export type CronBody<S extends CronSpec> = InferSchemaOutput<BodyOf<S>>;
type CronMeta = {
    readonly cron: {
        readonly skipped: Readonly<Record<string, unknown>>;
    };
};
/** What the handler returns (oRPC "detailed" output): the 2xx reply. */
export type Detailed<T> = {
    readonly status: number;
    readonly body: T;
};
/**
 * Validates the body against `schema`, and returns the ORIGINAL value, not the
 * parsed one. oRPC would send the parsed value, and zod rebuilds objects in
 * schema key order and strips unknown keys. We keep the original so the key
 * order stays as the run wrote it, for byte parity of cron responses.
 */
export declare function checkOnly<S extends AnySchema>(schema: S): Schema<unknown, InferSchemaOutput<S>>;
declare function procedure<S extends CronSpec>(name: string, spec: S): import("@orpc/contract").ContractProcedureBuilderWithOutput<Schema<unknown, unknown>, Schema<unknown, Detailed<InferSchemaOutput<BodyOf<S>> | SkippedOf<S>>>, Record<never, never>, CronMeta & Record<never, never>>;
export type CronContract<B extends CronSpecs> = {
    readonly [K in keyof B]: ReturnType<typeof procedure<B[K]>>;
};
/**
 * The contract: names and 200 bodies by hand; method (`POST`) and path
 * (`/<name>`) are fixed. Spread per-feature pieces into one call.
 *
 * ```ts
 * export const cronContract = defineCronContract({ ...companionCronSpecs, ...pushCronSpecs });
 * ```
 */
export declare function defineCronContract<const B extends CronSpecs>(specs: B): CronContract<B>;
declare const exact: unique symbol;
/**
 * A 2xx reply with the body the contract declares. The optional, type-only
 * `[exact]` makes `Ok<T>` invariant in T: an `ok({ ...body, extra })` is not
 * an `Ok<Body>`, so a `respond` can neither drop nor invent a key.
 */
export type Ok<T> = {
    readonly ok: true;
    readonly body: T;
    readonly [exact]?: (body: T) => T;
};
/** A 4xx/5xx reply: sent as is (status + body), never as oRPC's error envelope. */
export type Fail = {
    readonly ok: false;
    readonly status: number;
    readonly body: unknown;
};
/** Leave oRPC with this cause: the host route rethrows it, so its own 500 boundary answers and reports. */
export type Rethrow = {
    readonly ok: false;
    readonly rethrow: unknown;
};
/** The cron's lock-held body. */
export type Skipped = {
    readonly ok: 'skipped';
};
export type Reply<T> = Ok<T> | Fail | Rethrow | Skipped;
export declare const ok: <T>(body: T) => Ok<T>;
export declare const skipped: () => Skipped;
export declare const fail: (status: number, body: unknown) => Fail;
export declare const rethrow: (cause: unknown) => Rethrow;
export type CronContext = {
    readonly headers: Headers;
    readonly schedules: {
        trigger(name: string): Promise<ScheduleOutcome<unknown>>;
    };
    /** Set by a procedure that wants the host to rethrow; read by the host route after `handle`. */
    readonly carry: {
        rethrow?: {
            readonly cause: unknown;
        };
    };
};
/** A reply for an outcome that carries no value: the lock-held body, an error reply, or a rethrow. */
export type Valueless = Fail | Rethrow | Skipped;
/** The app's answer to the outcomes that carry no value. */
export type OutcomePolicy = {
    readonly skipped: (name: string) => Valueless;
    readonly failed: (name: string, cause: unknown) => Valueless;
    readonly unavailable: (name: string) => Valueless;
};
/** Supervision defects use the failure policy; domain refusals keep their explicit responder. */
type CronValue<F extends readonly AnyDefinedFeature[], K extends string> = Exclude<ScheduleValueOf<F, K>, ReturnType<typeof UnexpectedDefect>>;
type Exact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
/** Crons whose schedule value is not exactly the body schema: they MUST say how the value maps. */
type NeedsRespond<B extends CronSpecs, F extends readonly AnyDefinedFeature[]> = {
    [K in keyof B & string]: Exact<CronValue<F, K>, CronBody<B[K]>> extends true ? never : K;
}[keyof B & string];
type Respond<B extends CronSpecs, F extends readonly AnyDefinedFeature[], K extends keyof B & string> = (value: CronValue<F, K>) => Reply<CronBody<B[K]>>;
/**
 * The app's policy. `respond` maps a run's value to the reply (default: 200 +
 * value). It is required for every cron whose value is not exactly its body,
 * so a schema that drops or invents a key is a compile error ("property X is
 * missing in respond"), and the mapping that makes it exact is written there.
 */
export type CronPolicy<B extends CronSpecs, F extends readonly AnyDefinedFeature[]> = OutcomePolicy & {
    readonly respond: {
        readonly [K in keyof B as Extract<K & string, NeedsRespond<B, F>>]: Respond<B, F, K & string>;
    } & {
        readonly [K in keyof B as Exclude<K & string, NeedsRespond<B, F>>]?: Respond<B, F, K & string>;
    };
};
type Undeclared<B, F extends readonly AnyDefinedFeature[]> = Exclude<keyof B & string, ScheduleNameOf<F>>;
/**
 * The router. Checked at the call: every name is a schedule of some feature,
 * and every 200 body schema is EXACTLY the type put on the wire (two-way), so
 * a schema cannot drop or invent a key. `cronImplementer` is the app's implementer of the
 * contract with the app's middlewares (its auth) already applied:
 *
 * ```ts
 * const cronImplementer = implement(cronContract).$context<CronContext>().use(cronSecret);
 * export const cronRouter = cronRouterFor(cronImplementer, cronContract, features, policy);
 * ```
 */
export declare function cronRouterFor<const B extends CronSpecs, const F extends readonly AnyDefinedFeature[]>(os: unknown, contract: CronContract<B>, features: F & ([Undeclared<B, F>] extends [never] ? unknown : {
    readonly 'SCHEDULE: cron name is not a schedule of any feature': Undeclared<B, F>;
}), policy: CronPolicy<B, F>): Router<CronContract<B>, CronContext>;
/**
 * For `OpenAPIHandler`'s `customErrorResponseBodyEncoder`: an error's body is
 * exactly the reply body the policy gave, never oRPC's envelope.
 */
export declare const cronErrorBody: (error: ORPCError<string, unknown>) => unknown;
export {};
//# sourceMappingURL=orpc.d.ts.map