"use strict";
/**
 * How to put a row of a table into a given state, for the state explorer.
 * One small recipe per table. A recipe only makes rows; it decides nothing about what should happen.
 * Tables without a recipe are not explored (the explorer says so).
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
        /** Tables that have a row in every scene. */
        tables: ["study", "study_step", "study_session"],
        /** People in every scene, with their roles. The first one owns the explored row. */
        people: {"student": "", "other student": "", "study owner": "", "admin": "admin"},
        /**
         * @param {Object} models database models
         * @param {Object} users the people, by name
         * @param {Object|null} state column values, or null for "no row yet"
         */
        async make(models, users, state) {
            const study = await createStudy(models, {userId: users["study owner"].id});
            const step = await models.study_step.findOne({where: {studyId: study.id}, raw: true});
            const session = state
                ? await createSession(models, {studyId: study.id, userId: users.student.id, ...values(state)})
                : null;
            return {
                rows: {study: study.get({plain: true}), study_step: step, study_session: session?.get({plain: true}) ?? null},
                owner: {study_session: "student", study: "study owner", study_step: "study owner"},
            };
        },
    },
};
