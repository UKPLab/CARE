"use strict";
// A value returned by a model method that is not a plain read, for example
// const firstStep = await sequelize.models.study_step.getFirstStep(...); if (!firstStep) throw ...
module.exports = {
    kind: "row",
    examples: [{code: "firstStep", negate: true, ctx: {origins: () => ["firstStep", "await sequelize.models.study_step.getFirstStep(studyId, {transaction})"]}, situation: "study_step.getFirstStep finds nothing"}],
    match(code, negate, ctx) {
        if (!/^[A-Za-z_]\w*$/.test(code.trim())) return null;
        const from = (ctx.origins ? ctx.origins(code) : [])[1];
        const m = from?.match(/models\s*(?:\[\s*["'`](\w+)["'`]\s*\]|\.(\w+))\s*\.(\w+)\s*\(/);
        if (!m) return null;
        return `${m[1] || m[2]}.${m[3]} ${negate ? "finds nothing" : "finds something"}`;
    },
};
