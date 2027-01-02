"use strict";
// options.flag (not options.context, see 31), or the guard !options: the second parameter that the
// server or the calling code passes (not sent by the client), e.g. options.internal, options.doNotDuplicate.
// Only where `options` is a variable of the function that holds the condition (ctx.defs.options), and the
// bare `options` only as the guard !options, so that a value merely passed options (f(..., options)) is
// not named by it.
module.exports = {
    kind: "input",
    examples: [
        {code: "options.internal", negate: true, ctx: {defs: {options: ["options"]}}, situation: "called without options.internal"},
        {code: "options", negate: true, ctx: {defs: {options: ["options"]}}, situation: "called without options"},
        {code: "options.doNotDuplicate", negate: false, ctx: {defs: {options: ["options"]}}, situation: "called with options.doNotDuplicate"},
    ],
    match(code, negate, ctx) {
        const c = code.trim();
        if (!ctx?.defs?.options) return null;
        if (c === "options") return negate ? "called without options" : null;
        if (!/^options\.\w+$/.test(c) || c === "options.context") return null;
        return negate ? `called without ${c}` : `called with ${c}`;
    },
};
