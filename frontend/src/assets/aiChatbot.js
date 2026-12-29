/**
 * Shared rules of the AI Chatbot: the topics it may explain to a user.
 *
 * @author Eyad Mohamed
 */

/**
 * Topics the chatbot can explain. Each part of an answer names what its steps need:
 * `path` is the dashboard page, `right` an additional right for the described action,
 * and `admin` marks actions the server only accepts from administrators.
 * Texts are `aiChatbot.questions.<topic>` and `aiChatbot.answers.<topic>.<part>`.
 */
export const CHATBOT_TOPICS = [
    {id: "createStudy", parts: [{id: "create", path: "studies"}]},
    {
        id: "manageAssessments",
        parts: [
            {id: "publish", path: "studies"},
            {id: "configure", path: "configurations", admin: true},
        ],
    },
    {
        id: "uploadDocument",
        parts: [{id: "upload", path: "documents", right: "frontend.dashboard.documents.upload"}],
    },
    {id: "configureModel", parts: [{id: "configure", path: "ai_models"}]},
];

/**
 * Finds the dashboard page for an action if the user may open the page and perform the action.
 * Applies the same page rule as the dashboard sidebar. This only decides what is explained;
 * the page and the server enforce access themselves.
 *
 * @param {Object} getters Vuex root getters
 * @param {Object} requirement
 * @param {string} requirement.path `nav_element` path of the page
 * @param {string} [requirement.right] Additional right for the action
 * @param {boolean} [requirement.admin] Whether only administrators can perform the action
 * @returns {Object|null} The `nav_element`, or null without access
 */
export function findAccessiblePage(getters, {path, right = null, admin = false}) {
    const page = getters["table/nav_element/getAll"]?.find((element) => element.path === path);
    if (!page || ((page.admin || admin) && !getters["auth/isAdmin"])) {
        return null;
    }
    const checkRight = getters["auth/checkRight"];
    return checkRight(`frontend.dashboard.${path}.view`) && (!right || checkRight(right)) ? page : null;
}

/**
 * Topics with at least one part the user has access to.
 *
 * @param {Object} getters Vuex root getters
 * @returns {Object[]}
 */
export function accessibleTopics(getters) {
    return CHATBOT_TOPICS.filter((topic) => topic.parts.some((part) => findAccessiblePage(getters, part)));
}
