/**
 * Security & functional tests for DocumentSocket#getDocumentData (documentDataGet).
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

const fs = require("fs");
const {Op} = require("sequelize");
const DocumentSocket = require("../../webserver/sockets/document.js");

function matchByKey(row, key, value) {
    if (Array.isArray(value)) {
        return value.includes(row[key]);
    }
    if (value && typeof value === "object" && Op.like in value) {
        const pattern = String(value[Op.like]);
        const prefix = pattern.endsWith("%") ? pattern.slice(0, -1) : pattern;
        return typeof row[key] === "string" && row[key].startsWith(prefix);
    }
    return row[key] === value;
}

function filterDocumentDataRows(rows, {documentId, studySessionId, studyStepId, key = null, partialMatch = false}) {
    return rows
        .filter((row) => {
            if (row.deleted) return false;
            if (row.documentId !== documentId) return false;
            const matchesSessionStep =
                matchByKey(row, "studySessionId", studySessionId) &&
                matchByKey(row, "studyStepId", studyStepId);
            const matchesDocLevel = row.studySessionId === null && row.studyStepId === null;
            if (!matchesSessionStep && !matchesDocLevel) return false;
            if (key) {
                if (partialMatch) {
                    return typeof row.key === "string" && row.key.startsWith(key);
                }
                return row.key === key;
            }
            return true;
        })
        .sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
}

function createHarness({
    documents = [],
    studies = [],
    studySteps = [],
    studySessions = [],
    documentData = [],
} = {}) {
    const state = {
        documents: documents.map((d, idx) => ({
            deleted: false,
            public: false,
            hash: `doc-hash-${d.id ?? idx}`,
            ...d,
        })),
        studies: studies.map((s) => ({deleted: false, closed: null, createdByUserId: null, ...s})),
        studySteps: studySteps.map((s) => ({deleted: false, ...s})),
        studySessions: studySessions.map((s) => ({
            deleted: false,
            parentStudySessionId: null,
            end: null,
            ...s,
        })),
        documentData: documentData.map((r) => ({deleted: false, updatedAt: "2026-12-01T00:00:00.000Z", ...r})),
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
            getById: jest.fn(async (id) =>
                state.studies.find((s) => s.id === Number(id) && !s.deleted) || null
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
            findForContext: jest.fn(async (params) => filterDocumentDataRows(state.documentData, params)),
            findAll: jest.fn(async ({where} = {}) => {
                const sessionStepPair = where?.[Op.or]?.[0] || {};
                let key = null;
                let partialMatch = false;
                if (typeof where?.key === "string") {
                    key = where.key;
                } else if (where?.key && typeof where.key === "object" && Op.like in where.key) {
                    const pat = String(where.key[Op.like]);
                    key = pat.endsWith("%") ? pat.slice(0, -1) : pat;
                    partialMatch = true;
                }
                return filterDocumentDataRows(state.documentData, {
                    documentId: where?.documentId,
                    studySessionId: sessionStepPair.studySessionId,
                    studyStepId: sessionStepPair.studyStepId,
                    key,
                    partialMatch,
                });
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

describe("DocumentSocket#getDocumentData (documentDataGet) authorization & validation", () => {
    const ADMIN_ID = 1;
    const CREATOR_ID = 10;
    const STUDENT_ID = 20;
    const TA_ID = 30;
    const TA2_ID = 31;

    let existsSyncSpy;

    beforeEach(() => {
        existsSyncSpy = jest.spyOn(fs, "existsSync").mockReturnValue(true);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    test("rejects student without document access requesting document-level data", async () => {
        const {models, createSocket} = createHarness({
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
            studentSocket.getDocumentData({documentId: 10, studySessionId: null, studyStepId: null}, {})
        ).rejects.toMatchObject({
            code: "ACCESS_DENIED",
            key: "errors.documents.noAccess",
        });

        expect(models.document_data.findForContext).not.toHaveBeenCalled();
        expect(models.document_data.findAll).not.toHaveBeenCalled();
    });

    test("rejects student who owns their submission document requesting document-level rows (studySessionId: null)", async () => {
        const {models, createSocket} = createHarness({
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
            studentSocket.getDocumentData({documentId: 10, studySessionId: null, studyStepId: null}, {})
        ).rejects.toMatchObject({
            code: "ACCESS_DENIED",
            key: "errors.documents.noAccess",
        });

        expect(models.document_data.findForContext).not.toHaveBeenCalled();
        expect(models.document_data.findAll).not.toHaveBeenCalled();
    });

    test("rejects student owning assignment document and study.userId reading an open TA session before study closes or session finishes", async () => {
        const {models, createSocket} = createHarness({
            documents: [{id: 10, userId: STUDENT_ID, type: 0}],
            studies: [{id: 5, userId: STUDENT_ID, createdByUserId: ADMIN_ID, closed: null}],
            studySteps: [{id: 50, studyId: 5, documentId: 10}],
            studySessions: [{id: 500, studyId: 5, userId: TA_ID, end: null}],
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
            studentSocket.getDocumentData({documentId: 10, studySessionId: 500, studyStepId: 50}, {})
        ).rejects.toMatchObject({
            code: "ACCESS_DENIED",
            key: "errors.ai.sessionAccessDenied",
        });

        expect(models.document_data.findForContext).not.toHaveBeenCalled();
        expect(models.document_data.findAll).not.toHaveBeenCalled();
    });

    test("rejects participant A requesting participant B's session on a shared/public document", async () => {
        const {models, createSocket} = createHarness({
            documents: [{id: 10, userId: ADMIN_ID, type: 0, public: true}],
            studies: [{id: 5, userId: ADMIN_ID, closed: null}],
            studySteps: [{id: 50, studyId: 5, documentId: 10}],
            studySessions: [
                {id: 500, studyId: 5, userId: TA_ID},
                {id: 501, studyId: 5, userId: TA2_ID},
            ],
            documentData: [
                {
                    id: 101,
                    userId: TA2_ID,
                    documentId: 10,
                    studySessionId: 501,
                    studyStepId: 50,
                    key: "assessment_result",
                    value: {grade: "A"},
                },
            ],
        });
        const participantASocket = createSocket({userId: TA_ID});

        await expect(
            participantASocket.getDocumentData({documentId: 10, studySessionId: 501, studyStepId: 50}, {})
        ).rejects.toMatchObject({
            code: "ACCESS_DENIED",
            key: "errors.ai.sessionAccessDenied",
        });

        expect(models.document_data.findForContext).not.toHaveBeenCalled();
        expect(models.document_data.findAll).not.toHaveBeenCalled();
    });

    test("rejects array/invalid IDs, non-string key, and missing or deleted entities without querying document_data", async () => {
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
            taSocket.getDocumentData({documentId: null, studySessionId: 500, studyStepId: 50}, {})
        ).rejects.toMatchObject({key: "errors.documents.idRequired"});

        await expect(
            taSocket.getDocumentData({documentId: "abc", studySessionId: 500, studyStepId: 50}, {})
        ).rejects.toMatchObject({key: "errors.documents.idRequired"});

        await expect(
            taSocket.getDocumentData({documentId: 999, studySessionId: 500, studyStepId: 50}, {})
        ).rejects.toMatchObject({code: "DOCUMENT_NOT_FOUND", key: "errors.documents.doesNotExistOrDeleted"});

        await expect(
            taSocket.getDocumentData({documentId: 11, studySessionId: 500, studyStepId: 50}, {})
        ).rejects.toMatchObject({code: "DOCUMENT_NOT_FOUND", key: "errors.documents.doesNotExistOrDeleted"});

        await expect(
            taSocket.getDocumentData({documentId: 10, studySessionId: 500, studyStepId: 50, key: ["a"]}, {})
        ).rejects.toMatchObject({code: "VALIDATION_ERROR", key: "errors.validation.requiredFieldMissing"});

        await expect(
            taSocket.getDocumentData({documentId: 10, studySessionId: [500, 501], studyStepId: 50}, {})
        ).rejects.toMatchObject({key: "errors.studies.studySession.notFound"});

        await expect(
            taSocket.getDocumentData({documentId: 10, studySessionId: 0, studyStepId: 50}, {})
        ).rejects.toMatchObject({key: "errors.studies.studySession.notFound"});

        await expect(
            taSocket.getDocumentData({documentId: 10, studySessionId: 501, studyStepId: 50}, {})
        ).rejects.toMatchObject({key: "errors.studies.studySession.notFound"});

        await expect(
            taSocket.getDocumentData({documentId: 10, studySessionId: 500, studyStepId: [50, 51]}, {})
        ).rejects.toMatchObject({key: "errors.templates.resolveContextStudyStepNotFound"});

        await expect(
            taSocket.getDocumentData({documentId: 10, studySessionId: 500, studyStepId: 51}, {})
        ).rejects.toMatchObject({key: "errors.templates.resolveContextStudyStepNotFound"});

        expect(models.document_data.findForContext).not.toHaveBeenCalled();
        expect(models.document_data.findAll).not.toHaveBeenCalled();
    });

    test("rejects step/study mismatch, step/document mismatch (including null step doc), and unrelated unstepped doc", async () => {
        const {models, createSocket} = createHarness({
            documents: [
                {id: 10, userId: STUDENT_ID, type: 0, public: true},
                {id: 11, userId: STUDENT_ID, type: 0, public: true},
                {id: 99, userId: ADMIN_ID, type: 0, public: true},
            ],
            studies: [
                {id: 5, userId: STUDENT_ID},
                {id: 6, userId: STUDENT_ID},
            ],
            studySteps: [
                {id: 50, studyId: 5, documentId: 10},
                {id: 51, studyId: 5, documentId: null},
                {id: 60, studyId: 6, documentId: 10},
            ],
            studySessions: [{id: 500, studyId: 5, userId: TA_ID}],
        });
        const taSocket = createSocket({userId: TA_ID});

        await expect(
            taSocket.getDocumentData({documentId: 10, studySessionId: 500, studyStepId: 60}, {})
        ).rejects.toMatchObject({key: "errors.templates.resolveContextSessionStepMismatch"});

        await expect(
            taSocket.getDocumentData({documentId: 11, studySessionId: 500, studyStepId: 50}, {})
        ).rejects.toMatchObject({key: "errors.templates.resolveContextStepDocumentMismatch"});

        await expect(
            taSocket.getDocumentData({documentId: 10, studySessionId: 500, studyStepId: 51}, {})
        ).rejects.toMatchObject({key: "errors.templates.resolveContextStepDocumentMismatch"});

        await expect(
            taSocket.getDocumentData({documentId: 99, studySessionId: 500, studyStepId: null}, {})
        ).rejects.toMatchObject({code: "ACCESS_DENIED", key: "errors.documents.noAccess"});

        expect(models.document_data.findForContext).not.toHaveBeenCalled();
        expect(models.document_data.findAll).not.toHaveBeenCalled();
    });

    test("preserves PDF file existence check (FILE_MISSING) via validateDocument", async () => {
        existsSyncSpy.mockReturnValue(false);
        const {models, createSocket} = createHarness({
            documents: [{id: 10, userId: STUDENT_ID, type: 0, hash: "missing-doc"}],
            studies: [{id: 5, userId: STUDENT_ID}],
            studySteps: [{id: 50, studyId: 5, documentId: 10}],
            studySessions: [{id: 500, studyId: 5, userId: TA_ID}],
        });
        const taSocket = createSocket({userId: TA_ID});

        await expect(
            taSocket.getDocumentData({documentId: 10, studySessionId: 500, studyStepId: 50}, {})
        ).rejects.toMatchObject({
            code: "FILE_MISSING",
            key: "errors.documents.fileMissingFromServer",
        });

        expect(models.document_data.findForContext).not.toHaveBeenCalled();
        expect(models.document_data.findAll).not.toHaveBeenCalled();
    });

    test("allows session owner to read session + document-level rows and forwards key/partialMatch/transaction", async () => {
        const txn = {id: "txn-get-1"};
        const {models, createSocket} = createHarness({
            documents: [{id: 10, userId: STUDENT_ID, type: 0}],
            studies: [{id: 5, userId: STUDENT_ID, createdByUserId: ADMIN_ID}],
            studySteps: [{id: 50, studyId: 5, documentId: 10}],
            studySessions: [
                {id: 500, studyId: 5, userId: TA_ID},
                {id: 501, studyId: 5, userId: TA2_ID},
            ],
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
                    userId: TA2_ID,
                    documentId: 10,
                    studySessionId: 501,
                    studyStepId: 50,
                    key: "assessment_other",
                    value: {grade: "F"},
                },
            ],
        });
        const taSocket = createSocket({userId: TA_ID});

        const allData = await taSocket.getDocumentData(
            {documentId: 10, studySessionId: 500, studyStepId: 50},
            {transaction: txn}
        );

        expect(allData).toEqual({
            aiHook_6: {pregrade: 80},
            assessment_result: {grade: "B"},
        });
        expect(models.study_session.getById).toHaveBeenCalledWith(500, {transaction: txn});
        expect(models.study_step.getById).toHaveBeenCalledWith(50, {transaction: txn});
        expect(models.document_data.findForContext).toHaveBeenCalledWith(
            {
                documentId: 10,
                studySessionId: 500,
                studyStepId: 50,
                key: null,
                partialMatch: false,
            },
            {transaction: txn}
        );

        const filteredData = await taSocket.getDocumentData(
            {documentId: 10, studySessionId: 500, studyStepId: 50, key: "aiHook_", partialMatch: true},
            {transaction: txn}
        );
        expect(filteredData).toEqual({aiHook_6: {pregrade: 80}});
        expect(models.document_data.findForContext).toHaveBeenLastCalledWith(
            {
                documentId: 10,
                studySessionId: 500,
                studyStepId: 50,
                key: "aiHook_",
                partialMatch: true,
            },
            {transaction: txn}
        );
    });

    test("allows assignment owner (student) to read TA's session once study is closed or session is finished (/review/:hash)", async () => {
        const {createSocket} = createHarness({
            documents: [{id: 10, userId: STUDENT_ID, type: 0}],
            studies: [
                {id: 5, userId: STUDENT_ID, createdByUserId: ADMIN_ID, closed: "2026-12-01T00:00:00.000Z"},
                {id: 6, userId: STUDENT_ID, createdByUserId: ADMIN_ID, closed: null},
            ],
            studySteps: [
                {id: 50, studyId: 5, documentId: 10},
                {id: 60, studyId: 6, documentId: 10},
            ],
            studySessions: [
                {id: 500, studyId: 5, userId: TA_ID, end: null},
                {id: 600, studyId: 6, userId: TA_ID, end: "2026-12-02T00:00:00.000Z"},
            ],
            documentData: [
                {
                    id: 101,
                    userId: TA_ID,
                    documentId: 10,
                    studySessionId: 500,
                    studyStepId: 50,
                    key: "assessment_result",
                    value: {grade: "A"},
                },
                {
                    id: 102,
                    userId: TA_ID,
                    documentId: 10,
                    studySessionId: 600,
                    studyStepId: 60,
                    key: "assessment_result",
                    value: {grade: "B+"},
                },
            ],
        });
        const studentSocket = createSocket({userId: STUDENT_ID});

        await expect(
            studentSocket.getDocumentData({documentId: 10, studySessionId: 500, studyStepId: 50}, {})
        ).resolves.toEqual({assessment_result: {grade: "A"}});

        await expect(
            studentSocket.getDocumentData({documentId: 10, studySessionId: 600, studyStepId: 60}, {})
        ).resolves.toEqual({assessment_result: {grade: "B+"}});
    });

    test("allows study creator (plain userId or createdByUserId) to read participant session", async () => {
        const {createSocket} = createHarness({
            documents: [
                {id: 10, userId: CREATOR_ID, type: 0},
                {id: 11, userId: CREATOR_ID, type: 0},
            ],
            studies: [
                {id: 5, userId: CREATOR_ID, createdByUserId: null, closed: null},
                {id: 6, userId: STUDENT_ID, createdByUserId: CREATOR_ID, closed: null},
            ],
            studySteps: [
                {id: 50, studyId: 5, documentId: 10},
                {id: 60, studyId: 6, documentId: 11},
            ],
            studySessions: [
                {id: 500, studyId: 5, userId: TA_ID, end: null},
                {id: 600, studyId: 6, userId: TA_ID, end: null},
            ],
            documentData: [
                {
                    id: 101,
                    userId: TA_ID,
                    documentId: 10,
                    studySessionId: 500,
                    studyStepId: 50,
                    key: "assessment_result",
                    value: {grade: "A"},
                },
                {
                    id: 102,
                    userId: TA_ID,
                    documentId: 11,
                    studySessionId: 600,
                    studyStepId: 60,
                    key: "assessment_result",
                    value: {grade: "B"},
                },
            ],
        });
        const creatorSocket = createSocket({userId: CREATOR_ID});

        await expect(
            creatorSocket.getDocumentData({documentId: 10, studySessionId: 500, studyStepId: 50}, {})
        ).resolves.toEqual({assessment_result: {grade: "A"}});

        await expect(
            creatorSocket.getDocumentData({documentId: 11, studySessionId: 600, studyStepId: 60}, {})
        ).resolves.toEqual({assessment_result: {grade: "B"}});
    });

    test("allows non-admin with frontend.dashboard.studies.fullAccess to read any session and document-level data", async () => {
        const {createSocket} = createHarness({
            documents: [{id: 10, userId: STUDENT_ID, type: 0}],
            studies: [{id: 5, userId: STUDENT_ID, createdByUserId: ADMIN_ID, closed: null}],
            studySteps: [{id: 50, studyId: 5, documentId: 10}],
            studySessions: [{id: 500, studyId: 5, userId: TA_ID, end: null}],
            documentData: [
                {
                    id: 100,
                    userId: ADMIN_ID,
                    documentId: 10,
                    studySessionId: null,
                    studyStepId: null,
                    key: "aiHook_6",
                    value: {score: 88},
                },
                {
                    id: 101,
                    userId: TA_ID,
                    documentId: 10,
                    studySessionId: 500,
                    studyStepId: 50,
                    key: "assessment_result",
                    value: {grade: "A"},
                },
            ],
        });
        const teacherSocket = createSocket({userId: TA2_ID, isAdmin: false, fullAccess: true});

        await expect(
            teacherSocket.getDocumentData({documentId: 10, studySessionId: 500, studyStepId: 50}, {})
        ).resolves.toEqual({
            aiHook_6: {score: 88},
            assessment_result: {grade: "A"},
        });

        await expect(
            teacherSocket.getDocumentData({documentId: 10, studySessionId: null, studyStepId: null}, {})
        ).resolves.toEqual({
            aiHook_6: {score: 88},
        });
    });

    test("allows admin to read document-level and session-scoped rows", async () => {
        const {createSocket} = createHarness({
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
                    value: {score: 90},
                },
                {
                    id: 101,
                    userId: TA_ID,
                    documentId: 10,
                    studySessionId: 500,
                    studyStepId: 50,
                    key: "assessment_result",
                    value: {grade: "A+"},
                },
            ],
        });
        const adminSocket = createSocket({userId: ADMIN_ID, isAdmin: true});

        await expect(
            adminSocket.getDocumentData({documentId: 10, studySessionId: null, studyStepId: null}, {})
        ).resolves.toEqual({aiHook_6: {score: 90}});

        await expect(
            adminSocket.getDocumentData({documentId: 10, studySessionId: 500, studyStepId: 50}, {})
        ).resolves.toEqual({
            aiHook_6: {score: 90},
            assessment_result: {grade: "A+"},
        });
    });

    test("allows session owner to read with studyStepId: null when document belongs to an active step of session's study", async () => {
        const txn = {id: "txn-get-null-step"};
        const {models, createSocket} = createHarness({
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
                    studyStepId: null,
                    key: "assessment_result",
                    value: {grade: "A-"},
                },
            ],
        });
        const taSocket = createSocket({userId: TA_ID});

        await expect(
            taSocket.getDocumentData({documentId: 10, studySessionId: 500, studyStepId: null}, {transaction: txn})
        ).resolves.toEqual({assessment_result: {grade: "A-"}});

        expect(models.study_step.findByStudyAndDocument).toHaveBeenCalledWith(5, 10, {transaction: txn});
    });
});
