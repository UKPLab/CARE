"use strict";
// this.checkUserAccess(userId): acting in the name of another user.
module.exports = {
    kind: "who",
    examples: [{code: "await this.checkUserAccess(data.userId)", negate: true, situation: "acting for another user (data.userId)"}],
    match(code, negate) {
        const m = code.match(/checkUserAccess\(\s*([^)]*)\)/);
        if (!m) return null;
        return negate ? `acting for another user (${m[1] || "userId"})` : `acting for yourself (${m[1] || "userId"})`;
    },
};
