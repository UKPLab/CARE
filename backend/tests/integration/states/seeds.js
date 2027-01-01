"use strict";
/**
 * How to put a row of a table into a given state, for the state explorer.
 * One small recipe per table. The recipe only makes rows; it decides nothing about what should happen.
 * Tables without a recipe are listed as "not explored yet".
 */
const {createStudy, createSession} = require("../helpers/studies.js");

const HOUR = 60 * 60 * 1000;
const ago = (hours) => new Date(Date.now() - hours * HOUR);

/** Column values for one state, e.g. {start: "set", end: "empty", deleted: "no"}. */
function values(state) {
    const v = {};
    for (const [column, value] of Object.entries(state)) {
        if (value === "set") v[column] = column === "end" ? ago(1) : ago(2);
        if (value === "empty") v[column] = null;
        if (value === "yes" || value === "no") v[column] = value === "yes";
        if (column === "deleted" && value === "yes") v.deletedAt = ago(1);
    }
    return v;
}

module.exports = {
    study_session: {
        // The people in the scene: the student owns the session, the study owner owns the study.
        people: ["student", "study owner"],
        /**
         * @param {Object} models database models
         * @param {Object} users {student, "study owner"}
         * @param {Object|null} state column values, or null for "no row yet"
         * @returns {Promise<{rows: Object, find: function(): Promise<Object|null>}>}
         */
        async make(models, users, state) {
            const study = await createStudy(models, {userId: users["study owner"].id});
            const session = state
                ? await createSession(models, {studyId: study.id, userId: users.student.id, ...values(state)})
                : null;
            return {
                rows: {study, study_session: session},
                owner: {study_session: "student", study: "study owner"},
                // The row after the event: the same session, or the first new one in this study.
                find: () => (session
                    ? models.study_session.findByPk(session.id, {raw: true})
                    : models.study_session.findOne({where: {studyId: study.id}, order: [["id", "ASC"]], raw: true})),
            };
        },
    },
};
