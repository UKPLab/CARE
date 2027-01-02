"use strict";
/**
 * How to put a row of a table into a given state, for the state explorer.
 * One small recipe per table. A recipe only makes rows; it decides nothing about what should happen.
 * Tables without a recipe are not explored (the explorer says so).
 */
const {createStudy, createSession} = require("../helpers/studies.js");
const {fill} = require("./lib/filler.js");

// Rows of other tables in every scene, made from the database schema (lib/filler.js), so that events
// whose inputs need them (documentId, submissionId, ...) are run too.
const EXTRA = ["document", "submission", "annotation", "comment", "tag_set", "tag", "project", "assignment", "template",
    "configuration", "collab", "recording", "trace", "trigger_action", "trigger_event"];

const HOUR = 60 * 60 * 1000;
const ago = (hours) => new Date(Date.now() - hours * HOUR);

/** Column values for one state, e.g. {start: "set", end: "empty", deleted: "no", status: "finished"}. */
function values(state) {
    const v = {};
    for (const [column, value] of Object.entries(state)) {
        if (value === "set") v[column] = column === "end" ? ago(1) : ago(2);
        else if (value === "empty") v[column] = null;
        else if (value === "yes" || value === "no") v[column] = value === "yes";
        else v[column] = value; // a text state: the value itself
        if (column === "deleted" && value === "yes") v.deletedAt = ago(1);
    }
    return v;
}

module.exports = {
    study_session: {
        /** Tables that have a row in every scene. */
        tables: ["study", "study_step", "study_session", ...EXTRA],
        /** Tables that have a row in every scene; the others are made only when a run needs them. */
        base: ["study", "study_step", "study_session"],
        /** People in every scene, with their roles. The first one owns the explored row. */
        people: {"student": "student", "other student": "student", "study owner": "teacher", "admin": "admin"},
        /**
         * @param {Object} models database models
         * @param {Object} users the people, by name
         * @param {Object|null} state column values, or null for "no row yet"
         * @param {Object|null} parent states of parent rows, e.g. {study: {closed: "set"}}
         * @param {string[]} needs extra tables the run's inputs need (see EXTRA)
         */
        async make(models, users, state, parent = null, needs = []) {
            // parent: {study: {closed: "set"}} for the scene variants (see lib/plan.js).
            const study = await createStudy(models, {userId: users["study owner"].id, ...(parent?.study ? values(parent.study) : {})});
            const step = await models.study_step.findOne({where: {studyId: study.id}, raw: true});
            const session = state
                ? await createSession(models, {studyId: study.id, userId: users.student.id, ...values(state)})
                : null;
            const rows = {study: study.get({plain: true}), study_step: step, study_session: session?.get({plain: true}) ?? null};
            // Extra rows belong to the student (the owner of the explored row).
            // Only the extra rows this run's inputs need (and the rows they need), to keep the runs fast.
            const extra = await fill(models.study.sequelize, EXTRA.filter((t) => needs.includes(t)), {rows, ownerId: users.student.id});
            if (extra.failed.length) throw new Error(`scene rows could not be made: ${JSON.stringify(extra.failed)}`);
            return {
                rows,
                owner: {study_session: "student", study: "study owner", study_step: "study owner", ...Object.fromEntries(EXTRA.map((t) => [t, "student"]))},
            };
        },
    },
};
