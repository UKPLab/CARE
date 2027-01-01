"use strict";
// An access check written as a method of the socket file itself: this.checkDocumentAccess(id), this.isOwner(...).
module.exports = {
    kind: "who",
    examples: [{code: "await this.checkDocumentAccess(document.id)", negate: true, situation: "a user for whom checkDocumentAccess(document.id) fails"}],
    match(code, negate) {
        const m = code.trim().match(/^(?:await\s+)?this\.(\w*(?:Access|Permission|Owner|Right)\w*)\(([^)]*)\)$/);
        if (!m) return null;
        return negate ? `a user for whom ${m[1]}(${m[2]}) fails` : `a user for whom ${m[1]}(${m[2]}) passes`;
    },
};
