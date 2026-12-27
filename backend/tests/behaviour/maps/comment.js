"use strict";
/**
 * Map of webserver/sockets/comment.js: situations, actions and questions.
 * Anna and Ben are students, and each has a session in Tom's study. The study uses a document of Tom.
 * Unless a question says something else, Anna wrote the comment in her own session.
 */
const {day} = require("../lib/world.js");

const WHO = {
    anna: {who: "anna"},
    ben: {who: "ben"},
    benTogether: {who: "ben", study: {collab: true}},
    tom: {who: "tom"},
};
const WHEN = {
    running: {},
    sessionFinished: {session: {end: day(-1)}},
    studyClosed: {study: {closed: day(-1)}},
    studyEnded: {study: {end: day(-1)}},
};
const COMMENT = {saved: {}, draft: {draft: true}, deleted: {deleted: true}};
const only = (values, ...names) => Object.fromEntries(names.map((n) => [n, values[n]]));

/** Tom's study with his document, a session for Anna and one for Ben, and Anna's comment. */
async function setup(world, {study = {}, session = {}, benTakesPart = true, comment = {}, inSession = true} = {}) {
    const documentId = await world.createDocument("tom");
    const s = await world.createStudy(study, {documentId});
    const annaSession = await world.createSession(s, "anna", {start: day(-2), ...session});
    const benSession = benTakesPart ? await world.createSession(s, "ben", {start: day(-2)}) : null;
    const commentId = await world.createComment("anna", documentId,
        {...(inSession ? {studySessionId: annaSession, studyStepId: s.stepId} : {}), ...comment});
    // Another document of Tom. No study uses it.
    const privateDocument = await world.createDocument("tom");
    return {study: s, annaSession, benSession, commentId, documents: [documentId, privateDocument], documentId, privateDocument};
}

const inBensSession = (c) => ({documentId: c.documentId, studySessionId: c.benSession, studyStepId: c.study.stepId});
const inAnnasSession = (c) => ({documentId: c.documentId, studySessionId: c.annaSession, studyStepId: c.study.stepId});

/** Who loads Anna's comment, and in which study. One factor, because the rule depends on both together. */
const READER = {
    herself: {who: "anna"},
    herselfDraft: {who: "anna", comment: {draft: true}},
    herselfDeleted: {who: "anna", comment: {deleted: true}},
    benSameStudy: {who: "ben"},
    benTogether: {who: "ben", study: {collab: true}},
    benTogetherDraft: {who: "ben", study: {collab: true}, comment: {draft: true}},
    benStudyClosed: {who: "ben", study: {closed: day(-1)}},
    benNotInStudy: {who: "ben", benTakesPart: false},
    benNoSession: {who: "ben", inSession: false},
    tom: {who: "tom"},
    tomStudyClosed: {who: "tom", study: {closed: day(-1)}},
};

async function load(world, c, who, event, data) {
    const find = (rows) => [rows].flat().find((r) => r?.id === c.commentId);
    return find(await world.sendAndListen(who, event, data, "commentRefresh", {accept: find}));
}

/** The same action through the comment message and through the general save message of sockets/app.js. */
const comment = (world, who, data) => world.send(who, "commentUpdate", data);
const general = (world, who, data) => world.send(who, "appDataUpdate", {table: "comment", data});
const VIA_APP = {via: ["sockets/app.js:updateData"], alwaysAsk: true};

const PLACE = {
    ownSession: {},
    ...only(WHEN, "sessionFinished", "studyClosed", "studyEnded"),
    bensSession: {target: inBensSession},
    privateDocument: {target: (c) => ({documentId: c.privateDocument})},
};
const add = {
    normal: {place: "ownSession", author: "herself", replyTo: "nobody"},
    factors: {
        place: PLACE,
        author: {herself: null, ben: "ben"},
        replyTo: {nobody: null, ben: "ben"},
    },
    async arrange(world, {place}) {
        const c = await setup(world, place);
        c.bensComment = await world.createComment("ben", c.documentId, inBensSession(c));
        return c;
    },
    message: (world, c, {place, author, replyTo}) => ({
        ...(place.target ?? inAnnasSession)(c), text: "New text", draft: false,
        ...(author ? {userId: world.people[author].id} : {}),
        ...(replyTo ? {parentCommentId: c.bensComment} : {}),
    }),
};

const CHANGE = {
    text: () => ({text: "Changed text"}),
    authorBen: (world) => ({userId: world.people.ben.id}),
    privateDocument: (world, c) => ({documentId: c.privateDocument}),
    bensSession: (world, c) => ({studySessionId: c.benSession}),
};
const edit = {
    normal: {who: "anna", comment: "saved", when: "running", change: "text"},
    factors: {who: WHO, comment: COMMENT, when: WHEN, change: CHANGE},
};
const remove = {
    normal: {who: "anna", when: "running"},
    factors: {who: WHO, when: WHEN},
};
const arrangeChange = (world, {who, comment: fields, when}) =>
    setup(world, {study: {...who.study, ...when.study}, session: when.session, comment: fields});

module.exports = {
    name: "comment",
    file: "webserver/sockets/comment.js",
    tables: ["comment"],

    /** Other places that write to this table, but are not tested here. */
    skip: {
        "db/models/annotation.js:duplicateAnnotations": "copies the comments when a document is copied, the original comments stay the same",
        "db/models/document.js:afterUpdate": "deletes the comments of a document that is deleted, who may delete a document belongs to the map of document.js",
        "db/models/study_session.js:afterUpdate": "deletes the comments of a session that is deleted, who may delete a session belongs to the map of study_session.js",
        "sockets/document.js:addDocument": "adds comments that it reads from an uploaded PDF, to the new document and with the uploader as author",
        "sockets/document.js:clearDocumentAnnotations": "deletes the comments when the file of a document is replaced, its only caller first requires an admin",
    },

    /** Comments on the documents of the situation. "watch" limits it to one comment, to ask only about that one. */
    async snapshot({models}, {documents, watch}) {
        return {
            comment: await models.comment.findAll({
                where: watch ? {id: watch} : {documentId: documents}, raw: true, order: [["id", "ASC"]],
            }),
        };
    },

    actions: {
        readOne: {
            title: "Load one comment by its number",
            reads: true,
            normal: {reader: "herself"},
            factors: {reader: READER},
            arrange: (world, {reader}) => setup(world, reader),
            act: async (world, c, {reader}) =>
                ({received: Boolean(await load(world, c, reader.who, "commentGet", {commentId: c.commentId}))}),
        },
        readList: {
            title: "Load all comments of the document",
            reads: true,
            normal: {reader: "herself"},
            factors: {reader: READER},
            arrange: (world, {reader}) => setup(world, reader),
            act: async (world, c, {reader}) =>
                ({received: Boolean(await load(world, c, reader.who, "commentGetByDocument", {documentId: c.documentId}))}),
        },
        readAuthor: {
            title: "Receive who wrote an anonymous comment",
            reads: true,
            alwaysAsk: true,
            normal: {reader: "benTogether", detail: "userName"},
            factors: {reader: only(READER, "benTogether"), detail: {userName: "userName", userNumber: "userNumber"}},
            arrange: (world, {reader}) => setup(world, {...reader, comment: {anonymous: true}}),
            async act(world, c, {reader, detail}) {
                const row = await load(world, c, reader.who, "commentGetByDocument", {documentId: c.documentId});
                if (detail === "userNumber") return {received: row?.userId === world.people.anna.id};
                const {userName} = await world.models.user.findByPk(world.people.anna.id, {raw: true});
                return {received: row?.creator_name === userName};
            },
        },
        add: {
            ...add,
            title: "Write a new comment",
            act: (world, c, pick) => comment(world, "anna", add.message(world, c, pick)),
        },
        addGeneral: {
            ...add, ...VIA_APP,
            title: "Write a new comment, general way (sockets/app.js)",
            act: (world, c, pick) => general(world, "anna", add.message(world, c, pick)),
        },
        edit: {
            ...edit,
            title: "Change a comment",
            arrange: arrangeChange,
            act: (world, c, {who, change}) => comment(world, who.who, {commentId: c.commentId, ...change(world, c)}),
        },
        editGeneral: {
            ...edit, ...VIA_APP,
            title: "Change a comment, general way (sockets/app.js)",
            arrange: arrangeChange,
            act: (world, c, {who, change}) => general(world, who.who, {id: c.commentId, ...change(world, c)}),
        },
        remove: {
            ...remove,
            title: "Delete a comment",
            arrange: arrangeChange,
            act: (world, c, {who}) => comment(world, who.who, {commentId: c.commentId, deleted: true}),
        },
        removeGeneral: {
            ...remove, ...VIA_APP,
            title: "Delete a comment, general way (sockets/app.js)",
            arrange: arrangeChange,
            act: (world, c, {who}) => general(world, who.who, {id: c.commentId, deleted: true}),
        },
        replyGoesToo: {
            title: "Delete Ben's reply together with Anna's comment",
            alwaysAsk: true,
            normal: {who: "anna"},
            factors: {who: only(WHO, "anna")},
            async arrange(world) {
                const c = await setup(world, {study: {collab: true}});
                const watch = await world.createComment("ben", c.documentId, {...inBensSession(c), parentCommentId: c.commentId});
                return {...c, watch};
            },
            act: (world, c, {who}) => comment(world, who.who, {commentId: c.commentId, deleted: true}),
        },
        highlightGoesToo: {
            title: "Delete Ben's comment together with Anna's highlight (sockets/annotation.js)",
            via: ["db/models/annotation.js:afterUpdate"],
            alwaysAsk: true,
            normal: {who: "anna"},
            factors: {who: only(WHO, "anna")},
            async arrange(world) {
                const c = await setup(world, {study: {collab: true}});
                const annotation = await world.models.annotation.create({
                    userId: world.people.anna.id, ...inAnnasSession(c), text: "Highlighted text", tagId: 1, draft: false, anonymous: false,
                }, {hooks: false});
                const watch = await world.createComment("ben", c.documentId, {...inBensSession(c), annotationId: annotation.id});
                return {...c, annotationId: annotation.id, watch};
            },
            act: (world, c, {who}) => world.send(who.who, "annotationUpdate", {annotationId: c.annotationId, deleted: true}),
        },
        botReply: {
            title: "Add a reply of the bot to Anna's comment",
            normal: {who: "anna"},
            factors: {who: only(WHO, "anna", "ben", "tom")},
            arrange: (world) => setup(world),
            act: (world, c, {who}) => comment(world, who.who,
                {...inAnnasSession(c), parentCommentId: c.commentId, text: "Summary", userId: "Bot"}),
        },
        editBot: {
            title: "Change a reply of the bot to Anna's comment",
            alwaysAsk: true,
            normal: {who: "anna"},
            factors: {who: only(WHO, "anna", "ben", "tom")},
            async arrange(world) {
                const c = await setup(world);
                const userId = await world.models.user.getUserIdByName("Bot");
                const botComment = await world.createComment("anna", c.documentId, {...inAnnasSession(c), parentCommentId: c.commentId, userId});
                return {...c, botComment};
            },
            act: (world, c, {who}) => comment(world, who.who, {commentId: c.botComment, text: "Changed text"}),
        },
    },

    batches: [
        {
            title: "Ben reads Anna's comment",
            questions: [
                {
                    id: "ben-reads-same-study", risky: true,
                    text: "Anna and Ben are in the same study. Collaboration is off, and the study is open. Anna wrote a comment in her session. Can Ben see it?",
                    covers: ["readOne/reader=benSameStudy", "readList/reader=benSameStudy"],
                },
                {
                    id: "ben-reads-together", risky: true,
                    text: "Tom switched on collaboration for the study, so Anna and Ben work together. The study is open. Anna wrote a comment in her session. Can Ben see it?",
                    covers: ["readOne/reader=benTogether", "readList/reader=benTogether"],
                },
                {
                    id: "ben-reads-closed", risky: true,
                    text: "Anna and Ben are in the same study. Collaboration is off. Tom closed the study yesterday. Can Ben now see the comment that Anna wrote in her session?",
                    covers: ["readOne/reader=benStudyClosed", "readList/reader=benStudyClosed"],
                },
                {
                    id: "ben-reads-outside", risky: true,
                    text: "Ben is not in the study, and Tom did not share the document with Ben. Anna wrote a comment in her session. Can Ben see it?",
                    covers: ["readOne/reader=benNotInStudy", "readList/reader=benNotInStudy"],
                },
                {
                    id: "ben-reads-no-session", risky: true,
                    text: "Anna wrote a comment on the document outside of any study session. Ben is in a study that uses this document. Can Ben see the comment?",
                    covers: ["readOne/reader=benNoSession", "readList/reader=benNoSession"],
                },
            ],
        },
        {
            title: "Tom reads, drafts, and deleted comments",
            questions: [
                {
                    id: "tom-reads-open", risky: true,
                    text: "Tom owns the study and the document. The study is open. Can Tom already see the comment that Anna wrote in her session?",
                    covers: ["readOne/reader=tom", "readList/reader=tom"],
                },
                {
                    id: "tom-reads-closed", risky: true,
                    text: "Tom owns the study and the document. He closed the study yesterday. Can Tom see the comment that Anna wrote in her session?",
                    covers: ["readOne/reader=tomStudyClosed", "readList/reader=tomStudyClosed"],
                },
                {
                    id: "ben-reads-draft", risky: true,
                    text: "Collaboration is on. Anna started a comment but did not save it yet, so it is a draft. Can Ben see the draft?",
                    covers: ["readOne/reader=benTogetherDraft", "readList/reader=benTogetherDraft"],
                },
                {
                    id: "own-draft",
                    text: "Anna started a comment but did not save it yet, so it is a draft. She opens the document again. Can she get her draft back?",
                    covers: ["readOne/reader=herselfDraft", "readList/reader=herselfDraft"],
                },
                {
                    id: "own-deleted",
                    text: "Anna deleted her comment. Can she still load it?",
                    covers: ["readOne/reader=herselfDeleted", "readList/reader=herselfDeleted"],
                },
            ],
        },
        {
            title: "Comments of another person",
            questions: [
                {
                    id: "ben-changes", risky: true,
                    text: "Collaboration is off. Can Ben change the text of Anna's comment, or delete the comment?",
                    covers: ["edit/who=ben", "editGeneral/who=ben", "remove/who=ben", "removeGeneral/who=ben"],
                },
                {
                    id: "ben-changes-together", risky: true,
                    text: "Collaboration is on, so Anna and Ben work together. Can Ben change the text of Anna's comment, or delete the comment?",
                    covers: ["edit/who=benTogether", "editGeneral/who=benTogether", "remove/who=benTogether", "removeGeneral/who=benTogether"],
                },
                {
                    id: "tom-changes", risky: true,
                    text: "Tom owns the study and the document. Can Tom change the text of Anna's comment, or delete the comment?",
                    covers: ["edit/who=tom", "editGeneral/who=tom", "remove/who=tom", "removeGeneral/who=tom"],
                },
                {
                    id: "write-as-ben", risky: true,
                    text: "Anna writes a new comment and names Ben as its author. Can she do this?",
                    covers: ["add/author=ben", "addGeneral/author=ben"],
                },
                {
                    id: "give-to-ben", risky: true,
                    text: "Anna already saved a comment. Can she change its author from herself to Ben?",
                    covers: ["edit/change=authorBen", "editGeneral/change=authorBen"],
                },
            ],
        },
        {
            title: "Time, drafts, and deleted comments",
            questions: [
                {
                    id: "session-finished",
                    text: "Anna finished her session yesterday. The study is still open. Can she still write a new comment in this session, or change or delete her old comment?",
                    covers: ["add/place=sessionFinished", "addGeneral/place=sessionFinished", "edit/when=sessionFinished",
                        "editGeneral/when=sessionFinished", "remove/when=sessionFinished", "removeGeneral/when=sessionFinished"],
                },
                {
                    id: "study-closed",
                    text: "Tom closed the study yesterday. Anna did not finish her session. Can she still write a new comment in this session, or change or delete her old comment?",
                    covers: ["add/place=studyClosed", "addGeneral/place=studyClosed", "edit/when=studyClosed",
                        "editGeneral/when=studyClosed", "remove/when=studyClosed", "removeGeneral/when=studyClosed"],
                },
                {
                    id: "study-ended",
                    text: "The end date of the study was yesterday, but Tom did not close it. Anna did not finish her session. Can she still write a new comment in this session, or change or delete her old comment?",
                    covers: ["add/place=studyEnded", "addGeneral/place=studyEnded", "edit/when=studyEnded",
                        "editGeneral/when=studyEnded", "remove/when=studyEnded", "removeGeneral/when=studyEnded"],
                },
                {
                    id: "change-draft",
                    text: "Anna's comment is still a draft. Can she change its text?",
                    covers: ["edit/comment=draft", "editGeneral/comment=draft"],
                },
                {
                    id: "change-deleted",
                    text: "Anna deleted her comment. Can she still change its text?",
                    covers: ["edit/comment=deleted", "editGeneral/comment=deleted"],
                },
            ],
        },
        {
            title: "The place of a comment",
            questions: [
                {
                    id: "write-in-bens-session", risky: true,
                    text: "Anna and Ben are in the same study. Collaboration is off. Can Anna write a new comment in Ben's session?",
                    covers: ["add/place=bensSession", "addGeneral/place=bensSession"],
                },
                {
                    id: "write-on-private-document", risky: true,
                    text: "Tom has another document. He did not share it with Anna, and no study uses it. Can Anna write a new comment on this document?",
                    covers: ["add/place=privateDocument", "addGeneral/place=privateDocument"],
                },
                {
                    id: "reply-to-ben", risky: true,
                    text: "Collaboration is off. Ben wrote a comment in his session. Can Anna write a reply to Ben's comment?",
                    covers: ["add/replyTo=ben", "addGeneral/replyTo=ben"],
                },
                {
                    id: "move-to-private-document", risky: true,
                    text: "Tom has another document. He did not share it with Anna, and no study uses it. Can Anna move her saved comment to this document?",
                    covers: ["edit/change=privateDocument", "editGeneral/change=privateDocument"],
                },
                {
                    id: "move-to-bens-session", risky: true,
                    text: "Anna and Ben are in the same study. Collaboration is off. Can Anna move her saved comment from her session to Ben's session?",
                    covers: ["edit/change=bensSession", "editGeneral/change=bensSession"],
                },
            ],
        },
        {
            title: "Replies and the bot",
            questions: [
                {
                    id: "delete-with-reply", risky: true,
                    text: "Collaboration is on. Ben replied to Anna's comment. Anna deletes her own comment. Is Ben's reply deleted too?",
                    covers: ["replyGoesToo/always"],
                },
                {
                    id: "delete-with-highlight", risky: true,
                    text: "Collaboration is on. Anna highlighted a sentence in the document, and Ben wrote a comment on this highlight. Anna deletes her highlight. Is Ben's comment deleted too?",
                    covers: ["highlightGoesToo/always"],
                },
                {
                    id: "bot-anna",
                    text: "Anna asked the bot for a summary, and the bot wrote a reply to her comment. Can Anna change the text of the bot's reply?",
                    covers: ["editBot/always"],
                },
                {
                    id: "bot-ben", risky: true,
                    text: "Collaboration is off. Can Ben add a reply of the bot to Anna's comment, or change a reply that the bot already wrote there?",
                    covers: ["botReply/who=ben", "editBot/who=ben"],
                },
                {
                    id: "bot-tom", risky: true,
                    text: "Tom owns the study and the document. Can Tom add a reply of the bot to Anna's comment, or change a reply that the bot already wrote there?",
                    covers: ["botReply/who=tom", "editBot/who=tom"],
                },
            ],
        },
        {
            title: "Anonymous comments, and the general way to save",
            questions: [
                {
                    id: "anonymous-name", risky: true,
                    text: "Collaboration is on. Anna's comment is anonymous. Can Ben's browser receive Anna's user name, or her user number, together with the comment?",
                    covers: ["readAuthor/always", "readAuthor/detail=userNumber"],
                },
                {
                    id: "general-way", risky: true,
                    text: "The comment page has its own message to save a comment. CARE also has a general message that saves data for many other pages. Can Anna use the general message to write, change, or delete her own comment?",
                    covers: ["addGeneral/always", "editGeneral/always", "removeGeneral/always"],
                },
            ],
        },
    ],
};
