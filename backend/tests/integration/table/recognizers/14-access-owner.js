"use strict";
// A comparison with this.userId: the row or request belongs to someone else.
module.exports = {
    kind: "who",
    examples: [{code: "session.userId !== this.userId", negate: false, situation: "another user: session.userId !== this.userId"}],
    match(code, negate) {
        if (!/\bthis\.userId\b/.test(code)) return null;
        return `another user: ${negate ? "not " : ""}${code}`;
    },
};
