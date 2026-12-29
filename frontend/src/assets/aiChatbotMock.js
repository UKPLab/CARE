/**
 * Simulated replies of the AI Chatbot preview. Nothing here calls the server or an AI model.
 *
 * `requestChatbotReply` is the only function the chatbot calls for a reply. The AI integration
 * replaces this file with a function that takes the same request and returns the same result.
 *
 * @author Eyad Mohamed
 */
import { accessibleTopics, CHATBOT_TOPICS, findAccessiblePage } from "@/assets/aiChatbot.js";

const THINKING_MS = 600;
const CHUNK_MS = 30;
const CHUNK_PATTERN = /[\s\S]{1,16}/g;

// A typed question matches a topic if it matches all of its patterns (English, German, French).
// More specific topics come first; everything else gets the fallback reply.
const TOPIC_PATTERNS = {
    manageAssessments: [/assess|bewertung|évaluation/i],
    configureModel: [
        /model|modèle/i,
        /config|konfig|add|set ?up|connect|einricht|hinzuf|ajout/i,
    ],
    uploadDocument: [
        /document|dokument|pdf|fichier/i,
        /upload|import|add|hochlad|hinzuf|ajout|télévers/i,
    ],
    createStudy: [
        /stud(y|ies|ie)|étude/i,
        /creat|add|set ?up|new|erstell|anleg|hinzuf|neue|créer|crée|ajout|nouvelle/i,
    ],
};

// Names of the buttons and pages used in the answers, taken from the pages themselves.
const LABEL_KEYS = {
    studies: "sidebar.nav.studies",
    documents: "sidebar.nav.documents",
    configurations: "sidebar.nav.configurations",
    aiModels: "sidebar.nav.ai_models",
    add: "common.add",
    upload: "common.upload",
    copyLink: "studies.copyLink",
    publishAssessment: "submission.publishAssessment.title",
    uploadConfiguration: "basic.configuration.uploadButton",
    uploadDocument: "documents.uploadDocument",
    addCredential: "ai.models.addCredential",
    addModel: "ai.models.addModel",
    sendTestPrompt: "ai.models.sendTestPrompt",
};

/**
 * Waits, and rejects as soon as the request is cancelled.
 *
 * @param {number} ms Waiting time
 * @param {AbortSignal} [signal] Cancels the wait
 * @returns {Promise<void>}
 */
function pause(ms, signal) {
    return new Promise((resolve, reject) => {
        const cancel = () => {
            clearTimeout(timer);
            reject(signal.reason);
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener("abort", cancel);
            resolve();
        }, ms);
        if (signal?.aborted) {
            cancel();
        } else {
            signal?.addEventListener("abort", cancel, {once: true});
        }
    });
}

/**
 * Finds the topic of a question: a suggested question word for word, or a typed one by its patterns.
 *
 * @param {string} question User message
 * @param {Function} t vue-i18n translate function
 * @returns {Object|undefined}
 */
function findTopic(question, t) {
    const suggested = CHATBOT_TOPICS.find((topic) => t(`aiChatbot.questions.${topic.id}`) === question);
    if (suggested) {
        return suggested;
    }
    const id = Object.keys(TOPIC_PATTERNS).find((key) => TOPIC_PATTERNS[key].every((pattern) => pattern.test(question)));
    return CHATBOT_TOPICS.find((topic) => topic.id === id);
}

/**
 * Builds the reply to a question from the parts the user has access to.
 *
 * @param {string} question User message
 * @param {Object} context
 * @param {Function} context.t vue-i18n translate function
 * @param {Object} context.getters Vuex root getters, for the access checks
 * @returns {{content: string, actions: Object[]}}
 */
export function buildReply(question, {t, getters}) {
    const topic = findTopic(question, t);
    if (!topic) {
        const questions = accessibleTopics(getters).map(({id}) => `- ${t(`aiChatbot.questions.${id}`)}`);
        return {
            content: questions.length > 0
                ? `${t("aiChatbot.replies.unknown")}\n\n${t("aiChatbot.replies.available")}\n\n${questions.join("\n")}`
                : t("aiChatbot.replies.unknown"),
            actions: [],
        };
    }
    const parts = topic.parts.filter((part) => findAccessiblePage(getters, part));
    if (parts.length === 0) {
        return {content: t("aiChatbot.replies.noAccess"), actions: []};
    }
    const labels = Object.fromEntries(Object.entries(LABEL_KEYS).map(([name, key]) => [name, t(key)]));
    return {
        content: parts.map((part) => t(`aiChatbot.answers.${topic.id}.${part.id}`, labels)).join("\n\n"),
        actions: parts.map(({path}) => ({type: "navigate", path})),
    };
}

/**
 * Answers the last user message of a conversation.
 *
 * @param {Object} request
 * @param {Array<{role: number, content: string}>} request.messages Completed messages, oldest first
 * @param {AbortSignal} [request.signal] Cancels the request; the promise then rejects
 * @param {function(string): void} [request.onDelta] Receives partial text while the reply is written
 * @param {Object} mockContext Translation and access checks; only the simulated replies need them
 * @returns {Promise<{content: string, actions: Array<{type: string, path: string}>}>} Final reply
 */
export async function requestChatbotReply({messages, signal, onDelta}, mockContext) {
    await pause(THINKING_MS, signal);
    const reply = buildReply(messages.at(-1).content, mockContext);
    for (const chunk of reply.content.match(CHUNK_PATTERN)) {
        onDelta?.(chunk);
        await pause(CHUNK_MS, signal);
    }
    return reply;
}
