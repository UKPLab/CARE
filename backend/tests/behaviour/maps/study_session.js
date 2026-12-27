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
const LIMIT = {
    none: {},
    zero: {limitSessions: 0, limitSessionsPerUser: 0},
    perUserReached: {limitSessionsPerUser: 1},
    totalReached: {limitSessions: 1},
    reachedForBen: {limitSessionsPerUser: 1, benHasOne: true},
};
const only = (values, ...names) => Object.fromEntries(names.map((n) => [n, values[n]]));
const WHO = {anna: "anna", ben: "ben", tom: "tom"};

const annasSession = async (world, {session, study}) => {
    const s = await world.createStudy(study);
    return {study: s, sessionId: await world.createSession(s, "anna", session)};
};

/** Tom's study. Anna or Ben already has a session, if the situation needs it. */
async function arrangeNew(world, {study, limit}) {
    const s = await world.createStudy({...study, ...limit});
    if (limit.limitSessionsPerUser) await world.createSession(s, "anna", SESSION.running);
    if (limit.limitSessions) await world.createSession(s, "ben", SESSION.running);
    return {study: s};
}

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

    /** What no situation tries, with the reason. The script checks this list. */
    notTried: {
        [`sendSessionStartEmail: this.server.logger.warn(\`Cannot send session start email: user \${study.userId} h`]: "every user has an e-mail address",
        "sendSessionFinishEmail: if (study.closed) { return;": "a closed study refuses the Finish action before this",
        [`sendSessionFinishEmail: this.server.logger.warn(\`Cannot send session finish email: user \${study.userId}`]: "every user has an e-mail address",
        "sendSessionStartEmail: (user) never no": "a study always belongs to a user",
        "sendSessionStartEmail: (user.email) never no": "every user has an e-mail address",
        "sendSessionStartEmail: (await this.models[\"setting\"].get(\"system.baseUrl\")) never no": "only changes the link in the e-mail",
        "sendSessionFinishEmail: (user) never no": "a study always belongs to a user",
        "sendSessionFinishEmail: (user.email) never no": "every user has an e-mail address",
        "sendSessionFinishEmail: (await this.models[\"setting\"].get(\"system.baseUrl\")) never no": "only changes the link in the e-mail",
        "table document_data": "copied together with the session for some kinds of documents, in the same way as comments",
        "table document_edit": "copied only for text documents, in the same way as comments",
        "table comment_vote": "copied together with a comment, no rule of this file reads votes",
        "sendSessionStartEmail: if (!session || session.deleted || session.start == null) { return;": "only if somebody deletes the session at the same moment",
        "sendSessionStartEmail: (session) never no": "only if somebody deletes the session at the same moment",
        "sendSessionStartEmail: (session.deleted) never yes": "only if somebody deletes the session at the same moment",
        "sendSessionStartEmail: (session.start == null) never yes": "this function is only called for a session that just started",
        "sendSessionStartEmail: (study) never no": "a session always belongs to a study",
        "sendSessionFinishEmail: (study) never no": "a session always belongs to a study",
        "updateData: if (field.required) {": "only for tables with a list of form fields, sessions have none",
        'updateData: if ("table" in f.options) {': "only for tables with a list of form fields, sessions have none",
        "updateData: ('closed' in data.data) never yes": "only a study can be closed, sessions have no such value",
        "updateData: (this.models[data.table].foreignOwner) never yes": "only for the tables that share something with another person",
        "startNewGeneral/limit=reachedForBen": "about the person who gets a copy, for Anna it is the same as perUserReached",
        "startStudySession: this.server.logger.error(`Failed to send session start email:`, error);": "only when sending an e-mail fails",
        "finishStudySession: this.server.logger.error(`Failed to send session finish email:`, error);": "only when sending an e-mail fails",
        'startStudySession: throw new TranslatableError("errors.studies.studySession.notFound");': "a session number that does not exist, refused earlier by the access check",
        'finishStudySession: throw new TranslatableError("errors.studies.studySession.notFound");': "a session number that does not exist, refused earlier by the access check",
        'finishStudySession: throw new TranslatableError("errors.studies.studySession.idRequired");': "a message without a session number, no page sends this",
        "startStudySession: (data.studySessionId !== 0) never no": "the number 0 means a new session, the same as no number",
        "startStudySession: (data.studyId) never no": "a message without a study and without a session, no page sends this",
        "startStudySession: (session) never no": "the database always returns the saved session, otherwise it stops with an error",
        "finishStudySession: (study) never no": "a session always belongs to a study",
        "startStudySession: (data.studySessionId) no + (shouldSendSessionStartEmail) no never together": "a new session always sends the start e-mail",
        "startNew/limit=reachedForBen": "about the person who gets a copy, for Anna it is the same as perUserReached",
        "copy/limit=perUserReached": "for a copy it is Ben who has reached the limit, see reachedForBen",
        "finishAgain/who=ben,tom": "who may finish a session is asked for the normal Finish action",
        "study_session.numberSteps": "the number of steps already done, no rule of this file reads it",
        "study_session.studyStepIdMax": "the last step that was reached, no rule of this file reads it",
        "study.collab": "a setting that this file does not read",
        "study.resumable": "a setting that this file does not read",
        "study.timeLimit": "a setting that this file does not read, the page counts the time",
        "study.anonymize": "a setting that this file does not read",
        "study.userIdClosed": "saves who closed the study, no rule of this file reads it",
        "study.template": "a setting that this file does not read",
    },

    stateOf: (session) => (session.deleted ? "deleted" : session.end ? "finished" : session.start ? "running" : "neverStarted"),

    actions: {
        startNew: {
            title: "Start a new session",
            normal: {study: "open", limit: "none"},
            factors: {
                study: STUDY,
                limit: only(LIMIT, "none", "zero", "perUserReached", "totalReached"),
            },
            arrange: arrangeNew,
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
            normal: {who: "anna", setting: "multipleSubmissions"},
            factors: {who: only(WHO, "anna"), setting: {multipleSubmissions: {multipleSubmit: true}}},
            arrange: (world, {setting}) => annasSession(world, {session: SESSION.finished, study: setting}),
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
                who: WHO, session: SESSION, study: STUDY,
                limit: only(LIMIT, "none", "zero", "reachedForBen", "totalReached"),
            },
            async arrange(world, {session, study, limit: {benHasOne, ...limit}}) {
                const c = await annasSession(world, {session, study: {...study, ...limit}});
                if (benHasOne) await world.createSession(c.study, "ben", SESSION.running);
                return c;
            },
            act: (world, c, {who}) => world.send(who, "studySessionCopy",
                {studySession: {id: c.sessionId}, userIds: [world.people.ben.id]}),
        },
        copyComment: {
            title: "Copy a comment together with the session",
            alwaysAsk: true,
            normal: {comment: "onHighlight"},
            factors: {comment: {onHighlight: true, general: false}},
            async arrange(world, {comment}) {
                const documentId = await world.createDocument("tom");
                const s = await world.createStudy({}, {documentId});
                const sessionId = await world.createSession(s, "anna", SESSION.finished);
                const place = {studySessionId: sessionId, studyStepId: s.stepId};
                const annotation = comment ? await world.models.annotation.create({
                    userId: world.people.anna.id, documentId, ...place, text: "Highlighted text", tagId: 1, draft: false, anonymous: false,
                }, {hooks: false}) : null;
                const commentId = await world.createComment("anna", documentId, {...place, annotationId: annotation?.id ?? null});
                return {study: s, sessionId, documentId, annotationId: annotation?.id, commentId};
            },
            act: (world, c) => world.send("tom", "studySessionCopy",
                {studySession: {id: c.sessionId}, userIds: [world.people.ben.id]}),
            happened: ({rows}) => rows.some((r) => r.table === "comment" && !r.old),
        },
        startNewGeneral: {
            title: "Start a new session, general way (sockets/app.js)",
            sameRuleAs: "startNew",
            via: ["sockets/app.js:updateData"],
            normal: {study: "open", limit: "none", for: "herself"},
            factors: {study: STUDY, limit: only(LIMIT, "none", "zero", "perUserReached", "totalReached"), for: {herself: null, ben: "ben"}},
            arrange: arrangeNew,
            act: (world, {study}, pick) => world.send("anna", "appDataUpdate",
                {table: "study_session", data: {studyId: study.id, start: new Date(), ...(pick.for ? {userId: world.people[pick.for].id} : {})}}),
        },
        remove: {
            title: "Delete a session (sockets/app.js)",
            via: ["sockets/app.js:updateData"],
            normal: {}, // every person is a question
            factors: {who: WHO},
            arrange: (world) => annasSession(world, {session: SESSION.finished}),
            act: (world, c, {who}) => world.send(who, "appDataUpdate", {table: "study_session", data: {id: c.sessionId, deleted: true}}),
        },
        changeOther: {
            title: "Change other values of a session (sockets/app.js)",
            via: ["sockets/app.js:updateData"],
            normal: {},
            factors: {value: {start: () => ({start: day(-1)}), owner: (world) => ({userId: world.people.ben.id})}},
            arrange: (world) => annasSession(world, {session: SESSION.running}),
            act: (world, c, {value}) => world.send("anna", "appDataUpdate", {table: "study_session", data: {id: c.sessionId, ...value(world)}}),
        },
        mail: {
            title: "Send Tom an e-mail about a session",
            normal: {},
            factors: {when: {
                started: {event: "studySessionStart", session: SESSION.neverStarted, study: {enableEmailNotifications: true}},
                finished: {event: "studySessionFinish", session: SESSION.running, study: {enableEmailNotifications: true}},
            }},
            arrange: (world, {when}) => annasSession(world, when),
            act: (world, c, {when}) => world.send("anna", when.event, {studyId: c.study.id, studySessionId: c.sessionId}),
            happened: ({mails, people}) => mails.some((m) => m.to === people.tom.email),
        },
        list: {
            title: "See the list of all sessions of a study",
            reads: true,
            normal: {who: "tom"},
            factors: {who: WHO},
            arrange: (world) => annasSession(world, {session: SESSION.running, study: STUDY.open}),
            async act(world, c, {who}) {
                const rows = await world.sendAndListen(who, "studySessionSubscribe", {studyId: c.study.id}, "study_sessionRefresh");
                await world.send(who, "studySessionUnsubscribe", {studyId: c.study.id});
                return {received: Array.isArray(rows) && rows.some((r) => r.id === c.sessionId)};
            },
        },
    },

    batches: [
        {
            title: "Other people and Anna's session",
            questions: [
                {
                    id: "other-student", risky: true,
                    text: "The session belongs to Anna. Ben is another student. Can Ben do this with Anna's session?",
                    covers: {
                        "start/who=ben": "start it",
                        "finish/who=ben": "finish it",
                        "changeEnd/who=ben": "change the time when it ended",
                        "copy/who=ben": "copy it",
                        "list/who=ben": "see it in the list of all sessions",
                    },
                },
                {
                    id: "teacher-acts", risky: true,
                    text: "Tom owns the study. Can Tom do this with Anna's session?",
                    covers: {
                        "start/who=tom": "start it",
                        "finish/who=tom": "finish it",
                        "changeEnd/who=tom": "change the time when it ended",
                    },
                },
                {
                    id: "student-copies-or-lists", risky: true,
                    text: "Can Anna do this?",
                    covers: {
                        "copy/who=anna": "copy her own session for Ben",
                        "list/who=anna": "see the list of all sessions of the study",
                    },
                },
                {
                    id: "change-end-directly", risky: true,
                    text: "Anna's session is running. CARE saves the time when a session ended. Can Anna choose this time herself, for example 5 days in the future?",
                    covers: ["changeEnd/always"],
                },
                {
                    id: "delete-session", risky: true,
                    text: "Anna finished her session. Who can delete it?",
                    covers: {"remove/who=anna": "Anna", "remove/who=ben": "Ben, another student", "remove/who=tom": "Tom, the owner of the study"},
                },
            ],
        },
        {
            title: "New sessions and times",
            questions: [
                {
                    id: "start-for-ben", risky: true,
                    text: "Can Anna start a new session that belongs to Ben?",
                    covers: ["startNew/for=ben"],
                },
                {
                    id: "change-other", risky: true,
                    text: "Anna's session began 2 days ago and is still running. Can Anna do this?",
                    covers: {"changeOther/value=start": "change the time when it began, for example to yesterday", "changeOther/value=owner": "give the session to Ben"},
                },
            ],
        },
        {
            title: "The study is not open, or the session is deleted",
            questions: [
                {
                    id: "study-closed",
                    text: "Tom closed the study yesterday. Can Anna still do this?",
                    covers: {
                        "startNew/study=closed": "start a new session",
                        "start/study=closed": "start the session that Tom assigned to her",
                        "finish/study=closed": "finish her running session",
                        "changeEnd/study=closed": "change the time when her session ended",
                    },
                },
                {
                    id: "study-not-begun",
                    text: "The study begins tomorrow. Can Anna already do this?",
                    covers: {
                        "startNew/study=notBegun": "start a new session",
                        "start/study=notBegun": "start the session that Tom assigned to her",
                        "finish/study=notBegun": "finish her running session",
                        "changeEnd/study=notBegun": "change the time when her session ended",
                    },
                },
                {
                    id: "study-ended",
                    text: "The end date of the study was yesterday, but Tom did not close it. Can Anna still do this?",
                    covers: {
                        "startNew/study=ended": "start a new session",
                        "start/study=ended": "start the session that Tom assigned to her",
                        "finish/study=ended": "finish her running session",
                        "changeEnd/study=ended": "change the time when her session ended",
                    },
                },
                {
                    id: "session-deleted",
                    text: "Anna's session was deleted. Can Anna still do this?",
                    covers: {
                        "start/session=deleted": "start it",
                        "finish/session=deleted": "finish it",
                        "changeEnd/session=deleted": "change the time when it ended",
                    },
                },
            ],
        },
        {
            title: "Start",
            questions: [
                {
                    id: "start-zero-limit",
                    text: "The session limits of the study are 0, which means \"no limit\". Can Anna start a new session?",
                    covers: ["startNew/limit=zero"],
                },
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
                    text: "Anna never started her session. Can she do this?",
                    covers: {"finish/session=neverStarted": "finish it", "changeEnd/session=neverStarted": "change the time when it ended"},
                },
                {
                    id: "finish-twice",
                    text: "Multiple submissions are off. Anna finished her session yesterday. Can she do this?",
                    covers: {"finish/session=finished": "finish it again", "changeEnd/session=finished": "change the time when it ended"},
                },
                {
                    id: "finish-twice-allowed",
                    text: "Tom switched on \"multiple submissions\" for the study. Anna finished her session yesterday. Can she finish it again?",
                    covers: ["finishAgain/always"],
                },
                {
                    id: "mail-to-tom",
                    text: "Tom switched on e-mails for his study. Does Tom receive an e-mail in this case?",
                    covers: {"mail/when=started": "Anna starts her session", "mail/when=finished": "Anna finishes her session"},
                },
            ],
        },
        {
            title: "Copy with limits",
            questions: [
                {
                    id: "copy-limit-reached",
                    text: "The study has a limit for sessions, and it is reached. Can Tom still copy Anna's session for Ben in this case?",
                    covers: {
                        "copy/limit=reachedForBen": "the limit is 1 session for each student, and Ben already has 1",
                        "copy/limit=totalReached": "the limit is 1 session for the full study, and Anna has it",
                    },
                },
                {
                    id: "copy-zero-limit",
                    text: "The session limits of the study are 0, which means \"no limit\". Can Tom copy a session there?",
                    covers: ["copy/limit=zero"],
                },
                {
                    id: "copy-content",
                    text: "Anna wrote a comment in her session. Tom copies the session for Ben. Does Ben's copy also contain this comment?",
                    covers: {"copyComment/always": "a comment on a highlighted sentence", "copyComment/comment=general": "a general comment, without a highlight"},
                },
            ],
        },
        {
            title: "Copy",
            questions: [
                {
                    id: "copy-unfinished",
                    text: "Anna did not finish her session. Can Tom copy it for Ben in this case?",
                    covers: {"copy/session=neverStarted": "Anna never started it", "copy/session=running": "it is running"},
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
                    id: "copy-outside-dates",
                    text: "The study is outside its dates. Can Tom copy Anna's session for Ben in this case?",
                    covers: {"copy/study=notBegun": "the study begins tomorrow", "copy/study=ended": "its end date was yesterday"},
                },
            ],
        },
    ],
};
