import { isFailure } from '@arki/failure';
/** The runtime's one split: an around declares `next`, so its `length` is at least 2. */
function isStep(stage) {
    return stage.length < 2;
}
/**
 * Fold `stages` around `handler`, in declaration order (onion). A step's
 * returned object is merged into the context; a returned `Failure` ends the run
 * with that failure as the handler's value, which the runtime records as a
 * refusal. An around listed before the step gets that
 * failure as the resolved value of `next()`, like any result; a thrown error
 * rejects `next()`. An around gets `next`, which runs everything listed after it.
 */
export function foldStages(stages, handler) {
    return (ctx, run) => {
        const from = async (index, current) => {
            const stage = stages[index];
            if (stage === undefined)
                return handler(current, run);
            // An around returns what `next` returned; it never inspects it.
            if (!isStep(stage))
                return stage(current, async () => from(index + 1, current));
            const added = await stage(current);
            if (isFailure(added))
                return added;
            return from(index + 1, Object.assign({}, current, added));
        };
        return from(0, ctx);
    };
}
//# sourceMappingURL=with.js.map