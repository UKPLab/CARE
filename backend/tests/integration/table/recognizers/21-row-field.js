"use strict";
// row.field, where row was read from the database (or is the row of a model hook).
const word = {DATE: ["empty", "set"], BOOLEAN: ["false", "true"]};
module.exports = {
    kind: "row",
    examples: [
        {code: "study.closed", negate: false, ctx: {rowVars: {study: "study"}, types: {closed: "DATE"}}, situation: "study.closed is set"},
        {code: "studySession.parentStudySessionId === null", negate: false, ctx: {rowVars: {studySession: "study_session"}, types: {}}, situation: "study_session.parentStudySessionId === null"},
    ],
    match(code, negate, ctx) {
        const m = code.match(/^([A-Za-z_]\w*)\??\.(\w+)\b/);
        if (!m || !ctx.rowVars[m[1]]) return null;
        const table = ctx.rowVars[m[1]];
        const field = `${table}.${m[2]}`;
        const rest = code.slice(m[0].length).trim();
        if (!rest) {
            const type = (ctx.types ?? ctx.typesOf(table))[m[2]];
            const [empty, set] = word[type] ?? ["empty", "set"];
            return `${field} is ${negate ? empty : set}`;
        }
        return `${negate ? "not: " : ""}${field}${code.slice(m[0].length)}`;
    },
};
