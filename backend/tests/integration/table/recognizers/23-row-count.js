"use strict";
// A number of rows counted in the database: const n = await StudySession.count(...); n >= study.limitSessions.
module.exports = {
    kind: "row",
    examples: [{code: "total >= study.limitSessions", negate: false, ctx: {origins: () => ["total >= study.limitSessions", 'await StudySession.count({where: {studyId}})'], table: "study_session", rowVars: {}}, situation: "number of study_session rows: total >= study.limitSessions"}],
    match(code, negate, ctx) {
        const from = (ctx.origins ? ctx.origins(code) : []).slice(1).find((o) => /\.count\s*\(/.test(o));
        if (!from) return null;
        const table = from.match(/models\s*(?:\[\s*["'`](\w+)["'`]\s*\]|\.(\w+))/)?.slice(1).find(Boolean) ?? ctx.table ?? "the";
        return `number of ${table} rows: ${negate ? "not: " : ""}${code}`;
    },
};
