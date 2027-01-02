"use strict";
// A date field of a row compared with now: new Date(study.end) < new Date(), Date.now() > new Date(study.end).
module.exports = {
    kind: "row",
    examples: [{code: "new Date(study.end) < new Date()", negate: false, ctx: {rowVars: {study: "study"}}, situation: "study.end compared with now: new Date(study.end) < new Date()"}],
    match(code, negate, ctx) {
        if (!/\bDate\b/.test(code)) return null;
        const m = [...code.matchAll(/\b([A-Za-z_]\w*)\.(\w+)\b/g)].find((x) => ctx.rowVars[x[1]]);
        if (!m) return null;
        return `${ctx.rowVars[m[1]]}.${m[2]} compared with now: ${negate ? "not: " : ""}${code}`;
    },
};
