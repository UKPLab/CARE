"use strict";
/**
 * How to put a row of a table into a given state, for the state explorer.
 * One small recipe per table. A recipe only makes rows; it decides nothing about what should happen.
 * A table without its own recipe gets one made from the database schema (fromSchema below).
 */
const {createStudy, createSession} = require("../helpers/studies.js");
const {fill} = require("./lib/filler.js");
const code = require("./lib/code.js");
const {rawState} = require("./lib/states.js");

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

const PEOPLE = {"student": "student", "other student": "student", "study owner": "teacher", "admin": "admin"};

/**
 * A recipe made from the database schema alone, for a table without its own recipe. The row and its
 * parents are made by the filler (lib/filler.js); the student owns the row (its userId), and the other
 * people are the same four as everywhere. The state is written onto the row with plain SQL, like the seeds.
 * Good enough to explore a table; a table with rules about its parents (like study_session) gets its own recipe.
 */
function fromSchema(table) {
    const parents = code.parentsOf(table).map((p) => p.table).filter((t) => t !== table);
    // The study tables too, so that events about studies and sessions can be run in this table's scene.
    const extra = ["study", "study_step", "study_session", ...EXTRA].filter((t) => t !== table && !parents.includes(t));
    return {
        fromSchema: true,
        tables: [table, ...parents, ...extra],
        base: [table, ...parents],
        people: PEOPLE,
        async make(models, users, state, parent = null, needs = []) {
            const db = models[table].sequelize;
            const rows = {};
            const ownerId = users.student.id;
            // Parents first, then the row (only when the state says there is one), then what the run needs.
            let made = await fill(db, parents, {rows, ownerId});
            if (state) {
                const mine = await fill(db, [table], {rows, ownerId});
                made = {made: [...made.made, ...mine.made], failed: [...made.failed, ...mine.failed]};
                const v = values(rawState(table, state));
                if (rows[table] && Object.keys(v).length) {
                    const cols = Object.keys(v);
                    const [updated] = await db.query(`UPDATE "${table}" SET ${cols.map((c) => `"${c}" = :${c}`).join(", ")} WHERE id = :id RETURNING *`,
                        {replacements: {...v, id: rows[table].id}});
                    rows[table] = updated[0];
                }
            }
            const more = await fill(db, extra.filter((t) => needs.includes(t)), {rows, ownerId});
            const failed = [...made.failed, ...more.failed];
            if (failed.length) throw new Error(`scene rows could not be made: ${JSON.stringify(failed)}`);
            // The study belongs to the study owner, as in the study_session recipe, so that "study owner" means it.
            if (rows.study && table !== "study") {
                await db.query(`UPDATE "study" SET "userId" = :uid WHERE id = :id`, {replacements: {uid: users["study owner"].id, id: rows.study.id}});
                rows.study.userId = users["study owner"].id;
            }
            if (!state) rows[table] = null;
            const owner = Object.fromEntries([table, ...parents, ...extra].map((t) => [t, "student"]));
            if (table !== "study") { owner.study = "study owner"; owner.study_step = "study owner"; }
            return {rows, owner};
        },
    };
}

/** Tables with their own recipe. CI and the nightly run explore these. */
const RECIPES = {
    study_session: {
        /** Tables that have a row in every scene. */
        tables: ["study", "study_step", "study_session", ...EXTRA],
        /** Tables that have a row in every scene; the others are made only when a run needs them. */
        base: ["study", "study_step", "study_session"],
        /** People in every scene, with their roles. The first one owns the explored row. */
        people: PEOPLE,
        /**
         * @param {Object} models database models
         * @param {Object} users the people, by name
         * @param {Object|null} state column values, or null for "no row yet"
         * @param {Object|null} parent states of parent rows, e.g. {study: {closed: "set"}}
         * @param {string[]} needs extra tables the run's inputs need (see EXTRA)
         */
        async make(models, users, state, parent = null, needs = []) {
            // parent: {study: {closed: "set"}} for the scene variants (see lib/plan.js).
            const study = await createStudy(models, {userId: users["study owner"].id, ...(parent?.study ? values(rawState("study", parent.study)) : {})});
            const step = await models.study_step.findOne({where: {studyId: study.id}, raw: true});
            const session = state
                ? await createSession(models, {studyId: study.id, userId: users.student.id, ...values(rawState("study_session", state))})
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

module.exports = {
    /** The tables that CI and the nightly run explore. */
    listed: () => Object.keys(RECIPES),
    /** The recipe of a table: its own, or one made from the schema. */
    recipe: (table) => RECIPES[table] ?? fromSchema(table),
    values,
};
