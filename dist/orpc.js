import { oc } from '@orpc/contract';
import { ORPCError } from '@orpc/server';
import { UnexpectedDefect } from '@arki/failure';
/* ---------------- contract ---------------- */
/** The 200 body a cron answers when another run holds its lock (unless its spec says otherwise). */
export const lockHeld = { skipped: 'lock-held' };
const isSchema = (spec) => '~standard' in spec;
const bodyOf = (spec) => (isSchema(spec) ? spec : spec.body);
const skippedOf = (spec) => (isSchema(spec) ? lockHeld : spec.skipped);
/**
 * Validates the body against `schema`, and returns the ORIGINAL value, not the
 * parsed one. oRPC would send the parsed value, and zod rebuilds objects in
 * schema key order and strips unknown keys. We keep the original so the key
 * order stays as the run wrote it, for byte parity of cron responses.
 */
export function checkOnly(schema) {
    return {
        '~standard': {
            version: 1,
            vendor: 'arki-schedule',
            validate: async (value) => {
                const result = await schema['~standard'].validate(value);
                // Erasure seam: the schema just accepted `value`, so it IS the output type.
                return result.issues ? { issues: result.issues } : { value: value };
            },
        },
    };
}
/** `{ status, body }` where body is the run's body or exactly the lock-held body. Returns its input. */
function detailedSchema(spec) {
    const body = bodyOf(spec);
    const skipped = JSON.stringify(skippedOf(spec));
    return {
        '~standard': {
            version: 1,
            vendor: 'arki-schedule',
            validate: async (value) => {
                if (typeof value !== 'object' || value === null || !('status' in value) || typeof value.status !== 'number') {
                    return { issues: [{ message: 'Expected a detailed output { status, body }' }] };
                }
                const sent = 'body' in value ? value.body : undefined;
                if (JSON.stringify(sent) !== skipped) {
                    const result = await body['~standard'].validate(sent);
                    if (result.issues)
                        return { issues: result.issues };
                }
                // Erasure seam: status and body were both checked above.
                return { value: value };
            },
        },
    };
}
function procedure(name, spec) {
    return oc
        .$meta({ cron: { skipped: skippedOf(spec) } })
        .route({ method: 'POST', path: `/${name}`, outputStructure: 'detailed', tags: ['cron'] })
        .output(checkOnly(detailedSchema(spec)));
}
/**
 * The contract: names and 200 bodies by hand; method (`POST`) and path
 * (`/<name>`) are fixed. Spread per-feature pieces into one call.
 *
 * ```ts
 * export const cronContract = defineCronContract({ ...companionCronSpecs, ...pushCronSpecs });
 * ```
 */
export function defineCronContract(specs) {
    const out = {};
    for (const [name, spec] of Object.entries(specs))
        out[name] = procedure(name, spec);
    return out; // erasure seam: built key by key above, typed by the same map
}
export const ok = (body) => ({ ok: true, body });
export const skipped = () => ({ ok: 'skipped' });
export const fail = (status, body) => ({ ok: false, status, body });
export const rethrow = (cause) => ({ ok: false, rethrow: cause });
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
export function cronRouterFor(os, contract, features, policy) {
    void features; // type-only: the names and values above are checked against it
    // Erasure seams: the implementer, the contract and the policy are all
    // reached by name in the loop below; their per-name types were checked at
    // the call (signature above) and are restored on the way out.
    const builders = os;
    const procedures = contract;
    const respond = policy.respond;
    const handlers = {};
    for (const name of Object.keys(contract)) {
        const skippedBody = procedures[name]?.['~orpc'].meta.cron.skipped;
        handlers[name] = builders[name]?.handler(async ({ context }) => {
            const outcome = await context.schedules.trigger(name);
            return send(context, reply(outcome, name, respond[name], policy), skippedBody);
        });
    }
    // Erasure seam: one handler per contract key, built above.
    return builders.router(handlers);
}
function reply(outcome, name, respond, policy) {
    switch (outcome.status) {
        case 'ran': {
            if (UnexpectedDefect.is(outcome.value))
                return policy.failed(name, outcome.value);
            return respond ? respond(outcome.value) : ok(outcome.value);
        }
        case 'refused': {
            if (UnexpectedDefect.is(outcome.failure))
                return policy.failed(name, outcome.failure);
            return respond ? respond(outcome.failure) : policy.failed(name, outcome.failure);
        }
        case 'skipped-overlap':
        case 'skipped-lock': {
            return policy.skipped(name);
        }
        case 'handler-failed':
        case 'lock-failed': {
            return policy.failed(name, outcome.cause);
        }
        case 'unavailable':
        case 'unknown': {
            return policy.unavailable(name);
        }
    }
}
/** Ok → detailed 200; Skipped → the cron's lock-held body; Fail → ORPCError with the exact body; Rethrow → carried, then thrown. */
function send(context, r, skippedBody) {
    if (r.ok === 'skipped')
        return { status: 200, body: skippedBody };
    if (r.ok)
        return { status: 200, body: r.body };
    if ('rethrow' in r) {
        context.carry.rethrow = { cause: r.rethrow };
        throw r.rethrow;
    }
    throw new ORPCError('INTERNAL_SERVER_ERROR', { status: r.status, data: r.body, message: 'cron reply' });
}
/**
 * For `OpenAPIHandler`'s `customErrorResponseBodyEncoder`: an error's body is
 * exactly the reply body the policy gave, never oRPC's envelope.
 */
export const cronErrorBody = (error) => error.data;
//# sourceMappingURL=orpc.js.map