const {randomUUID} = require("node:crypto");
const {startCare} = require("../helpers/care.js");
const {createStudy, createSession} = require("../helpers/studies.js");

// The rows are written directly, without the model hooks, like in helpers/studies.js.
const WITHOUT_HOOKS = {hooks: false};

// How long a "no" row waits for anything about the comment before it checks that nothing arrived.
const QUIET_MS = 300;
// How long a "yes" row waits at most for the saved comment.
const ARRIVE_MS = 2000;

// What the words in the tables mean.
// who:      "author" wrote the comment. "other user" is a second normal user. "third user" is a third
//           normal user. Documents and studies belong to a fourth user, the owner.
// document: in tables A and B the document is public, so everybody can open it.
// should:   "allowed" = reply is success and the comment rows change only as asked.
//           "refused" = reply is an error (not a crash) and no comment row changes.
// receiver: in table D the author saves a comment on a document that is used in a collaborative study,
//           in which the author and the other user each have a session. The comment is in the author's
//           session.
//           "has the document open" = the socket did what the annotator does when it opens:
//           documentSubscribe and subscribeAppData for the comment table.
// gets it:  "yes" = the receiver's socket gets the saved comment within ARRIVE_MS.
//           "no"  = the receiver's socket gets nothing about this comment within QUIET_MS.
// source:   where the answer came from. "stand-in" = Claude as developer stand-in, 31 Dec.

/** Every object (also nested in arrays) of a pushed event whose id is the comment id. */
function rowsAbout(events, commentId) {
    const found = [];
    const walk = (value) => {
        if (Array.isArray(value)) {
            value.forEach(walk);
        } else if (value && typeof value === "object") {
            if (value.id === commentId) {
                found.push(value);
            }
            Object.values(value).forEach(walk);
        }
    };
    events.forEach(({data}) => walk(data));
    return found;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe("commentUpdate", () => {
    let care;
    let models;
    let tagId;
    const users = {};
    const clients = {};

    beforeAll(async () => {
        care = await startCare();
        models = care.models;
        for (const who of ["author", "other user", "third user", "owner"]) {
            users[who] = await care.createUser();
            clients[who] = await care.connect(users[who]);
        }
        tagId = (await models.tag.findOne({raw: true})).id;
    });

    afterAll(() => care?.stop());

    const createDocument = (values) => models.document.create(
        {name: "Integration test", hash: randomUUID(), userId: users["owner"].id, type: 0, projectId: 1, public: true, ...values},
        WITHOUT_HOOKS
    );
    const createAnnotation = (documentId, values = {}) => models.annotation.create(
        {userId: users["author"].id, documentId, tagId, text: "highlighted text", selectors: {}, draft: false, ...values},
        WITHOUT_HOOKS
    );
    const createComment = (values) => models.comment.create(
        {text: "original text", draft: false, tags: "[]", anonymous: false, deleted: false, ...values},
        WITHOUT_HOOKS
    );
    const readComments = (documentId) => models.comment.findAll(
        {where: {documentId}, order: [["id", "ASC"]], raw: true}
    );

    // ---------------------------------------------------------------------------------------------
    // A. Edit or delete an existing comment.  B. Create a comment or reply.
    // ---------------------------------------------------------------------------------------------

    // Each situation builds what it needs and returns the data to send and the change "allowed" expects.
    // fixture: {doc, annotation, comment (the author's), otherComment (the other user's)}
    const SITUATIONS = {
        // A. Edit or delete
        "changes the text of own comment": ({comment}) => ({
            data: {commentId: comment.id, text: "edited text", tags: "[]"},
            change: {id: comment.id, fields: {text: "edited text"}},
        }),
        "changes the text of the author's comment": ({comment}) => ({
            data: {commentId: comment.id, text: "edited text", tags: "[]"},
        }),
        "deletes own comment": ({comment}) => ({
            data: {commentId: comment.id, deleted: true},
            change: {id: comment.id, fields: {deleted: true}},
        }),
        "deletes the author's comment": ({comment}) => ({
            data: {commentId: comment.id, deleted: true},
        }),
        "changes own comment's text to empty": ({comment}) => ({
            data: {commentId: comment.id, text: "", tags: "[]"},
        }),
        "edits a comment that is already deleted": async ({comment}) => {
            await models.comment.update({deleted: true, deletedAt: new Date()}, {where: {id: comment.id}, ...WITHOUT_HOOKS});
            return {data: {commentId: comment.id, text: "edited text", tags: "[]"}};
        },
        "edits a comment id that does not exist": async () => {
            const max = await models.comment.max("id");
            return {data: {commentId: max + 1000, text: "edited text", tags: "[]"}};
        },

        // B. Create
        "adds a comment to an annotation on a document they can open": ({doc, annotation}) => ({
            data: {documentId: doc.id, annotationId: annotation.id, text: "new comment", studySessionId: null, studyStepId: null},
            change: {created: {userId: users["author"].id, documentId: doc.id, annotationId: annotation.id, text: "new comment", parentCommentId: null, deleted: false}},
        }),
        "replies to the other user's comment": ({doc, annotation, otherComment}) => ({
            data: {documentId: doc.id, annotationId: annotation.id, parentCommentId: otherComment.id, text: "reply text", studySessionId: null, studyStepId: null},
            change: {created: {userId: users["author"].id, documentId: doc.id, annotationId: annotation.id, text: "reply text", parentCommentId: otherComment.id, deleted: false}},
        }),
        "adds a comment that has no text yet (new empty draft)": ({doc, annotation, comment}) => ({
            data: {documentId: doc.id, annotationId: annotation.id, parentCommentId: comment.id, studySessionId: null, studyStepId: null, anonymous: false},
            change: {created: {userId: users["author"].id, documentId: doc.id, annotationId: annotation.id, text: null, parentCommentId: comment.id, draft: true, deleted: false}},
        }),
        "adds a comment in the other user's name": ({doc, annotation}) => ({
            data: {documentId: doc.id, annotationId: annotation.id, text: "new comment", userId: users["other user"].id, studySessionId: null, studyStepId: null},
        }),
    };

    // Intent written by Claude on 31 Dec as a stand-in for the developer. Source of each row on the right.
    test.each([
        // row    who            situation                                                               should      source
        ["A1",  "author",      "changes the text of own comment",                                       "allowed",  "story Add and Reply to Comments"],
        ["A2",  "other user",  "changes the text of the author's comment",                              "refused",  "story Add and Reply to Comments; stand-in: the server refuses"],
        ["A3",  "author",      "deletes own comment",                                                   "allowed",  "story Add and Reply to Comments"],
        ["A4",  "other user",  "deletes the author's comment",                                          "refused",  "story Add and Reply to Comments; stand-in: the server refuses"],
        ["B1",  "author",      "adds a comment to an annotation on a document they can open",           "allowed",  "story Add and Reply to Comments"],
        ["B2",  "author",      "replies to the other user's comment",                                   "allowed",  "story Add and Reply to Comments"],
        ["B3",  "author",      "adds a comment that has no text yet (new empty draft)",                 "allowed",  "stand-in: empty is rejected only when saving (A5)"],
        ["B5",  "author",      "adds a comment in the other user's name",                               "refused",  "stand-in"],
    ])("%s %s %s: %s", async (row, who, situation, should) => {
        const doc = await createDocument();
        const annotation = await createAnnotation(doc.id);
        const comment = await createComment({userId: users["author"].id, documentId: doc.id, annotationId: annotation.id});
        const otherComment = await createComment({userId: users["other user"].id, documentId: doc.id, annotationId: annotation.id});
        const {data, change} = await SITUATIONS[situation]({doc, annotation, comment, otherComment});

        const read = () => readComments(doc.id);
        const before = await read();
        const reply = await clients[who].send("commentUpdate", data);
        const after = await read();

        if (should === "allowed") {
            expect(reply).toMatchObject({success: true});
            if (change.id) {
                // Only the asked fields (and the time stamps) of this one comment change.
                const expected = before.map((r) => r.id === change.id ? {...r, ...change.fields, updatedAt: expect.any(Date), deletedAt: change.fields.deleted ? expect.any(Date) : r.deletedAt} : r);
                expect(after).toEqual(expected);
            } else {
                // Exactly one new comment, the old ones do not change.
                const created = after.filter((r) => !before.some((b) => b.id === r.id));
                expect(created).toHaveLength(1);
                expect(created[0]).toMatchObject(change.created);
                expect(after.filter((r) => r.id !== created[0].id)).toEqual(before);
            }
        } else {
            expect(reply).toMatchObject({success: false});
            expect(reply.key).not.toBe("errors.server.unexpectedError"); // a crash is not a refusal
            expect(after).toEqual(before);
        }
    });

    // Open: these rows fail on dev today
    test.todo("A5 author changes own comment's text to empty: refused");
    test.todo("A9 author edits a comment that is already deleted: refused");
    test.todo("A10 author edits a comment id that does not exist: refused");

    // Open: not decided. Move a line into the table when it is settled.
    test.todo("A6 admin changes the text of the author's comment");
    test.todo("C1 author adds a Bot reply under own comment");
    test.todo("C2 other user adds a Bot reply under the author's comment");
    test.todo("C3 author edits the Bot reply under own comment");
    test.todo("C4 other user edits the Bot reply under the author's comment");

    // ---------------------------------------------------------------------------------------------
    // D. Who else receives the saved comment.
    // ---------------------------------------------------------------------------------------------

    // Each receiver row changes one thing from the base setup (see "receiver" above).
    const RECEIVERS = {
        "other user, has the document open": {who: "other user", opens: true},
        "other user, does not have the document open": {who: "other user", opens: false},
        "author's own second tab": {who: "author", opens: true},
    };

    // What the author does. matches() tells which pushed rows show the saved change.
    const SAVES = {
        "author adds a comment, collaborative study": {
            send: ({doc, annotation, session, step}) => ["author", {documentId: doc.id, annotationId: annotation.id, studySessionId: session.id, studyStepId: step.id, text: "new comment"}],
            matches: (r) => r.text === "new comment",
            allowed: true,
        },
        "author edits a comment": {
            send: ({comment}) => ["author", {commentId: comment.id, text: "edited text", tags: "[]"}],
            matches: (r) => r.text === "edited text",
            allowed: true,
        },
        "author deletes a comment": {
            send: ({comment}) => ["author", {commentId: comment.id, deleted: true}],
            matches: (r) => r.deleted === true,
            allowed: true,
        },
        "the save was refused (third user edits the author's comment)": {
            send: ({comment}) => ["third user", {commentId: comment.id, text: "edited text", tags: "[]"}],
            matches: () => true,
            allowed: false,
        },
    };

    // Intent written by Claude on 31 Dec as a stand-in for the developer. Source of each row on the right.
    test.each([
        // row   receiver                                                            save                                                                    gets it  source
        ["D2", "other user, has the document open",                                 "author edits a comment",                                               "yes",   "stand-in"],
        ["D3", "other user, has the document open",                                 "author deletes a comment",                                             "yes",   "stand-in"],
        ["D4", "other user, does not have the document open",                       "author edits a comment",                                               "no",    "stand-in"],
        ["D8", "other user, has the document open",                                 "the save was refused (third user edits the author's comment)",         "no",    "stand-in"],
        ["D9", "author's own second tab",                                           "author edits a comment",                                               "yes",   "stand-in"],
    ])("%s %s, %s: gets it %s", async (row, receiverName, saveName, getsIt) => {
        const receiver = RECEIVERS[receiverName];
        const save = SAVES[saveName];

        // Base setup: a document of the owner, used in a collaborative study; the author, the other user
        // and the third user each have a session.
        const doc = await createDocument({public: false});
        const {id: studyId} = await createStudy(models, {userId: users["owner"].id, collab: true});
        await models.study_step.update({documentId: doc.id}, {where: {studyId}, ...WITHOUT_HOOKS});
        const step = await models.study_step.findOne({where: {studyId}, raw: true});
        const session = await createSession(models, {studyId, userId: users["author"].id, start: new Date()});
        for (const who of ["other user", "third user"]) {
            await createSession(models, {studyId, userId: users[who].id, start: new Date()});
        }
        const annotation = await createAnnotation(doc.id, {studySessionId: session.id, studyStepId: step.id});
        const comment = await createComment({userId: users["author"].id, documentId: doc.id, annotationId: annotation.id, studySessionId: session.id, studyStepId: step.id});

        // A fresh socket for the receiver, so that nothing from earlier rows is subscribed.
        const tab = await care.connect(users[receiver.who]);
        try {
            if (receiver.opens) {
                await tab.send("documentSubscribe", {documentId: doc.id});
                await tab.send("subscribeAppData", {table: "comment"});
            }
            await sleep(QUIET_MS); // let the data that comes with opening arrive before recording
            const recording = tab.record();

            const before = await readComments(doc.id);
            const [sender, data] = save.send({doc, annotation, comment, session, step});
            const reply = await clients[sender].send("commentUpdate", data);
            const after = await readComments(doc.id);

            // The save itself.
            expect(reply).toMatchObject({success: save.allowed});
            if (save.allowed) {
                expect(after).not.toEqual(before);
            } else {
                expect(reply.key).not.toBe("errors.server.unexpectedError");
                expect(after).toEqual(before);
            }
            const savedId = data.commentId ?? after.find((r) => !before.some((b) => b.id === r.id))?.id;

            if (getsIt === "yes") {
                const deadline = Date.now() + ARRIVE_MS;
                while (Date.now() < deadline && !rowsAbout(recording.events, savedId).some(save.matches)) {
                    await sleep(50);
                }
                recording.stop();
                expect(rowsAbout(recording.events, savedId).some(save.matches)).toBe(true);
            } else {
                await sleep(QUIET_MS);
                recording.stop();
                expect(rowsAbout(recording.events, savedId)).toEqual([]);
            }
        } finally {
            tab.close();
        }
    });

    // Open: these rows fail on dev today
    test.todo("D1 other user, has the document open, author adds a comment, collaborative study: gets it yes");

    // Open: not decided. Move a line into the table when it is settled.
    test.todo("D7 other user, has the document open, author adds a new empty draft");
});
