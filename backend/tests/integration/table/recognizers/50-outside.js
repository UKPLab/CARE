"use strict";
// An error from a call that failed (a variable of a catch block), or an outside service (RPC, NLP, Moodle).
module.exports = {
    kind: "outside",
    examples: [{code: "annotationErr.message", negate: false, ctx: {caught: new Set(["annotationErr"])}, situation: "a call failed: annotationErr.message"}],
    match(code, negate, ctx) {
        const first = code.match(/^!?\s*([A-Za-z_]\w*)/)?.[1];
        if (first && ctx.caught?.has(first)) return `a call failed: ${negate ? "not: " : ""}${code}`;
        if (/\b(rpc|Rpc|RPC|nlp|Nlp|NLP|moodle|Moodle)\b/.test(code)) return `an outside service: ${negate ? "not: " : ""}${code}`;
        return null;
    },
};
