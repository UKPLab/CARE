"use strict";
// options.context: data that the server passes internally (not sent by the client).
module.exports = {
    kind: "input",
    examples: [{code: "options.context", negate: true, situation: "internal call without options.context"}],
    match(code, negate) {
        const m = code.trim().match(/^options\.context(\.\w+)*$/);
        if (!m) return null;
        return negate ? `internal call without ${code.trim()}` : `internal call with ${code.trim()}`;
    },
};
