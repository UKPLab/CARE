"use strict";
// this.assertWriteAccess("table", id, options) and other assert...Access calls of the Socket base class.
module.exports = {
    kind: "who",
    examples: [{code: 'this.assertWriteAccess("study_session", data.studySessionId, options)', negate: false, situation: "a user who may not change this study_session"}],
    match(code) {
        const m = code.match(/^(?:await\s+)?this\.assert(\w*)Access\(\s*["'`](\w+)["'`]/);
        if (!m) return null;
        const what = m[1] ? m[1].toLowerCase() : "use";
        return `a user who may not ${what === "write" ? "change" : what} this ${m[2]}`;
    },
};
