const { calculateAssessmentScore, pickScoresFromGradeRows, configurationFromDefinition, criterionColumns, scoresByOccurrence } = require('assessment-score');
const { getDisplayName, getPrivateAwareName } = require('./export.js');
const { loadAssessments } = require('./assessmentVersions.js');

const ASSESSMENT_RESULT_KEY = "assessment_result";

/**
 * Reads the pinned assessment version id from a study step configuration payload.
 *
 * @param {Object|null|undefined} studyStepConfiguration - The study step's configuration object.
 * @returns {number|null}
 */
function getAssessmentVersionId(studyStepConfiguration) {
    const parsedId = Number(studyStepConfiguration?.settings?.assessmentId ?? null);
    return Number.isInteger(parsedId) && parsedId > 0 ? parsedId : null;
}

/**
 * Column labels of the criterion scores of a versioned assessment: "<rubric>: <criterion>", made unique with the
 * occurrence key where two occurrences would get the same label (same names, repeated criteria).
 *
 * @param {Object} assessmentConfig - Configuration from configurationFromDefinition
 * @returns {Object<string, string>} occurrence key -> column label
 */
function criterionColumnLabels(assessmentConfig) {
    return Object.fromEntries(criterionColumns(assessmentConfig).map(({ key, label }) => [key, label]));
}

/**
 * Builds a flat CSV row for a grade export record.
 * The row contains backend export metadata columns followed by
 * one column per assessment criterion score.
 *
 * @param {Object} record - Prepared grade export record.
 * @returns {Object} A flat object suitable for Papa.unparse.
 */
function buildGradeCsvRow(record) {
    const scores = record.scores && typeof record.scores === "object" ? record.scores : {};
    // one readable, unique column per criterion occurrence; rows of steps without an assessment keep their keys
    const labels = record.scoreLabels || null;
    const criterionScores = labels
        ? Object.fromEntries(Object.entries(labels).map(([key, label]) => [label, scores[key] ?? null]))
        : scores;
    return {
        projectId: record.projectId,
        userId: record.userId,
        userExtId: record.userExtId,
        userName: record.userName,
        displayName: record.displayName,
        submissionId: record.submissionId,
        submissionExtId: record.submissionExtId,
        studySessionId: record.studySessionId,
        studyName: record.studyName,
        studyStepId: record.studyStepId,
        studyStepType: record.studyStepType,
        assessmentId: record.assessmentId ?? null,
        studyOwner: record.studyOwner,
        sessionOwner: record.sessionOwner,
        author: record.author,
        totalPoints: record.totalPoints,
        createdAt: record.createdAt,
        ...criterionScores
    };
}

/**
 * Loads the related entities needed to turn raw assessment_result rows into
 * export-ready grade records.
 *
 * @param {Object} server - The server instance with Sequelize models.
 * @param {Array<Object>} gradeRows - Assessment result rows with attached documents.
 * @param {Array<Object>} users - The selected document owners for the export.
 * @returns {Promise<Object>} Lookup maps for related grade-export entities.
 */
async function loadGradeExportContext(server, gradeRows, users) {
    const { Op } = server.db.Sequelize;

    const sessionIds = [...new Set(gradeRows.map((row) => row.studySessionId).filter(Boolean))];
    const studySessions = sessionIds.length > 0
        ? await server.db.models.study_session.findAll({
            where: { id: { [Op.in]: sessionIds }, deleted: false },
            raw: true
        })
        : [];
    const sessionsById = new Map(studySessions.map((session) => [session.id, session]));

    const studyIds = [...new Set(studySessions.map((session) => session.studyId).filter(Boolean))];
    const studies = studyIds.length > 0
        ? await server.db.models.study.findAll({
            where: { id: { [Op.in]: studyIds }, deleted: false },
            raw: true
        })
        : [];
    const studiesById = new Map(studies.map((study) => [study.id, study]));

    const studyStepIds = [...new Set(gradeRows.map((row) => row.studyStepId).filter(Boolean))];
    const studySteps = studyStepIds.length > 0
        ? await server.db.models.study_step.findAll({
            where: { id: { [Op.in]: studyStepIds }, deleted: false },
            raw: true
        })
        : [];
    const studyStepsById = new Map(studySteps.map((studyStep) => [studyStep.id, studyStep]));

    // pinned assessment versions: a referenced version cannot be deleted, so each one is still there
    const assessmentIds = [...new Set(studySteps.map((studyStep) => getAssessmentVersionId(studyStep.configuration)).filter(Boolean))];
    const assessments = assessmentIds.length > 0 ? await loadAssessments(server.db.models, { id: assessmentIds }) : [];
    const assessmentsById = new Map(assessments.map((assessment) => [assessment.id, assessment]));

    // The export references study/session owners in addition to the selected document owners.
    const relatedUserIds = [...new Set([
        ...users.map((user) => user.id),
        ...studySessions.map((session) => session.userId),
        ...studies.map((study) => study.userId)
    ].filter(Boolean))];
    const relatedUsers = relatedUserIds.length > 0
        ? await server.db.models.user.findAll({ where: { id: { [Op.in]: relatedUserIds } }, raw: true })
        : [];
    const usersById = new Map(relatedUsers.map((user) => [user.id, user]));

    return {
        sessionsById,
        studiesById,
        studyStepsById,
        assessmentsById,
        usersById
    };
}

/**
 * Orders grade records by session, then step within the session, then creation time.
 * @param {Object} a - First grade record to compare.
 * @param {Object} b - Second grade record to compare.
 * @returns {number} Standard comparator result for Array#sort.
 */
function compareGradeRecords(a, b) {
    const createdA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const createdB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    return (
        (a.studySessionId || 0) - (b.studySessionId || 0) ||
        (a.studyStepId || 0) - (b.studyStepId || 0) ||
        createdA - createdB
    );
}

/**
 * Builds flat grade records for the given users/project by resolving each
 * assessment_result row's session/study/step/assessment context and score.
 * Shared by processGradesExport (grouped by user for JSON/CSV output) and
 * processStudyBasedExport (grouped by session for a per-session scores.json).
 *
 * Pass `options.sessionIds` to scope the lookup to a set of study sessions. Without it the lookup
 * is scoped by the owner of the assessed document, which only works when that owner is also the
 * person the grades are being collected for. That holds for exposé assessments, where the assessed
 * document belongs to the study owner, but not for review assessments: there the study belongs to
 * the reviewer being assessed while the assessed review document belongs to the reviewed author,
 * so an owner-scoped lookup returns nothing and the review grades are silently dropped.
 *
 * @param {Object} server - The server instance providing database models and Sequelize operators.
 * @param {number} projectId - The project whose grades should be resolved.
 * @param {Array<number|string>} userIds - The selected document owners.
 * @param {Array<Object>} users - Full user records for the selected users.
 * @param {boolean} shouldGenerateAliases - Whether student names should be anonymized.
 * @param {boolean} hasPrivateInfoRight - Whether the requester may export real names.
 * @param {Object} userMapping - Map of user IDs to generated aliases.
 * @returns {Promise<{records: Array<Object>, criteriaReferences: Map<string, Object>}>} criteria references by "assessment_<id>"
 */
async function buildGradeRecords(server, projectId, userIds, users, shouldGenerateAliases, hasPrivateInfoRight, userMapping, options = {}) {
    const { Op } = server.db.Sequelize;
    const { sessionIds = null } = options;

    const documentWhere = { projectId, deleted: false };
    if (!sessionIds) documentWhere.userId = { [Op.in]: userIds };

    const gradeRows = await server.db.models.document_data.findAll({
        where: {
            deleted: false,
            studySessionId: sessionIds ? { [Op.in]: sessionIds } : { [Op.ne]: null },
            [Op.or]: [
                { key: ASSESSMENT_RESULT_KEY },
                { key: { [Op.like]: "aiHook_%" } },
                { key: { [Op.like]: "%_assessment" } },
            ]
        },
        include: [{
            model: server.db.models.document,
            as: "document",
            required: true,
            where: documentWhere,
            include: [{
                model: server.db.models.submission,
                as: "submission",
                required: false
            }]
        }],
        order: [["studySessionId", "ASC"], ["studyStepId", "ASC"], ["createdAt", "ASC"]]
    });

    const {
        sessionsById,
        studiesById,
        studyStepsById,
        assessmentsById,
        usersById
    } = await loadGradeExportContext(server, gradeRows, users);

    // A document/session/step can have both a human-saved row and a hook/AI row under
    // different keys; group them so pickScoresFromGradeRows can choose the right one
    // per group instead of exporting one record per row.
    const rowsByGroup = new Map();
    for (const row of gradeRows) {
        const documentId = row.documentId || row.document?.id;
        const groupKey = `${documentId}:${row.studySessionId ?? "null"}:${row.studyStepId ?? "null"}`;
        if (!rowsByGroup.has(groupKey)) rowsByGroup.set(groupKey, []);
        rowsByGroup.get(groupKey).push(row);
    }

    const records = [];
    const criteriaReferences = new Map();
    for (const rows of rowsByGroup.values()) {
        const row = rows[0];
        const document = row.document;
        const ownerUser = usersById.get(document.userId);
        if (!ownerUser) {
            server.logger.warn("Skipping grade export row because the document owner could not be resolved.", {
                documentId: document.id,
                documentUserId: document.userId,
                studySessionId: row.studySessionId,
                studyStepId: row.studyStepId
            });
            continue;
        }
        const session = sessionsById.get(row.studySessionId);
        const reviewerUser = session ? usersById.get(session.userId) : null;
        const study = session ? studiesById.get(session.studyId) : null;
        const graderUser = study ? usersById.get(study.userId) : null;
        const studyStep = studyStepsById.get(row.studyStepId);
        const submission = document.submission;
        const studyStepConfiguration = studyStep?.configuration;
        const isAiGraded = Array.isArray(studyStepConfiguration?.services) && studyStepConfiguration.services.some(s => s.type === "nlpRequest");
        const assessmentId = getAssessmentVersionId(studyStepConfiguration);
        const studyName = study?.name || `study_${session?.studyId || "unknown"}`;

        // the pinned version; scores are keyed by criterion occurrence
        const definition = assessmentId ? assessmentsById.get(assessmentId) : null;
        const assessmentConfig = definition ? configurationFromDefinition(definition, "en") : null;
        const flatScores = scoresByOccurrence(assessmentConfig, pickScoresFromGradeRows(rows));
        const referenceKey = `assessment_${assessmentId}`;
        if (definition && !criteriaReferences.has(referenceKey)) {
            criteriaReferences.set(referenceKey, { assessmentId, ...assessmentConfig });
        }
        const assessmentScore = calculateAssessmentScore(assessmentConfig, flatScores);
        const totalPoints = assessmentScore.achieved_points;

        records.push({
            projectId,
            userId: ownerUser.id,
            userExtId: ownerUser.extId ?? null,
            userName: ownerUser.userName ?? "",
            displayName: getDisplayName(ownerUser, shouldGenerateAliases, hasPrivateInfoRight, userMapping),
            submissionId: submission?.id ?? document.submissionId ?? null,
            submissionExtId: submission?.extId ?? null,
            studySessionId: row.studySessionId ?? null,
            studyStepId: row.studyStepId ?? null,
            assessmentId,
            studyName,
            sessionHash: session?.hash ?? null,
            studyOwner: getPrivateAwareName(graderUser, hasPrivateInfoRight),
            sessionOwner: getPrivateAwareName(reviewerUser, hasPrivateInfoRight),
            author: getPrivateAwareName(ownerUser, hasPrivateInfoRight),
            scores: flatScores,
            scoreLabels: definition ? criterionColumnLabels(assessmentConfig) : null,
            totalPoints,
            createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : null,
            studyStepType: studyStep?.stepType ?? null,
            isAiGraded
        });
    }

    return { records, criteriaReferences };
}

module.exports = {
    getAssessmentVersionId,
    criterionColumnLabels,
    buildGradeCsvRow,
    loadGradeExportContext,
    compareGradeRecords,
    buildGradeRecords,
};
