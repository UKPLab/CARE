"use strict";
/**
 * Map of webserver/sockets/study_session.js: situations, actions and questions.
 * Anna and Ben are students. Tom is the teacher who owns the study.
 * Unless a question says something else, the session is Anna's.
 */
const {day} = require("../lib/world.js");

const SESSION = {
    neverStarted: {},
    running: {start: day(-2)},
    finished: {start: day(-2), end: day(-1)},
    deleted: {start: day(-2), deleted: true},
};
const STUDY = {
    open: {},
    closed: {closed: day(-1)},
    notBegun: {start: day(1)},
    ended: {end: day(-1)},
};
const only = (values, ...names) => Object.fromEntries(names.map((n) => [n, values[n]]));
const WHO = {anna: "anna", ben: "ben", tom: "tom"};

const annasSession = async (world, {session, study}) => {
    const s = await world.createStudy(study);
    return {study: s, sessionId: await world.createSession(s, "anna", session)};
};

module.exports = {
    name: "study_session",
    file: "webserver/sockets/study_session.js",
    tables: ["study_session", "study"],

    /** Other places that write to these tables, but are not tested here. */
    skip: {
        "db/models/document.js:afterUpdate": "deletes the studies of a document that is deleted",
        "db/models/document.js:cascadeDeletionByDocument": "deletes the studies of a document that is deleted",
        "db/models/project.js:afterUpdate": "deletes the studies of a project that is deleted",
        "db/models/study.js:deleteStudySessions": "deletes the sessions of a study that is deleted",
        "sockets/assignment.js:createAssignment": "creates a new study, belongs to the map of assignment.js",
        "sockets/assignment.js:addReviewer": "a teacher assigns sessions, belongs to the map of assignment.js",
        "sockets/study.js:closeStudy": "changes only the study, belongs to the map of study.js",
        "sockets/study.js:closeBulk": "changes only the study, belongs to the map of study.js",
        "sockets/study.js:openBulk": "changes only the study, belongs to the map of study.js",
        "sockets/study.js:deleteBulk": "changes only the study, belongs to the map of study.js",
        "sockets/study.js:saveStudyAsTemplate": "creates a new study or template, belongs to the map of study.js",
    },

    /** All rows that an action could change, also when another socket file changes them. */
    async snapshot({models}, {study}) {
        const all = {raw: true, order: [["id", "ASC"]]};
        return {
            study: await models.study.findAll({where: {id: study.id}, ...all}),
            study_session: await models.study_session.findAll({where: {studyId: study.id}, ...all}),
        };
    },

    actions: {
        startNew: {
            title: "Start a new session",
            normal: {study: "open", limit: "none"},
            factors: {
                study: STUDY,
                limit: {none: {}, perUserReached: {limitSessionsPerUser: 1}, totalReached: {limitSessions: 1}},
            },
            async arrange(world, {study, limit}) {
                const s = await world.createStudy({...study, ...limit});
                if (limit.limitSessionsPerUser) await world.createSession(s, "anna", SESSION.running);
                if (limit.limitSessions) await world.createSession(s, "ben", SESSION.running);
                return {study: s};
            },
            act: (world, {study}) => world.send("anna", "studySessionStart", {studyId: study.id}),
        },
        start: {
            title: "Start an assigned session",
            normal: {who: "anna", session: "neverStarted", study: "open"},
            factors: {who: WHO, session: SESSION, study: STUDY},
            arrange: annasSession,
            act: (world, c, {who}) => world.send(who, "studySessionStart", {studyId: c.study.id, studySessionId: c.sessionId}),
        },
        finish: {
            title: "Finish a session",
            normal: {who: "anna", session: "running", study: "open"},
            factors: {who: WHO, session: SESSION, study: STUDY},
            arrange: annasSession,
            act: (world, c, {who}) => world.send(who, "studySessionFinish", {studySessionId: c.sessionId}),
        },
        finishAgain: {
            title: "Finish a finished session again, multiple submissions are on",
            alwaysAsk: true,
            normal: {who: "anna"},
            factors: {who: only(WHO, "anna")},
            arrange: (world) => annasSession(world, {session: SESSION.finished, study: {multipleSubmit: true}}),
            act: (world, c, {who}) => world.send(who, "studySessionFinish", {studySessionId: c.sessionId}),
        },
        changeEnd: {
            title: "Change the end time directly (sockets/app.js)",
            via: ["sockets/app.js:updateData"],
            alwaysAsk: true, // this way does not use the Finish action, so even the base case is a question
            normal: {who: "anna", session: "running", study: "open"},
            factors: {who: WHO, session: SESSION, study: STUDY},
            arrange: annasSession,
            act: (world, c, {who}) => world.send(who, "appDataUpdate",
                {table: "study_session", data: {id: c.sessionId, end: day(5)}}),
        },
        copy: {
            title: "Copy a session for another student",
            normal: {who: "tom", session: "finished", study: "open", limit: "none"},
            factors: {
                who: WHO, session: SESSION, study: only(STUDY, "open", "closed"),
                limit: {none: {}, zero: {limitSessions: 0, limitSessionsPerUser: 0}},
            },
            async arrange(world, {session, study, limit}) {
                return annasSession(world, {session, study: {...study, ...limit}});
            },
            act: (world, c, {who}) => world.send(who, "studySessionCopy",
                {studySession: {id: c.sessionId}, userIds: [world.people.ben.id]}),
        },
        list: {
            title: "See the list of all sessions of a study",
            reads: true,
            normal: {who: "tom"},
            factors: {who: WHO},
            arrange: (world) => annasSession(world, {session: SESSION.running, study: STUDY.open}),
            async act(world, c, {who}) {
                const rows = await world.sendAndListen(who, "studySessionSubscribe", {studyId: c.study.id}, "study_sessionRefresh");
                world.people[who].socket.emit("studySessionUnsubscribe", {studyId: c.study.id});
                return {received: Array.isArray(rows) && rows.some((r) => r.id === c.sessionId)};
            },
        },
    },

    batches: [
        {
            title: "People",
            questions: [
                {
                    id: "other-student", risky: true,
                    text: "The session belongs to Anna. Can Ben, another student, start it, finish it, change its end time, copy it, or see it in the list?",
                    covers: ["start/who=ben", "finish/who=ben", "changeEnd/who=ben", "copy/who=ben", "list/who=ben"],
                },
                {
                    id: "teacher-acts", risky: true,
                    text: "Tom owns the study. Can Tom start or finish Anna's session, or change its end time?",
                    covers: ["start/who=tom", "finish/who=tom", "changeEnd/who=tom"],
                },
                {
                    id: "student-copies-or-lists", risky: true,
                    text: "Can Anna copy her own session for Ben, or see the list of all sessions of the study?",
                    covers: ["copy/who=anna", "list/who=anna"],
                },
            ],
        },
        {
            title: "The study is not open, or the session is deleted",
            questions: [
                {
                    id: "study-closed",
                    text: "Tom closed the study yesterday. Can Anna still start a new session, start her assigned session, finish it, or change its end time?",
                    covers: ["startNew/study=closed", "start/study=closed", "finish/study=closed", "changeEnd/study=closed"],
                },
                {
                    id: "study-not-begun",
                    text: "The study begins tomorrow. Can Anna already start a new session, start her assigned session, finish it, or change its end time?",
                    covers: ["startNew/study=notBegun", "start/study=notBegun", "finish/study=notBegun", "changeEnd/study=notBegun"],
                },
                {
                    id: "study-ended",
                    text: "The end date of the study was yesterday, but Tom did not close it. Can Anna still start a new session, start her assigned session, finish it, or change its end time?",
                    covers: ["startNew/study=ended", "start/study=ended", "finish/study=ended", "changeEnd/study=ended"],
                },
                {
                    id: "session-deleted",
                    text: "Anna's session was deleted. Can Anna still start it, finish it, or change its end time?",
                    covers: ["start/session=deleted", "finish/session=deleted", "changeEnd/session=deleted"],
                },
            ],
        },
        {
            title: "Start",
            questions: [
                {
                    id: "limit-per-user",
                    text: "The limit is 1 session for each student, and Anna already has 1. Can she start another new session?",
                    covers: ["startNew/limit=perUserReached"],
                },
                {
                    id: "limit-total",
                    text: "The limit is 1 session for the full study, and Ben already has it. Can Anna start a new session?",
                    covers: ["startNew/limit=totalReached"],
                },
                {
                    id: "start-running",
                    text: "Anna started her session 2 days ago, and it is running. She sends \"start\" again. Can this change the saved session?",
                    covers: ["start/session=running"],
                },
                {
                    id: "start-finished",
                    text: "Anna finished her session yesterday. She sends \"start\" again. Can this change the saved session?",
                    covers: ["start/session=finished"],
                },
            ],
        },
        {
            title: "Finish",
            questions: [
                {
                    id: "finish-never-started",
                    text: "Anna never started her session. Can she finish it, or directly change the time when her session ended?",
                    covers: ["finish/session=neverStarted", "changeEnd/session=neverStarted"],
                },
                {
                    id: "finish-twice",
                    text: "Multiple submissions are off. Anna finished her session yesterday. Can she finish it again, or directly change the time when her session ended?",
                    covers: ["finish/session=finished", "changeEnd/session=finished"],
                },
                {
                    id: "finish-twice-allowed",
                    text: "Tom switched on \"multiple submissions\" for the study. Anna finished her session yesterday. Can she finish it again?",
                    covers: ["finishAgain/always"],
                },
                {
                    id: "change-end-directly", risky: true,
                    text: "Anna's session is running. CARE saves the time when a session ended. Can Anna set this time herself, for example to 5 days in the future, without the Finish button?",
                    covers: ["changeEnd/always"],
                },
            ],
        },
        {
            title: "Copy",
            questions: [
                {
                    id: "copy-unfinished",
                    text: "Tom copies Anna's session for Ben, but Anna did not finish it (she never started it, or it is running). Can he do this?",
                    covers: ["copy/session=neverStarted", "copy/session=running"],
                },
                {
                    id: "copy-deleted",
                    text: "Anna's session was deleted. Can Tom still copy it for Ben?",
                    covers: ["copy/session=deleted"],
                },
                {
                    id: "copy-closed-study",
                    text: "Tom closed the study. Can he still copy Anna's session for Ben?",
                    covers: ["copy/study=closed"],
                },
                {
                    id: "copy-zero-limit",
                    text: "The session limits of the study are 0, which means \"no limit\". Can Tom copy a session there?",
                    covers: ["copy/limit=zero"],
                },
            ],
        },
    ],
};
