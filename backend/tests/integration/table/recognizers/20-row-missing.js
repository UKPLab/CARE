"use strict";
// !row, where row was read from the database: the row does not exist.
module.exports = {
    kind: "row",
    examples: [{code: "session", negate: true, ctx: {rowVars: {session: "study_session"}}, situation: "the study_session does not exist"}],
    match(code, negate, ctx) {
        const table = ctx.rowVars[code.trim()];
        if (!table) return null;
        return negate ? `the ${table} does not exist` : `the ${table} exists`;
    },
};
