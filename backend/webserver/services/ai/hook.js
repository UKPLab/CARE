"use strict";

/**
 * AIService helpers for executing an AI hook
 *
 * @module webserver/services/ai/hook
 * @author Mohammed Rawhani
 */

const chat = require("./chat");
const TranslatableError = require("../../../utils/TranslatableError");
const helpers = require("../../../utils/helper/ai/helpers.js");
const { resolveTemplateWithValues } = require("../../../utils/helper/templateResolver");
const { redactPersonalData } = require("../../../utils/helper/personalData");
const { assessmentVersionContent } = require("../../../utils/helper/assessmentPromptContent.js");

/**
 * Loads an enabled, non-deleted AI hook by id.
 *
 * @param {Object} service - AIService runtime with DB access.
 * @param {Object} service.server - CARE webserver instance (DB access).
 * @param {number} hookId - Target `ai_hook` primary key.
 * @returns {Promise<Object>} The hook row.
 * @throws {Error} If the hook is missing, deleted, or disabled.
 */
async function loadEnabledHook(service, hookId) {
    const hook = await service.server.db.models.ai_hook.getById(hookId);
    if (!hook || hook.deleted) {
        throw new TranslatableError("errors.ai.hook.notFound");
    }
    if (!hook.enabled) {
        throw new TranslatableError("errors.ai.hook.disabled");
    }
    if (!hook.templateId) {
        throw new TranslatableError("errors.ai.hook.templateRequired");
    }
    return hook;
}

/**
 * Loads a hook's models in runtime fallback order.
 *
 * @param {Object} service - AIService runtime with DB access.
 * @param {number} hookId - Target `ai_hook` primary key.
 * @returns {Promise<Object[]>} Active hook-model rows, priority 1 first.
 */
async function loadHookModels(service, hookId) {
    const hookModels = await service.server.db.models["ai_hook_models"].findAll({
        where: {aiHookId: hookId, deleted: false},
        order: [["priority", "ASC"]],
        raw: true,
    });
    if (!hookModels.length) {
        throw new TranslatableError("errors.ai.hook.modelRequired");
    }
    return hookModels;
}

/**
 * Resolves one hook-model row into LiteLLM provider parameters.
 *
 * @param {Object} service - AIService runtime with DB access.
 * @param {Object} hookModel - One ordered `ai_hook_models` row.
 * @returns {Promise<Object>} Model id, row parameters, and credential parameters.
 */
async function resolveHookModelParams(service, hookModel) {
    const aiModel = await service.server.db.models["ai_model"].getById(hookModel.aiModelId);
    if (!aiModel || aiModel.deleted) {
        throw new TranslatableError("errors.ai.hook.modelNotFound");
    }
    if (!aiModel.enabled) {
        throw new TranslatableError("errors.ai.hook.modelDisabled");
    }

    const credential = await service.server.db.models["ai_credential"].getById(aiModel.aiCredentialId, {
        attributes: ["id", "userId", "provider", "apiKey", "apiBaseUrl", "apiVersion", "enabled", "deleted"],
    });
    if (!credential || credential.deleted) {
        throw new TranslatableError("errors.ai.hook.credentialNotFound");
    }
    if (!credential.enabled) {
        throw new TranslatableError("errors.ai.hook.credentialDisabled");
    }

    return {
        aiModelId: aiModel.id,
        aiCredentialId: credential.id,
        additionalParameters: hookModel.additionalParameters || {},
        // Carried for the chat context guard; stripped before the provider call.
        contextWindowTokens: aiModel.contextWindowTokens ?? null,
        ...helpers.buildLiteLLMParams(credential, aiModel.model),
    };
}

/**
 * Resolves the hook model a user selected, or the highest-priority one, without fallback.
 *
 * @param {Object} service - AIService runtime with DB access.
 * @param {number} hookId - Target `ai_hook` primary key.
 * @param {number|null} [aiModelId] - Optional model selected from the hook.
 * @returns {Promise<Object>} Provider parameters plus the resolved `hookModelId`.
 */
async function resolveSelectedHookModel(service, hookId, aiModelId = null) {
    const hookModels = await loadHookModels(service, hookId);
    const hookModel = aiModelId === null || aiModelId === undefined
        ? hookModels[0]
        : hookModels.find((row) => Number(row.aiModelId) === Number(aiModelId));
    if (!hookModel) {
        throw new TranslatableError("errors.ai.hook.modelNotFound");
    }
    return {...await resolveHookModelParams(service, hookModel), hookModelId: hookModel.id};
}

/**
 * Lists a hook's usable models for a model picker, logging the ones that cannot be used.
 *
 * @param {Object} service - AIService runtime with DB access.
 * @param {number} hookId - Target `ai_hook` primary key.
 * @returns {Promise<Object[]>} `{id, name, priority, contextWindowTokens}` per usable model, priority 1 first.
 */
async function listHookModels(service, hookId) {
    let hookModels;
    try {
        hookModels = await loadHookModels(service, hookId);
    } catch (error) {
        // A hook without models offers an empty picker instead of failing the whole chat.
        service.logger.warn(`listHookModels failed hookId=${hookId}: ${error.message || error}`);
        return [];
    }
    const usable = await Promise.all(hookModels.map(async (hookModel) => {
        try {
            const {aiModelId, contextWindowTokens} = await resolveHookModelParams(service, hookModel);
            return {id: aiModelId, priority: hookModel.priority, contextWindowTokens};
        } catch (error) {
            service.logger.warn(
                `listHookModels skipped hookId=${hookId} aiModelId=${hookModel.aiModelId}: ${error.message || error}`
            );
            return null;
        }
    }));
    const options = usable.filter(Boolean);
    const names = await service.server.db.models["ai_model"].findAll({
        where: {id: options.map((option) => option.id)},
        attributes: ["id", "name", "model"],
        raw: true,
    });
    return options.map((option) => {
        const model = names.find((row) => row.id === option.id);
        return {...option, name: model?.name || model?.model};
    });
}

/**
 * Picks which id on a hook submission input identifies the submission.
 *
 * @param {Object} input - Submission input. `submissionId` wins, otherwise `pdfDocumentId`, then `documentId`.
 * @returns {Object} `{submissionId}` or `{documentId}` when one is a positive integer, otherwise `{}`.
 */
function submissionReference(input) {
    const submissionId = Number(input?.submissionId);
    if (Number.isInteger(submissionId) && submissionId > 0) {
        return {submissionId};
    }
    const documentId = Number(input?.pdfDocumentId || input?.documentId);
    if (Number.isInteger(documentId) && documentId > 0) {
        return {documentId};
    }
    return {};
}

/**
 * Resolves the submission id for a hook submission input.
 *
 * Uses `submissionId` when it is set. Otherwise loads `pdfDocumentId` or `documentId` and reads that document's submission.
 *
 * @param {Object} service - AIService runtime with DB access.
 * @param {Object} input - Submission input.
 * @returns {Promise<number|null>} Submission id, or null when none is stored.
 */
async function resolveSubmissionId(service, input) {
    const reference = submissionReference(input);
    if (reference.submissionId) return reference.submissionId;
    if (!reference.documentId) return null;
    const document = await service.server.db.models["document"].getById(reference.documentId);
    const submissionId = Number(document?.submissionId);
    return Number.isInteger(submissionId) && submissionId > 0 ? submissionId : null;
}

/**
 * Checks whether the calling client may read a submission through a hook placeholder.
 *
 * Allowed: the submission owner, an admin, or a user with a study session on a study
 * whose step document is that submission.
 *
 * @param {Object} service - AIService runtime with DB access.
 * @param {Object} client - Authenticated RPC client (`userId`, `isAdmin()`).
 * @param {Object} submission - Loaded submission row.
 * @returns {Promise<boolean>} True when access is allowed.
 */
async function canAccessSubmission(service, client, submission) {
    const userId = Number(client?.userId);
    if (!submission || !Number.isInteger(userId) || userId <= 0) return false;
    if (Number(submission.userId) === userId) return true;
    if (typeof client.isAdmin === "function" && await client.isAdmin()) return true;

    const models = service.server.db.models;
    const sessions = await models["study_session"].findAll({
        where: {userId, deleted: false},
        attributes: ["studyId"],
        raw: true,
    });
    const studyIds = [...new Set(sessions.map((session) => session.studyId).filter(Boolean))];
    if (!studyIds.length) return false;
    const steps = await models["study_step"].findAll({
        where: {studyId: studyIds, deleted: false},
        attributes: ["documentId"],
        raw: true,
    });
    const documentIds = [...new Set(steps.map((step) => step.documentId).filter(Boolean))];
    if (!documentIds.length) return false;
    const linked = await models["document"].findOne({
        where: {id: documentIds, submissionId: submission.id, deleted: false},
        attributes: ["id"],
        raw: true,
    });
    return !!linked;
}

/**
 * Fills an enabled hook's prompt and redacts student fields in it.
 *
 * `redactPersonalData` runs on the finished prompt here, after every placeholder is filled.
 * Chat, dialogue, study-step hooks, and triggers all send that string to the model.
 * This is the place those strings are cleaned.
 *
 * @param {Object} service - AIService runtime with DB access.
 * @param {number} hookId - Target `ai_hook` primary key.
 * @param {Object} [rawValues={}] - Placeholder values from the caller.
 * @param {Object|null} [accessClient=null] - Client whose access to submission placeholders is checked. `null` skips the check (trusted internal callers).
 * @returns {Promise<{hook: Object, promptText: string, resolvedValues: Object}>} Filled prompt. `promptText` is redacted. `resolvedValues` is not.
 */
async function resolveHookPrompt(service, hookId, rawValues = {}, accessClient = null) {
    const hook = await loadEnabledHook(service, hookId);
    const names = [];
    const values = await resolveHookReferences(service, rawValues, names, accessClient);
    const promptText = await resolveTemplateWithValues(
        hook.templateId,
        values,
        service.server.db.models,
    );
    return {
        hook,
        promptText: redactPersonalData(promptText, names),
        resolvedValues: values,
    };
}

/**
 * Resolves a single backend-side input reference (mirrors NLP `serviceReplacement`, but yields
 * text/JSON for prompt substitution rather than base64).
 *
 * @param {Object} service - AIService runtime with DB access.
 * @param {Object} service.server - CARE webserver instance (DB access).
 * @param {Object} input - The reference's `input` spec (carries `type` + ids).
 * @param {string[]} names - Collects submission owner names for final prompt redaction.
 * @param {Object|null} [accessClient=null] - Client to check submission access for. `null` skips the check.
 * @returns {Promise<*>} Resolved value for the placeholder.
 */
async function resolveServiceInput(service, input, names, accessClient = null) {
    if (!input || typeof input !== "object") return null;
    switch (input.type) {
        case "configuration": {
            const config = await service.server.db.models["configuration"].findByPk(input.configurationId, {raw: true});
            if (!config) return null;
            if (typeof config.content === "string") {
                try {
                    return JSON.parse(config.content);
                } catch (e) {
                    return config.content;
                }
            }
            return config.content;
        }
        case "assessmentVersion":
            // the version's rubrics and criteria with their occurrence keys (versioned assessments)
            return await assessmentVersionContent(service.server.db.models, input.assessmentId);
        case "submission": {
            const { selectedFiles = [], pdfText, filePatterns = {} } = input;
            const submissionId = await resolveSubmissionId(service, input);
            if (!submissionId || !selectedFiles.length) return "";

            const submission = await service.server.db.models["submission"].getById(submissionId);
            if (accessClient && !await canAccessSubmission(service, accessClient, submission)) {
                return "";
            }
            if (submission?.userId) {
                const owner = await service.server.db.models["user"].getById(submission.userId);
                if (owner?.firstName?.trim() && owner?.lastName?.trim()) {
                    names.push(`${owner.firstName.trim()} ${owner.lastName.trim()}`);
                }
            }

            // `{ pages, pageCount }` must stay intact so applyTextRangeLimit can slice pages.
            if (pdfText && typeof pdfText === "object" && Array.isArray(pdfText.pages)) {
                return pdfText;
            }

            const parts = [];

            if (selectedFiles.includes("pdf")) {
                let text = typeof pdfText === "string" ? pdfText : "";
                if (!text) {
                    const pdfDoc = await service.server.db.models["document"].findOne({
                        where: {submissionId, type: 0, deleted: false},
                        raw: true,
                    });
                    const buffer = pdfDoc && await service.server.db.models["document"]
                        .readDocumentFile(pdfDoc, ".pdf");
                    if (buffer) {
                        const pdfRpc = service.server.rpcs["PDFRPC"];
                        await pdfRpc.wait(500, pdfRpc.timeout);
                        const extracted = await pdfRpc.getAnnotations({file: buffer});
                        text = extracted.wholeText;
                    }
                }
                if (text) parts.push(text);
            }

            // Zip-based files (tex, bib, …) — unzip on the backend.
            // filePatterns maps logical name → validation-config regex (e.g. "expose" → "Expose\\.tex$").
            const zipFileSpecs = selectedFiles
                .filter(f => f !== "pdf")
                .map(name => ({name, pattern: filePatterns[name] || null}));
            if (zipFileSpecs.length) {
                const zipDoc = await service.server.db.models["document"].findOne({
                    where: { submissionId, type: 4, deleted: false },
                    raw: true,
                });
                if (zipDoc) {
                    const buffer = await service.server.db.models["document"]
                        .readDocumentFile(zipDoc, ".zip");
                    if (buffer) {
                        const extracted = await service.server.db.models["document"]
                            .extractZipFiles(buffer, zipFileSpecs);
                        for (const content of Object.values(extracted)) {
                            parts.push(content);
                        }
                    }
                }
            }

            return parts.join("\n\n");
        }
        default:
            return null;
    }
}

/**
 * Resolves any backend-side references in the pushed values map (configuration, submission),
 * leaving frontend-resolved values (document text, study data) as-is.
 *
 * @param {Object} service - AIService runtime with DB access.
 * @param {Object} service.server - CARE webserver instance (DB access).
 * @param {Object} values - Map of placeholderKey → value or `{type:"serviceReplacement", input}`.
 * @param {string[]} names - Collects submission owner names for final prompt redaction.
 * @param {Object|null} [accessClient=null] - Client to check submission access for. `null` skips the check.
 * @returns {Promise<Object>} Map with references resolved to values.
 */
async function resolveHookReferences(service, values, names, accessClient = null) {
    const resolved = {};
    for (const [key, value] of Object.entries(values || {})) {
        if (value && typeof value === "object" && value.type === "serviceReplacement") {
            resolved[key] = await resolveServiceInput(service, value.input, names, accessClient);
        } else {
            resolved[key] = value;
        }
    }
    return resolved;
}

/** Empty AI result so study sessions continue when hook/model/credential is unavailable. */
const NULL_HOOK_OUTPUT = Object.freeze({ choices: [], output: null });

/**
 * Executes an AI hook for the calling client: fills the hook's prompt template from the
 * caller-supplied placeholder `values` (assembled in the frontend from the input mapping),
 * then tries its configured models in ascending priority order.
 *
 * For study sessions (studySessionId/studyStepId present), missing/disabled hook, model, or
 * credential soft-skips with `{ choices: [], output: null }`. Triggers and other callers still fail hard.
 *
 * @param {Object} service - AIService runtime.
 * @param {Object} client - Authenticated RPC client triggering the hook.
 * @param {Object} data - Hook execution payload (hookId, values, studySessionId, studyStepId, documentId).
 * @param {Object} [options] - Execution options.
 * @param {boolean} [options.enforceAccess=false] - Check the client's access to submission placeholders. Set for RPC callers; trusted internal callers (triggers) leave it off.
 * @returns {Promise<{choices: unknown[], output: string|null}>} Provider choices plus first-choice content (text or JSON string), or null on study soft-skip.
 * @throws {Error} If the hook id is invalid, or (for non-study callers) hook/model/credential is unavailable.
 */
async function runHook(service, client, data, options = {}) {
    const hookId = Number(data?.hookId);
    if (!Number.isInteger(hookId) || hookId <= 0) {
        throw new TranslatableError("errors.ai.hook.invalidId");
    }

    try {
        const rawValues = (data?.values && typeof data.values === "object") ? data.values : {};
        // Check the hook before its models. A missing or disabled hook should say so,
        // not that it has no model. resolveHookPrompt loads this hook again when it builds the prompt.
        await loadEnabledHook(service, hookId);
        const hookModels = await loadHookModels(service, hookId);
        const {hook, promptText} = await resolveHookPrompt(
            service, hookId, rawValues, options?.enforceAccess ? client : null
        );

        let lastError;
        for (const [index, hookModel] of hookModels.entries()) {
            try {
                const modelParams = await resolveHookModelParams(service, hookModel);
                const {additionalParameters, aiModelId, ...providerParams} = modelParams;
                delete providerParams.aiCredentialId;
                delete providerParams.contextWindowTokens;

                service.logger.info(
                    `runHook: hookId=${hookId} templateId=${hook.templateId} ` +
                    `aiModelId=${aiModelId} priority=${hookModel.priority} ` +
                    `studyStepId=${data?.studyStepId ?? "N/A"}`
                );

                const result = await chat.chatCompletion(service, client, {
                    ...additionalParameters,
                    aiModelId,
                    aiHookId: hookId,
                    messages: [{role: "user", content: promptText}],
                    outputMode: hook.outputMode,
                    studySessionId: data?.studySessionId,
                    studyStepId: data?.studyStepId,
                    documentId: data?.documentId,
                }, {
                    providerParams,
                    hookModelId: hookModel.id,
                });
                const content = result.choices?.[0]?.message?.content;
                const output = typeof content === "string" ? content : "";

                return {choices: result.choices, output};
            } catch (error) {
                lastError = error;
                const hasFallback = index < hookModels.length - 1;
                if (!hasFallback || !isFallbackError(error)) {
                    throw error;
                }
                service.logger.warn(
                    `runHook fallback: hookId=${hookId} aiModelId=${hookModel.aiModelId} ` +
                    `priority=${hookModel.priority} error=${error.message || error}`
                );
            }
        }
        throw lastError;
    } catch (error) {
        // Study only: deleted/disabled AI stack must not block the session.
        const isStudyCall = Number(data?.studySessionId) > 0 || Number(data?.studyStepId) > 0;
        if (isStudyCall) {
            service.logger.warn(
                `runHook soft-skip hookId=${hookId}: ${error.message || error}`
            );
            return NULL_HOOK_OUTPUT;
        }
        throw error;
    }
}

/**
 * Provider errors and unavailable bound models may use the next configured model.
 * Access, session, and budget errors are TranslatableErrors and must stop the hook.
 *
 * @param {Error} error - Failure from model resolution or chat execution.
 * @returns {boolean} Whether the next priority may be attempted.
 */
function isFallbackError(error) {
    if (!TranslatableError.is(error)) {
        return true;
    }
    return [
        "errors.ai.model.notAvailable",
        "errors.budget.modelExhausted",
        "errors.ai.hook.modelNotFound",
        "errors.ai.hook.modelDisabled",
        "errors.ai.hook.credentialNotFound",
        "errors.ai.hook.credentialDisabled",
    ].includes(error.key);
}

module.exports = {
    runHook,
    loadEnabledHook,
    resolveSelectedHookModel,
    listHookModels,
    resolveHookPrompt,
};
