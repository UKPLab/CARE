"use strict";
/**
 * Map of webserver/sockets/submission.js: situations, actions and questions.
 * Anna and Ben are students. Tom is the teacher who owns the assignment and shared it with both. Ada is an admin.
 * Unless a question says something else, Anna handed in the submission, and it has one document.
 */
const {day} = require("../lib/world.js");

const WHO = {anna: "anna", ben: "ben", tom: "tom", ada: "ada"};
const ASSIGNMENT = {
    open: {end: day(7)},
    closed: {closed: day(-1)},
    ended: {end: day(-1)},
    noReUpload: {allowReUpload: false},
    gone: {closed: day(-2), deleted: true},
    none: null, // the submission belongs to no assignment, for example after an import
    notBegun: {start: day(1)},
};
const SUBMISSION = {saved: {}, deleted: {deleted: true}};
const DOCUMENT = {free: {}, inStudy: {inStudy: true}};
const only = (values, ...names) => Object.fromEntries(names.map((n) => [n, values[n]]));
const VIA_APP = {via: ["sockets/app.js:updateData"]}; // a second way, so the same rules count
const DIRECT = {hooks: false}; // written directly, so no CARE rule can block the setup
const SETTINGS = "Second round";
const NO_SUCH_ROW = 2000000000;

const createAssignment = async (world, fields = {}, {shared = true} = {}) => {
    const {people, models} = world;
    const assignment = await models.assignment.create({
        name: "Behaviour check", userId: people.tom.id, projectId: 1, maxRevisions: 1, allowReUpload: true, ...fields,
    }, DIRECT);
    if (shared) {
        for (const who of ["anna", "ben"]) {
            await models.assignment_share.create({assignmentId: assignment.id, userId: people[who].id}, DIRECT);
        }
    }
    return assignment.id;
};

const createSubmission = async (world, who, fields = {}) => (await world.models.submission.create({
    userId: world.people[who].id, createdByUserId: world.people[who].id, projectId: 1, name: "Essay", ...fields,
}, DIRECT)).id;

/** Tom's assignment with Anna's submission and its document. The document can be part of a study of Tom. */
async function setup(world, {assignment = {}, submission = {}, document = {}} = {}) {
    const assignmentId = assignment ? await createAssignment(world, assignment) : null;
    const submissionId = await createSubmission(world, "anna", {assignmentId, ...submission});
    const documentId = await world.createDocument("anna", {submissionId, studyUsageCount: document.inStudy ? 1 : 0});
    const study = document.inStudy ? await world.createStudy({}, {documentId}) : null;
    return {assignmentId, submissionId, documentId, projectId: 1, ...(study ? {study} : {})};
}

const general = (world, who, data) => world.send(who, "appDataUpdate", {table: "submission", data});
const assignGroup = (world, who, ids, fields = {}) => world.send(who, "submissionAssignGroup",
    {submissionIds: ids, group: 2, additionalSettings: SETTINGS, isCopied: false, ...fields});

const assign = {
    normal: {who: "ada", submission: "saved", assignment: "open"},
    factors: {who: WHO, submission: SUBMISSION, assignment: only(ASSIGNMENT, "open", "closed", "ended")},
    arrange: setup,
};
const remove = {
    normal: {who: "anna", assignment: "open", submission: "saved", document: "free"},
    factors: {
        who: WHO,
        assignment: only(ASSIGNMENT, "open", "closed", "ended", "noReUpload", "gone", "none", "notBegun"),
        submission: SUBMISSION, document: DOCUMENT,
    },
    arrange: setup,
};
const read = {
    reads: true,
    normal: {who: "anna", submission: "saved"},
    factors: {who: WHO, submission: SUBMISSION},
    arrange: setup,
};

/** One entry for each thing that a copy can contain: does the copy have it? */
const newRow = (table, fits = () => true) => ({rows}) => rows.some((r) => r.table === table && !r.old && fits(r.new));
const CONTENT = {
    highlightComment: newRow("comment", (c) => c.text === "On a highlight"),
    generalComment: newRow("comment", (c) => c.text === "General"),
    reviewData: newRow("document_data"),
    textChange: newRow("document_edit"),
};
const originalRow = ({rows, ctx}) => rows.find((r) => r.table === "submission" && r.id === ctx.submissionId);
const SAVED = {
    group: {fields: {additionalSettings: ""}, happened: (run) => originalRow(run)?.new.group === 2},
    oldSettings: {fields: {additionalSettings: ""}, happened: (run) => (originalRow(run)?.new ?? {additionalSettings: "Old settings"}).additionalSettings === "Old settings"},
    copyGroup: {fields: {isCopied: true}, happened: newRow("submission", (s) => s.group === 2)},
    copySettings: {fields: {isCopied: true}, happened: newRow("submission", (s) => s.additionalSettings === SETTINGS)},
    originalGroup: {fields: {isCopied: true}, happened: (run) => originalRow(run)?.new.group === 2},
};
const byContext = (run) => run.ctx.check(run);

module.exports = {
    name: "submission",
    file: "webserver/sockets/submission.js",
    tables: ["submission"],

    /** Other places that write to this table, and events, that are not tested here. */
    skip: {
        "sockets/assignment.js:duplicate": "copies a submission for the next step of a study, belongs to the map of assignment.js",
        "sockets/document.js:downloadMoodleSubmissions": "creates new submissions from files in Moodle, belongs to the map of document.js",
        "sockets/document.js:uploadSingleSubmission": "creates a new submission from uploaded files, belongs to the map of document.js",
        "sockets/document.js:replaceAssignmentSubmission": "deletes a submission and creates a new one from uploaded files, with its own checks of the person, the assignment, and the studies, belongs to the map of document.js",
    },

    /** What no situation tries, with the reason. The script checks this list. */
    notTried: {
        'assignGroupToSubmissions: throw new TranslatableError( "errors.submission.copyWithIdFailed", {submissionId': "only when the database fails during a copy, a submission that does not exist is tried with several",
        "assignGroupToSubmissions: (TranslatableError.is(error)) never no": "only when the database fails during a copy, a submission that does not exist is tried with several",
        "updateData: if (field.required) {": "only for tables with a list of form fields, submissions have none",
        'updateData: if ("table" in f.options) {': "only for tables with a list of form fields, submissions have none",
        "updateData: (this.models[data.table].foreignOwner) never yes": "only for the tables that share something with another person",
        "assign/assignment=noReUpload,gone,none,notBegun": "groups and settings do not depend on the other values of an assignment, closed and ended are tried",
        "assignGeneral/assignment=noReUpload,gone,none,notBegun": "groups and settings do not depend on the other values of an assignment, closed and ended are tried",
        "copy/assignment=noReUpload,gone,none,notBegun": "a copy keeps the number of the assignment and does not read its other values, closed and ended are tried",
        "restore/assignment=noReUpload,none,notBegun": "without an assignment no date can forbid it, and re-upload and the start date are tried with remove",
        "add/assignment=noReUpload": "re-upload is about a submission that exists already, tried with remove",
        "change/assignment=noReUpload,gone,none,notBegun": "moving a submission away from an assignment is tried for a closed and an ended one, the other values are tried with remove",
    },

    stateOf: (submission) => (submission.deleted ? "deleted" : "saved"),

    actions: {
        remove: {
            ...remove,
            title: "Delete a submission",
            act: (world, c, {who}) => world.send(who, "submissionDelete", {id: c.submissionId, force: true}),
        },
        removeSoft: {
            ...remove,
            sameRuleAs: "remove",
            title: "Delete a submission, but keep the row in the database",
            act: (world, c, {who}) => world.send(who, "submissionDelete", {id: c.submissionId}),
        },
        removeGeneral: {
            ...remove, ...VIA_APP,
            sameRuleAs: "remove",
            title: "Delete a submission, general way (sockets/app.js)",
            act: (world, c, {who}) => general(world, who, {id: c.submissionId, deleted: true}),
        },
        removeVersion: {
            title: "Delete one of two versions",
            normal: {}, // both versions are a question
            factors: {version: {first: "first", second: "second"}},
            async arrange(world, {version}) {
                const c = await setup(world);
                const secondVersionId = await createSubmission(world, "anna", {assignmentId: c.assignmentId, previousSubmissionId: c.submissionId});
                return {...c, secondVersionId, watch: version === "first" ? c.submissionId : secondVersionId};
            },
            act: (world, c) => world.send("anna", "submissionDelete", {id: c.watch, force: true}),
        },
        goesToo: {
            title: "Delete something else together with Anna's submission",
            normal: {},
            factors: {other: {newVersion: "previousSubmissionId", copy: "parentSubmissionId"}},
            async arrange(world, {other}) {
                const c = await setup(world);
                return {...c, otherSubmissionId: await createSubmission(world, "anna", {assignmentId: c.assignmentId, [other]: c.submissionId})};
            },
            act: (world, c) => world.send("anna", "submissionDelete", {id: c.submissionId, force: true}),
            happened: ({rows, ctx}) => rows.some((r) => r.table === "submission" && r.id === ctx.otherSubmissionId && (!r.new || r.new.deleted)),
        },
        restore: {
            ...VIA_APP,
            title: "Bring back a deleted submission (sockets/app.js)",
            alwaysAsk: true,
            normal: {assignment: "open"},
            factors: {assignment: only(ASSIGNMENT, "open", "closed", "ended", "gone")},
            arrange: (world, {assignment}) => setup(world, {assignment, submission: SUBMISSION.deleted}),
            act: (world, c) => general(world, "anna", {id: c.submissionId, deleted: false}),
        },
        assign: {
            ...assign,
            title: "Put a submission into a group and write its additional settings",
            act: (world, c, {who}) => assignGroup(world, who, [c.submissionId]),
        },
        assignGeneral: {
            ...assign, ...VIA_APP,
            sameRuleAs: "assign",
            title: "Put a submission into a group and write its additional settings, general way (sockets/app.js)",
            act: (world, c, {who}) => general(world, who, {id: c.submissionId, group: 2, additionalSettings: SETTINGS}),
        },
        copy: {
            ...assign,
            title: "Copy a submission",
            act: (world, c, {who}) => assignGroup(world, who, [c.submissionId], {isCopied: true}),
            happened: newRow("submission"),
        },
        saved: {
            title: "What is saved after Ada puts a submission into group 2",
            normal: {},
            factors: {part: SAVED},
            async arrange(world, {part}) {
                return {...await setup(world, {submission: {additionalSettings: "Old settings"}}), check: part.happened};
            },
            act: (world, c, {part}) => assignGroup(world, "ada", [c.submissionId], part.fields),
            happened: byContext,
        },
        copyContent: {
            title: "What a copy of a submission contains",
            normal: {},
            factors: {content: CONTENT},
            async arrange(world, {content}) {
                const {models, people} = world;
                const c = await setup(world);
                const tom = {userId: people.tom.id, documentId: c.documentId};
                const annotation = await models.annotation.create({...tom, text: "Highlighted text", tagId: 1, draft: false, anonymous: false}, DIRECT);
                const commentId = await world.createComment("tom", c.documentId, {annotationId: annotation.id, text: "On a highlight"});
                await models.comment_vote.create({commentId, userId: people.tom.id, vote: 1}, DIRECT);
                await world.createComment("tom", c.documentId, {text: "General"});
                await models.document_data.create({...tom, key: "assessment", value: {points: 5}}, DIRECT);
                await models.document_metadata.create({...tom, metaKey: "title", metaValue: "Essay"}, DIRECT);
                const textDocumentId = await world.createDocument("anna", {submissionId: c.submissionId, type: 1});
                await models.document_edit.create({userId: people.anna.id, documentId: textDocumentId, draft: false, offset: 0, operationType: 0, span: 4, text: "Text", order: 1}, DIRECT);
                return {...c, annotationId: annotation.id, commentId, textDocumentId, check: content};
            },
            act: (world, c) => assignGroup(world, "ada", [c.submissionId], {isCopied: true}),
            happened: byContext,
        },
        several: {
            title: "Work on two submissions, one of them does not exist any more",
            normal: {},
            factors: {task: {assign: false, copy: true}},
            async arrange(world, {task}) {
                return {...await setup(world), check: task ? newRow("submission") : (run) => Boolean(originalRow(run))};
            },
            act: (world, c, {task}) => assignGroup(world, "ada", [c.submissionId, NO_SUCH_ROW], {isCopied: task}),
            happened: byContext,
        },
        add: {
            ...VIA_APP,
            title: "Add a submission without a file (sockets/app.js)",
            alwaysAsk: true,
            normal: {assignment: "open", author: "herself", access: "shared", versions: "free"},
            factors: {
                assignment: only(ASSIGNMENT, "open", "closed", "ended", "notBegun", "gone", "none"),
                author: {herself: null, ben: "ben"},
                access: {shared: true, notShared: false},
                versions: {free: false, limitReached: true},
            },
            async arrange(world, {assignment, access, versions}) {
                const assignmentId = assignment
                    ? await createAssignment(world, {...assignment, ...(versions ? {maxRevisions: 0} : {})}, {shared: access}) : null;
                return {assignmentId, ...(versions ? {submissionId: await createSubmission(world, "anna", {assignmentId})} : {})};
            },
            act: (world, c, {author}) => general(world, "anna",
                {assignmentId: c.assignmentId, projectId: 1, name: "New essay", ...(author ? {userId: world.people[author].id} : {})}),
        },
        change: {
            ...VIA_APP,
            title: "Change where a submission belongs (sockets/app.js)",
            normal: {assignment: "open"}, // every value is a question
            factors: {
                value: {
                    owner: (world) => ({userId: world.people.ben.id}),
                    otherAssignment: (world, c) => ({assignmentId: c.otherAssignmentId}),
                },
                assignment: only(ASSIGNMENT, "open", "closed", "ended"),
            },
            async arrange(world, {assignment}) {
                return {...await setup(world, {assignment}), otherAssignmentId: await createAssignment(world)};
            },
            act: (world, c, {value}) => general(world, "anna", {id: c.submissionId, ...value(world, c)}),
        },
        read: {
            ...read,
            title: "Load a submission",
            async act(world, c, {who}) {
                const find = (rows) => rows.some((r) => r.id === c.submissionId);
                const rows = await world.sendAndListen(who, "appData",
                    {table: "submission", filter: [{key: "id", value: c.submissionId}]}, "submissionRefresh", {accept: find});
                return {received: Boolean(rows)};
            },
        },
        readPage: {
            ...read,
            sameRuleAs: "read", // the same question, but this way has its own code
            title: "Load a submission as part of a table page",
            async act(world, c, {who}) {
                const message = {table: "submission", filter: [{key: "id", value: c.submissionId}]};
                const answer = await world.send(who, "queryTable", message);
                return {received: Boolean(answer.data?.items?.some((r) => r.id === c.submissionId))};
            },
        },
        publish: {
            title: "Send grades to Moodle",
            normal: {who: "ada"},
            factors: {who: WHO},
            arrange: async () => ({}),
            act: (world, c, {who}) => world.send(who, "submissionPublishGrades", {options: {}, grades: []}),
            happened: ({moodle}) => moodle.length > 0, // Moodle does not run, the script only records the message
        },
    },

    batches: [
        {
            title: "Who may delete or see Anna's submission",
            questions: [
                {
                    id: "ben-anna", risky: true,
                    text: "Anna handed in a submission for Tom's assignment. Ben is another student with the same assignment. Can Ben do this with Anna's submission?",
                    covers: {"read/who=ben": "see that it exists, with its name and time", "remove/who=ben": "delete it"},
                },
                {
                    id: "tom-anna", risky: true,
                    text: "Tom is a teacher. The assignment belongs to him. Can Tom do this with the submission that Anna handed in?",
                    covers: {"read/who=tom": "see that it exists, with its name and time", "remove/who=tom": "delete it"},
                },
                {
                    id: "ada-anna", risky: true,
                    text: "Ada is an admin. The assignment belongs to Tom. Can Ada do this with the submission that Anna handed in?",
                    covers: {"read/who=ada": "see that it exists, with its name and time", "remove/who=ada": "delete it"},
                },
                {
                    id: "grades", risky: true,
                    text: "CARE can send the grades of an assignment to Moodle. Who can do this?",
                    covers: {"publish/who=anna": "Anna, a student", "publish/who=ben": "Ben, another student", "publish/who=tom": "Tom, the teacher who owns the assignment"},
                },
            ],
        },
        {
            title: "Who may work with groups and copies",
            questions: [
                {
                    id: "anna-groups", risky: true,
                    text: "A submission can have a group number and a text with additional settings. Can Anna, a student, do this with her own submission?",
                    covers: {"assign/who=anna": "change its group and additional settings", "copy/who=anna": "make a copy of it"},
                },
                {
                    id: "ben-groups", risky: true,
                    text: "Ben is another student. Can Ben do this with Anna's submission?",
                    covers: {"assign/who=ben": "change its group and additional settings", "copy/who=ben": "make a copy of it"},
                },
                {
                    id: "tom-groups", risky: true,
                    text: "Tom is a teacher. Anna handed in the submission for his assignment. Can Tom do this with Anna's submission?",
                    covers: {"assign/who=tom": "change its group and additional settings", "copy/who=tom": "make a copy of it"},
                },
            ],
        },
        {
            title: "Submissions for another person or another assignment",
            questions: [
                {
                    id: "add-for-ben", risky: true,
                    text: "Can Anna add a new submission that belongs to Ben?",
                    covers: ["add/author=ben"],
                },
                {
                    id: "add-not-shared", risky: true,
                    text: "Tom has an assignment that he did not share with Anna. Can Anna add a submission to this assignment?",
                    covers: ["add/access=notShared"],
                },
                {
                    id: "give-to-ben", risky: true,
                    text: "Anna already handed in her submission. Can Anna change its owner from herself to Ben?",
                    covers: ["change/value=owner"],
                },
                {
                    id: "move-to-other", risky: true,
                    text: "Tom shared two assignments with Anna, and both are open. Anna handed in a submission for the first one. Can Anna move this submission to the second assignment?",
                    covers: ["change/value=otherAssignment"],
                },
            ],
        },
        {
            title: "Delete",
            questions: [
                {
                    id: "delete-in-study",
                    text: "Tom uses the document of Anna's submission in a study. The assignment is still open. Can Anna delete her submission?",
                    covers: ["remove/document=inStudy"],
                },
                {
                    id: "delete-time",
                    text: "Anna handed in a submission. Can she still delete it in this case?",
                    covers: {
                        "remove/assignment=closed": "Tom closed the assignment yesterday",
                        "remove/assignment=ended": "the end date of the assignment was yesterday, but Tom did not close it",
                        "remove/assignment=gone": "Tom closed the assignment, and later he deleted the assignment",
                        "remove/assignment=notBegun": "Tom moved the start date of the assignment, so it begins tomorrow",
                    },
                },
                {
                    id: "delete-no-reupload",
                    text: "The assignment is open, but Tom switched off \"allow re-upload\" for it. Can Anna delete her submission?",
                    covers: ["remove/assignment=noReUpload"],
                },
                {
                    id: "delete-no-assignment",
                    text: "Anna has a submission that belongs to no assignment. Can Anna delete it?",
                    covers: ["remove/assignment=none"],
                },
                {
                    id: "delete-version",
                    text: "The assignment is open. Anna handed in a first version and later a second version. Can Anna do this?",
                    covers: {"removeVersion/version=first": "delete only the first version", "removeVersion/version=second": "delete only the second version"},
                },
            ],
        },
        {
            title: "Deleted submissions",
            questions: [
                {
                    id: "goes-too",
                    text: "Anna deletes her submission. Is this deleted too?",
                    covers: {"goesToo/other=newVersion": "the newer version that Anna handed in later", "goesToo/other=copy": "a copy that Ada made of this submission"},
                },
                {
                    id: "deleted-anna",
                    text: "Anna deleted her submission yesterday. Can Anna do this today?",
                    covers: {"read/submission=deleted": "still load it", "remove/submission=deleted": "delete it a second time"},
                },
                {
                    id: "restore",
                    text: "Anna deleted her submission. Can she bring it back herself in this case?",
                    covers: {
                        "restore/always": "the assignment is still open",
                        "restore/assignment=closed": "Tom closed the assignment yesterday",
                        "restore/assignment=ended": "the end date of the assignment was yesterday, but Tom did not close it",
                        "restore/assignment=gone": "Tom closed the assignment, and later he deleted the assignment",
                    },
                },
                {
                    id: "deleted-ada",
                    text: "Anna deleted her submission. Can Ada, an admin, still do this with it?",
                    covers: {"assign/submission=deleted": "change its group and additional settings", "copy/submission=deleted": "make a copy of it"},
                },
            ],
        },
        {
            title: "Add and move",
            questions: [
                {
                    id: "add-empty",
                    text: "The assignment is open. Can Anna add a submission that contains no file?",
                    covers: ["add/always"],
                },
                {
                    id: "add-time",
                    text: "Can Anna add a new submission to an assignment in this case?",
                    covers: {
                        "add/assignment=notBegun": "the assignment begins tomorrow",
                        "add/assignment=closed": "Tom closed the assignment yesterday",
                        "add/assignment=ended": "the end date of the assignment was yesterday, but Tom did not close it",
                        "add/assignment=gone": "Tom closed the assignment, and later he deleted the assignment",
                    },
                },
                {
                    id: "add-no-assignment",
                    text: "Can Anna add a new submission that belongs to no assignment?",
                    covers: ["add/assignment=none"],
                },
                {
                    id: "add-limit",
                    text: "The assignment allows one submission for each student and no revision. Anna already handed in one. Can Anna add another one?",
                    covers: ["add/versions=limitReached"],
                },
                {
                    id: "move-time",
                    text: "Anna handed in a submission for an assignment. Tom has a second assignment, which is open. Can Anna still move her submission to the second one in this case?",
                    covers: {
                        "change/assignment=closed": "Tom closed the first assignment yesterday",
                        "change/assignment=ended": "the end date of the first assignment was yesterday, but Tom did not close it",
                    },
                },
            ],
        },
        {
            title: "Groups and copies",
            questions: [
                {
                    id: "group-closed",
                    text: "Tom closed the assignment yesterday. Can Ada, an admin, still do this with Anna's submission?",
                    covers: {"assign/assignment=closed": "change its group and additional settings", "copy/assignment=closed": "make a copy of it"},
                },
                {
                    id: "group-ended",
                    text: "The end date of the assignment was yesterday, but Tom did not close it. Can Ada, an admin, still do this with Anna's submission?",
                    covers: {"assign/assignment=ended": "change its group and additional settings", "copy/assignment=ended": "make a copy of it"},
                },
                {
                    id: "group-saved",
                    text: "Anna's submission has no group, and its additional settings contain a text. Ada gives it the group number 2 and leaves the field for the additional settings empty. Is this true afterwards?",
                    covers: {"saved/part=group": "the submission has the group number 2", "saved/part=oldSettings": "the old text of the additional settings is still there"},
                },
                {
                    id: "copy-saved",
                    text: "Ada copies Anna's submission. For the copy, she enters the group number 2 and a text for the additional settings. Is this true afterwards?",
                    covers: {
                        "saved/part=copyGroup": "the copy has the group number 2",
                        "saved/part=copySettings": "the copy has the new text of the additional settings",
                        "saved/part=originalGroup": "Anna's original also has the group number 2",
                    },
                },
                {
                    id: "several",
                    text: "Ada selects two submissions: one of Anna and one of Ben. At the same moment, Ben's submission is deleted for good. Does this still happen with Anna's submission?",
                    covers: {"several/task=assign": "it gets the group and the additional settings that Ada entered", "several/task=copy": "a copy of it is made"},
                },
            ],
        },
        {
            title: "What a copy contains",
            questions: [
                {
                    id: "copy-content",
                    text: "Tom worked on the documents of Anna's submission. Then Ada copies the submission. Does the copy also contain this?",
                    covers: {
                        "copyContent/content=highlightComment": "Tom's comment on a highlighted sentence",
                        "copyContent/content=generalComment": "Tom's general comment, without a highlight",
                        "copyContent/content=reviewData": "the points that Tom saved for the document",
                        "copyContent/content=textChange": "a change that Anna typed into a text document",
                    },
                },
            ],
        },
    ],
};
