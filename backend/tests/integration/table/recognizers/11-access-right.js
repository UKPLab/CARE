"use strict";
// this.hasAccess("right.name"): a role right.
module.exports = {
    kind: "who",
    examples: [{code: 'await this.hasAccess("frontend.dashboard.documents.upload")', negate: true, situation: "a user without the right frontend.dashboard.documents.upload"}],
    match(code, negate) {
        const m = code.match(/hasAccess\(\s*["'`]([\w.-]+)["'`]/);
        if (!m) return null;
        return negate ? `a user without the right ${m[1]}` : `a user with the right ${m[1]}`;
    },
};
