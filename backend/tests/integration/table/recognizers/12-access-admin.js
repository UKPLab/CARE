"use strict";
// this.isAdmin(): the admin role.
module.exports = {
    kind: "who",
    examples: [{code: "await this.isAdmin()", negate: true, situation: "a user who is not an admin"}],
    match(code, negate) {
        if (!/\bisAdmin\s*\(/.test(code)) return null;
        return negate ? "a user who is not an admin" : "an admin";
    },
};
