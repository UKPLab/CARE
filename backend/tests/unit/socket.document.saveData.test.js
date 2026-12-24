/**
 * Security & functional tests for DocumentSocket#saveData (documentDataSave).
 */

jest.mock("editor-delta-conversion", () => ({
    dbToDelta: jest.fn(),
    deltaToDb: jest.fn(),
    deltaToPlainText: jest.fn(),
}));
jest.mock("sequelize", () => ({
    Op: {
        in: Symbol("in"),
        or: Symbol("or"),
        and: Symbol("and"),
        like: Symbol("like"),
        ne: Symbol("ne"),
    },
}));
jest.mock("../../db/models/document.js", () => ({
    docTypes: {
        DOC_TYPE_PDF: 0,
        DOC_TYPE_HTML: 1,
        DOC_TYPE_MODAL: 2,
        DOC_TYPE_ZIP: 4,
    },
}));
jest.mock("../../webserver/Socket.js", () => class Socket {});

const DocumentSocket = require("../../webserver/sockets/document.js");

function matchByKey(row, key, value) {
    if (Array.isArray(value)) {
        return value.includes(row[key]);
    }
    return row[key] === value;
}

function matchWhere(row, where = {}) {
    return Object.entries(where).every(([key, value]) => matchByKey(row, key, value));
}

function conflictKeyOf(entry) {
    return [
        entry.documentId ?? 0,
        entry.studySessionId ?? 0,
        entry.studyStepId ?? 0,
        entry.key ?? "",
    ].join("|");
}

function createHarness({
    documents = [],
    studies = [],
    studySteps = [],
    studySessions = [],
    documentData = [],
} = {}) {
    let nextId = documentData.reduce((max, row) => Math.max(max, row.id || 0), 0) + 1;
    const state = {
        documents: documents.map((d) => ({deleted: false, public: false, ...d})),
        studies: studies.map((s) => ({deleted: false, ...s})),
        studySteps: studySteps.map((s) => ({deleted: false, ...s})),
        studySessions: studySessions.map((s) => ({deleted: false, parentStudySessionId: null, ...s})),
        documentData: documentData.map((r) => ({deleted: false, ...r})),
    };

    const models = {
        document: {
            docTypes: {
                DOC_TYPE_PDF: 0,
                DOC_TYPE_HTML: 1,
                DOC_TYPE_MODAL: 2,
                DOC_TYPE_ZIP: 4,
            },
            getById: jest.fn(async (id) =>
                state.documents.find((d) => d.id === Number(id) && !d.deleted) || null
            ),
        },
        study: {
            getAllByKey: jest.fn(async (key, value) =>
                state.studies.filter((s) => !s.deleted && matchByKey(s, key, value))
            ),
        },
        study_step: {
            getAllByKey: jest.fn(async (key, value) =>
                state.studySteps.filter((s) => !s.deleted && matchByKey(s, key, value))
            ),
            getById: jest.fn(async (id) =>
                state.studySteps.find((s) => s.id === Number(id) && !s.deleted) || null
            ),
            findByStudyAndDocument: jest.fn(async (studyId, documentId) =>
                state.studySteps.find((s) => !s.deleted && s.studyId === studyId && s.documentId === documentId) || null
            ),
        },
        study_session: {
            getAllByKey: jest.fn(async (key, value) =>
                state.studySessions.filter((s) => !s.deleted && matchByKey(s, key, value))
            ),
            getById: jest.fn(async (id) =>
                state.studySessions.find((s) => s.id === Number(id) && !s.deleted) || null
            ),
        },
        document_data: {
            findByConflictTuple: jest.fn(async (tuple) =>
                state.documentData.find((r) => matchWhere(r, tuple)) || null
            ),
            upsertData: jest.fn(async (payload) => {
                const key = conflictKeyOf(payload);
                const existing = state.documentData.find((r) => conflictKeyOf(r) === key);
                if (existing) {
                    existing.userId = payload.userId;
                    existing.value = payload.value;
                    return [existing, false];
                }
                const created = {
                    id: nextId++,
                    deleted: false,
                    ...payload,
                };
                state.documentData.push(created);
                return [created, true];
            }),
        },
    };

    function createSocket({userId, isAdmin = false, fullAccess = false}) {
        const socket = Object.create(DocumentSocket.prototype);
        socket.userId = userId;
        socket.isAdmin = jest.fn().mockResolvedValue(isAdmin);
        socket.hasAccess = jest.fn().mockImplementation(async (right) =>
            right === "frontend.dashboard.studies.fullAccess" ? fullAccess : false
        );
        socket.models = models;
        return socket;
    }

    return {state, models, createSocket};
}

describe("DocumentSocket#saveData (documentDataSave) authorization & validation", () => {
    const ADMIN_ID = 1;
    const STUDENT_ID = 20;
    const TA_ID = 30;
    const TA2_ID = 31;

    afterEach(() => {
        jest.restoreAllMocks();
    });

    test("PoC: rejects student without document access trying to overwrite admin's document-level aiHook_6", async () => {
        const {state, createSocket} = createHarness({
            documents: [{id: 10, userId: ADMIN_ID, type: 0, public: false}],
            documentData: [
                {
                    id: 100,
                    userId: ADMIN_ID,
                    documentId: 10,
                    studySessionId: null,
                    studyStepId: null,
                    key: "aiHook_6",
                    value: {score: 95},
                },
            ],
        });
        const studentSocket = createSocket({userId: STUDENT_ID});

        await expect(
            studentSocket.saveData(
                {documentId: 10, studySessionId: null, studyStepId: null, key: "aiHook_6", value: "{}"},
                {transaction: {id: "txn-1"}}
            )
        ).rejects.toMatchObject({
            code: "ACCESS_DENIED",
            key: "errors.documents.noAccess",
        });

        expect(state.documentData[0].userId).toBe(ADMIN_ID);
        expect(state.documentData[0].value).toEqual({score: 95});
    });

    test("rejects student who owns their submission document trying to overwrite admin's document-level aiHook_6", async () => {
        const {state, createSocket} = createHarness({
            documents: [{id: 10, userId: STUDENT_ID, type: 0, public: false}],
            documentData: [
                {
                    id: 100,
                    userId: ADMIN_ID,
                    documentId: 10,
                    studySessionId: null,
                    studyStepId: null,
                    key: "aiHook_6",
                    value: {score: 40},
                },
            ],
        });
        const studentSocket = createSocket({userId: STUDENT_ID});

        await expect(
            studentSocket.saveData(
                {documentId: 10, studySessionId: null, studyStepId: null, key: "aiHook_6", value: {score: 100}},
                {}
            )
        ).rejects.toMatchObject({
            code: "ACCESS_DENIED",
            key: "errors.documents.noAccess",
        });

        expect(state.documentData[0].userId).toBe(ADMIN_ID);
        expect(state.documentData[0].value).toEqual({score: 40});
    });

    test("rejects student who owns their submission document trying to pre-create document-level aiHook_6", async () => {
        const {state, createSocket} = createHarness({
            documents: [{id: 10, userId: STUDENT_ID, type: 0, public: false}],
        });
        const studentSocket = createSocket({userId: STUDENT_ID});

        await expect(
            studentSocket.saveData(
                {documentId: 10, studySessionId: null, studyStepId: null, key: "aiHook_6", value: {score: 100}},
                {}
            )
        ).rejects.toMatchObject({
            code: "ACCESS_DENIED",
            key: "errors.documents.noAccess",
        });

        expect(state.documentData).toHaveLength(0);
    });

    test("rejects non-admin document-level save on a public document", async () => {
        const {state, createSocket} = createHarness({
            documents: [{id: 10, userId: ADMIN_ID, type: 0, public: true}],
        });
        const studentSocket = createSocket({userId: STUDENT_ID});

        await expect(
            studentSocket.saveData(
                {documentId: 10, studySessionId: null, studyStepId: null, key: "aiHook_6", value: {}},
                {}
            )
        ).rejects.toMatchObject({
            code: "ACCESS_DENIED",
            key: "errors.documents.noAccess",
        });

        expect(state.documentData).toHaveLength(0);
    });

    test("rejects student owning assignment document and study.userId trying to overwrite TA's session assessment_result", async () => {
        const {state, createSocket} = createHarness({
            documents: [{id: 10, userId: STUDENT_ID, type: 0}],
            studies: [{id: 5, userId: STUDENT_ID}],
            studySteps: [{id: 50, studyId: 5, documentId: 10}],
            studySessions: [{id: 500, studyId: 5, userId: TA_ID}],
            documentData: [
                {
                    id: 101,
                    userId: TA_ID,
                    documentId: 10,
                    studySessionId: 500,
                    studyStepId: 50,
                    key: "assessment_result",
                    value: {grade: "C"},
                },
            ],
        });
        const studentSocket = createSocket({userId: STUDENT_ID});

        await expect(
            studentSocket.saveData(
                {
                    documentId: 10,
                    studySessionId: 500,
                    studyStepId: 50,
                    key: "assessment_result",
                    value: {grade: "A"},
                },
                {}
            )
        ).rejects.toMatchObject({
            code: "ACCESS_DENIED",
            key: "errors.ai.sessionAccessDenied",
        });

        expect(state.documentData[0].userId).toBe(TA_ID);
        expect(state.documentData[0].value).toEqual({grade: "C"});
    });

    test("rejects another TA even with frontend.dashboard.studies.fullAccess trying to write to TA1's session", async () => {
        const {state, createSocket} = createHarness({
            documents: [{id: 10, userId: STUDENT_ID, type: 0}],
            studies: [{id: 5, userId: STUDENT_ID}],
            studySteps: [{id: 50, studyId: 5, documentId: 10}],
            studySessions: [{id: 500, studyId: 5, userId: TA_ID}],
            documentData: [
                {
                    id: 101,
                    userId: TA_ID,
                    documentId: 10,
                    studySessionId: 500,
                    studyStepId: 50,
                    key: "assessment_result",
                    value: {grade: "B"},
                },
            ],
        });
        const otherTaSocket = createSocket({userId: TA2_ID, isAdmin: false, fullAccess: true});

        await expect(
            otherTaSocket.saveData(
                {
                    documentId: 10,
                    studySessionId: 500,
                    studyStepId: 50,
                    key: "assessment_result",
                    value: {grade: "F"},
                },
                {}
            )
        ).rejects.toMatchObject({
            code: "ACCESS_DENIED",
            key: "errors.ai.sessionAccessDenied",
        });

        expect(state.documentData[0].userId).toBe(TA_ID);
        expect(state.documentData[0].value).toEqual({grade: "B"});
    });

    test("rejects session owner passing a studyStepId from a different study", async () => {
        const {models, createSocket} = createHarness({
            documents: [{id: 10, userId: STUDENT_ID, type: 0}],
            studies: [
                {id: 5, userId: STUDENT_ID},
                {id: 6, userId: STUDENT_ID},
            ],
            studySteps: [
                {id: 50, studyId: 5, documentId: 10},
                {id: 60, studyId: 6, documentId: 10},
            ],
            studySessions: [{id: 500, studyId: 5, userId: TA_ID}],
        });
        const taSocket = createSocket({userId: TA_ID});

        await expect(
            taSocket.saveData(
                {
                    documentId: 10,
                    studySessionId: 500,
                    studyStepId: 60,
                    key: "assessment_result",
                    value: {},
                },
                {}
            )
        ).rejects.toMatchObject({
            key: "errors.templates.resolveContextSessionStepMismatch",
        });

        expect(models.document_data.upsertData).not.toHaveBeenCalled();
    });

    test("rejects session owner when documentId does not match studyStep.documentId (different doc or null step doc)", async () => {
        const {models, createSocket} = createHarness({
            documents: [
                {id: 10, userId: STUDENT_ID, type: 0, public: true},
                {id: 11, userId: STUDENT_ID, type: 0, public: true},
            ],
            studies: [{id: 5, userId: STUDENT_ID}],
            studySteps: [
                {id: 50, studyId: 5, documentId: 10},
                {id: 51, studyId: 5, documentId: null},
            ],
            studySessions: [{id: 500, studyId: 5, userId: TA_ID}],
        });
        const taSocket = createSocket({userId: TA_ID});

        await expect(
            taSocket.saveData(
                {
                    documentId: 11,
                    studySessionId: 500,
                    studyStepId: 50,
                    key: "assessment_result",
                    value: {},
                },
                {}
            )
        ).rejects.toMatchObject({
            key: "errors.templates.resolveContextStepDocumentMismatch",
        });

        await expect(
            taSocket.saveData(
                {
                    documentId: 10,
                    studySessionId: 500,
                    studyStepId: 51,
                    key: "assessment_result",
                    value: {},
                },
                {}
            )
        ).rejects.toMatchObject({
            key: "errors.templates.resolveContextStepDocumentMismatch",
        });

        expect(models.document_data.upsertData).not.toHaveBeenCalled();
    });

    test("rejects session owner passing studyStepId: null with a readable document unrelated to the session's study", async () => {
        const {models, createSocket} = createHarness({
            documents: [
                {id: 10, userId: STUDENT_ID, type: 0},
                {id: 99, userId: ADMIN_ID, type: 0, public: true},
            ],
            studies: [{id: 5, userId: STUDENT_ID}],
            studySteps: [{id: 50, studyId: 5, documentId: 10}],
            studySessions: [{id: 500, studyId: 5, userId: TA_ID}],
        });
        const taSocket = createSocket({userId: TA_ID});

        await expect(
            taSocket.saveData(
                {
                    documentId: 99,
                    studySessionId: 500,
                    studyStepId: null,
                    key: "assessment_result",
                    value: {},
                },
                {}
            )
        ).rejects.toMatchObject({
            code: "ACCESS_DENIED",
            key: "errors.documents.noAccess",
        });

        expect(models.document_data.upsertData).not.toHaveBeenCalled();
    });

    test("rejects session owner overwriting another user's existing active or soft-deleted row in a non-duplicated session", async () => {
        const {state, createSocket} = createHarness({
            documents: [{id: 10, userId: STUDENT_ID, type: 0}],
            studies: [{id: 5, userId: STUDENT_ID}],
            studySteps: [{id: 50, studyId: 5, documentId: 10}],
            studySessions: [{id: 500, studyId: 5, userId: TA_ID, parentStudySessionId: null}],
            documentData: [
                {
                    id: 101,
                    userId: ADMIN_ID,
                    documentId: 10,
                    studySessionId: 500,
                    studyStepId: 50,
                    key: "active_key",
                    value: {a: 1},
                    deleted: false,
                },
                {
                    id: 102,
                    userId: ADMIN_ID,
                    documentId: 10,
                    studySessionId: 500,
                    studyStepId: 50,
                    key: "deleted_key",
                    value: {a: 2},
                    deleted: true,
                },
            ],
        });
        const taSocket = createSocket({userId: TA_ID});

        await expect(
            taSocket.saveData(
                {
                    documentId: 10,
                    studySessionId: 500,
                    studyStepId: 50,
                    key: "active_key",
                    value: {a: 999},
                },
                {}
            )
        ).rejects.toMatchObject({
            code: "ACCESS_DENIED",
            key: "errors.permission.cannotUpdateOtherUserTable",
        });

        await expect(
            taSocket.saveData(
                {
                    documentId: 10,
                    studySessionId: 500,
                    studyStepId: 50,
                    key: "deleted_key",
                    value: {a: 999},
                },
                {}
            )
        ).rejects.toMatchObject({
            code: "ACCESS_DENIED",
            key: "errors.permission.cannotUpdateOtherUserTable",
        });

        expect(state.documentData[0].userId).toBe(ADMIN_ID);
        expect(state.documentData[1].userId).toBe(ADMIN_ID);
    });

    test("validates required/positive inputs and missing or deleted entities", async () => {
        const {models, createSocket} = createHarness({
            documents: [
                {id: 10, userId: STUDENT_ID, type: 0, deleted: false},
                {id: 11, userId: STUDENT_ID, type: 0, deleted: true},
            ],
            studies: [{id: 5, userId: STUDENT_ID}],
            studySteps: [
                {id: 50, studyId: 5, documentId: 10, deleted: false},
                {id: 51, studyId: 5, documentId: 10, deleted: true},
            ],
            studySessions: [
                {id: 500, studyId: 5, userId: TA_ID, deleted: false},
                {id: 501, studyId: 5, userId: TA_ID, deleted: true},
            ],
        });
        const taSocket = createSocket({userId: TA_ID});

        await expect(
            taSocket.saveData({documentId: null, studySessionId: 500, studyStepId: 50, key: "k", value: {}}, {})
        ).rejects.toMatchObject({key: "errors.documents.idRequired"});

        await expect(
            taSocket.saveData({documentId: "abc", studySessionId: 500, studyStepId: 50, key: "k", value: {}}, {})
        ).rejects.toMatchObject({key: "errors.documents.idRequired"});

        await expect(
            taSocket.saveData({documentId: 999, studySessionId: 500, studyStepId: 50, key: "k", value: {}}, {})
        ).rejects.toMatchObject({code: "DOCUMENT_NOT_FOUND", key: "errors.documents.doesNotExistOrDeleted"});

        await expect(
            taSocket.saveData({documentId: 11, studySessionId: 500, studyStepId: 50, key: "k", value: {}}, {})
        ).rejects.toMatchObject({code: "DOCUMENT_NOT_FOUND", key: "errors.documents.doesNotExistOrDeleted"});

        await expect(
            taSocket.saveData({documentId: 10, studySessionId: 500, studyStepId: 50, key: "   ", value: {}}, {})
        ).rejects.toMatchObject({code: "VALIDATION_ERROR", key: "errors.validation.requiredFieldMissing"});

        await expect(
            taSocket.saveData({documentId: 10, studySessionId: 500, studyStepId: 50, key: 123, value: {}}, {})
        ).rejects.toMatchObject({code: "VALIDATION_ERROR", key: "errors.validation.requiredFieldMissing"});

        await expect(
            taSocket.saveData({documentId: 10, studySessionId: 0, studyStepId: 50, key: "k", value: {}}, {})
        ).rejects.toMatchObject({key: "errors.studies.studySession.notFound"});

        await expect(
            taSocket.saveData({documentId: 10, studySessionId: "abc", studyStepId: 50, key: "k", value: {}}, {})
        ).rejects.toMatchObject({key: "errors.studies.studySession.notFound"});

        await expect(
            taSocket.saveData({documentId: 10, studySessionId: 501, studyStepId: 50, key: "k", value: {}}, {})
        ).rejects.toMatchObject({key: "errors.studies.studySession.notFound"});

        await expect(
            taSocket.saveData({documentId: 10, studySessionId: 500, studyStepId: 0, key: "k", value: {}}, {})
        ).rejects.toMatchObject({key: "errors.templates.resolveContextStudyStepNotFound"});

        await expect(
            taSocket.saveData({documentId: 10, studySessionId: 500, studyStepId: 51, key: "k", value: {}}, {})
        ).rejects.toMatchObject({key: "errors.templates.resolveContextStudyStepNotFound"});

        expect(models.document_data.upsertData).not.toHaveBeenCalled();
    });

    test("allows TA to create and update assessment_result in own session and forwards transaction", async () => {
        const txn = {id: "txn-save-1"};
        const {state, models, createSocket} = createHarness({
            documents: [{id: 10, userId: STUDENT_ID, type: 0}],
            studies: [{id: 5, userId: STUDENT_ID}],
            studySteps: [{id: 50, studyId: 5, documentId: 10}],
            studySessions: [{id: 500, studyId: 5, userId: TA_ID}],
        });
        const taSocket = createSocket({userId: TA_ID});

        const first = await taSocket.saveData(
            {
                documentId: 10,
                studySessionId: 500,
                studyStepId: 50,
                key: "assessment_result",
                value: {grade: "B"},
            },
            {transaction: txn}
        );

        expect(first[1]).toBe(true);
        expect(state.documentData).toHaveLength(1);
        expect(state.documentData[0]).toMatchObject({
            userId: TA_ID,
            documentId: 10,
            studySessionId: 500,
            studyStepId: 50,
            key: "assessment_result",
            value: {grade: "B"},
        });
        expect(models.study_session.getById).toHaveBeenCalledWith(500, {transaction: txn});
        expect(models.study_step.getById).toHaveBeenCalledWith(50, {transaction: txn});
        expect(models.document_data.findByConflictTuple).toHaveBeenCalledWith(
            {
                documentId: 10,
                studySessionId: 500,
                studyStepId: 50,
                key: "assessment_result",
            },
            {transaction: txn}
        );
        expect(models.document_data.upsertData).toHaveBeenCalledWith(
            {
                userId: TA_ID,
                documentId: 10,
                studySessionId: 500,
                studyStepId: 50,
                key: "assessment_result",
                value: {grade: "B"},
            },
            {transaction: txn}
        );

        const second = await taSocket.saveData(
            {
                documentId: 10,
                studySessionId: 500,
                studyStepId: 50,
                key: "assessment_result",
                value: {grade: "A"},
            },
            {transaction: txn}
        );

        expect(second[1]).toBe(false);
        expect(state.documentData).toHaveLength(1);
        expect(state.documentData[0].value).toEqual({grade: "A"});
    });

    test("allows TA to save session-scoped aiHook_6 without modifying admin's document-level pre-grade", async () => {
        const {state, createSocket} = createHarness({
            documents: [{id: 10, userId: STUDENT_ID, type: 0}],
            studies: [{id: 5, userId: STUDENT_ID}],
            studySteps: [{id: 50, studyId: 5, documentId: 10}],
            studySessions: [{id: 500, studyId: 5, userId: TA_ID}],
            documentData: [
                {
                    id: 100,
                    userId: ADMIN_ID,
                    documentId: 10,
                    studySessionId: null,
                    studyStepId: null,
                    key: "aiHook_6",
                    value: {pregrade: 80},
                },
            ],
        });
        const taSocket = createSocket({userId: TA_ID});

        await taSocket.saveData(
            {
                documentId: 10,
                studySessionId: 500,
                studyStepId: 50,
                key: "aiHook_6",
                value: {sessionOutput: 85},
            },
            {}
        );

        expect(state.documentData).toHaveLength(2);
        expect(state.documentData[0]).toMatchObject({
            userId: ADMIN_ID,
            studySessionId: null,
            studyStepId: null,
            value: {pregrade: 80},
        });
        expect(state.documentData[1]).toMatchObject({
            userId: TA_ID,
            studySessionId: 500,
            studyStepId: 50,
            value: {sessionOutput: 85},
        });
    });

    test("allows owner of a duplicated study session (studySessionCopy) to update copied rows carrying source userId", async () => {
        const {state, createSocket} = createHarness({
            documents: [{id: 10, userId: STUDENT_ID, type: 0}],
            studies: [{id: 5, userId: STUDENT_ID}],
            studySteps: [{id: 50, studyId: 5, documentId: 10}],
            studySessions: [
                {id: 500, studyId: 5, userId: TA_ID, parentStudySessionId: null},
                {id: 501, studyId: 5, userId: TA2_ID, parentStudySessionId: 500},
            ],
            documentData: [
                {
                    id: 101,
                    userId: TA_ID,
                    documentId: 10,
                    studySessionId: 500,
                    studyStepId: 50,
                    key: "assessment_result",
                    value: {grade: "B"},
                },
                {
                    id: 102,
                    userId: TA_ID,
                    documentId: 10,
                    studySessionId: 501,
                    studyStepId: 50,
                    key: "assessment_result",
                    value: {grade: "B"},
                },
            ],
        });
        const ta2Socket = createSocket({userId: TA2_ID});

        await ta2Socket.saveData(
            {
                documentId: 10,
                studySessionId: 501,
                studyStepId: 50,
                key: "assessment_result",
                value: {grade: "A"},
            },
            {}
        );

        expect(state.documentData[0]).toMatchObject({
            id: 101,
            userId: TA_ID,
            studySessionId: 500,
            value: {grade: "B"},
        });
        expect(state.documentData[1]).toMatchObject({
            id: 102,
            userId: TA2_ID,
            studySessionId: 501,
            value: {grade: "A"},
        });
    });

    test("allows session owner to save with studyStepId: null when the document is used in their session's study", async () => {
        const txn = {id: "txn-null-step"};
        const {state, models, createSocket} = createHarness({
            documents: [{id: 10, userId: STUDENT_ID, type: 0}],
            studies: [{id: 5, userId: STUDENT_ID}],
            studySteps: [{id: 50, studyId: 5, documentId: 10}],
            studySessions: [{id: 500, studyId: 5, userId: TA_ID}],
        });
        const taSocket = createSocket({userId: TA_ID});

        await taSocket.saveData(
            {
                documentId: 10,
                studySessionId: 500,
                studyStepId: null,
                key: "assessment_result",
                value: {grade: "A-"},
            },
            {transaction: txn}
        );

        expect(models.study_step.findByStudyAndDocument).toHaveBeenCalledWith(5, 10, {transaction: txn});
        expect(state.documentData).toHaveLength(1);
        expect(state.documentData[0]).toMatchObject({
            userId: TA_ID,
            documentId: 10,
            studySessionId: 500,
            studyStepId: null,
            key: "assessment_result",
            value: {grade: "A-"},
        });
    });

    test("allows admin to create and update document-level data (studySessionId: null)", async () => {
        const {state, createSocket} = createHarness({
            documents: [{id: 10, userId: STUDENT_ID, type: 0}],
        });
        const adminSocket = createSocket({userId: ADMIN_ID, isAdmin: true});

        await adminSocket.saveData(
            {
                documentId: 10,
                studySessionId: null,
                studyStepId: null,
                key: "aiHook_6",
                value: {score: 88},
            },
            {}
        );
        await adminSocket.saveData(
            {
                documentId: 10,
                studySessionId: null,
                studyStepId: null,
                key: "aiHook_6",
                value: {score: 91},
            },
            {}
        );

        expect(state.documentData).toHaveLength(1);
        expect(state.documentData[0]).toMatchObject({
            userId: ADMIN_ID,
            documentId: 10,
            studySessionId: null,
            studyStepId: null,
            key: "aiHook_6",
            value: {score: 91},
        });
    });

    test("allows admin to save into an existing session with matching step and document", async () => {
        const {state, createSocket} = createHarness({
            documents: [{id: 10, userId: STUDENT_ID, type: 0}],
            studies: [{id: 5, userId: STUDENT_ID}],
            studySteps: [{id: 50, studyId: 5, documentId: 10}],
            studySessions: [{id: 500, studyId: 5, userId: TA_ID}],
            documentData: [
                {
                    id: 101,
                    userId: TA_ID,
                    documentId: 10,
                    studySessionId: 500,
                    studyStepId: 50,
                    key: "assessment_result",
                    value: {grade: "B"},
                },
            ],
        });
        const adminSocket = createSocket({userId: ADMIN_ID, isAdmin: true});

        await adminSocket.saveData(
            {
                documentId: 10,
                studySessionId: 500,
                studyStepId: 50,
                key: "assessment_result",
                value: {grade: "A+"},
            },
            {}
        );

        expect(state.documentData[0]).toMatchObject({
            userId: ADMIN_ID,
            value: {grade: "A+"},
        });
    });
});
