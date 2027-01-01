"use strict";
// A value that comes from the message the client sends (the handler's first parameter, "data").
module.exports = {
    kind: "input",
    examples: [
        {code: "data.studySessionId", negate: true, situation: "data.studySessionId is missing"},
        {code: "sessionIds.length === 0", negate: false, ctx: {origins: () => ["sessionIds.length === 0", "data.sessionIds"]}, situation: "input data.sessionIds: sessionIds.length === 0"},
    ],
    match(code, negate, ctx) {
        if (/^data(\.\w+)+$/.test(code.trim())) return `${code.trim()} is ${negate ? "missing" : "given"}`;
        if (/\bdata\b/.test(code)) return `${negate ? "not: " : ""}${code}`;
        const from = (ctx.origins ? ctx.origins(code) : []).slice(1).find((o) => /^data(\.\w+)+$/.test(o) || /\bdata\.\w+/.test(o));
        if (!from) return null;
        const input = from.match(/\bdata(\.\w+)+/)[0];
        return `input ${input}: ${negate ? "not: " : ""}${code}`;
    },
};
