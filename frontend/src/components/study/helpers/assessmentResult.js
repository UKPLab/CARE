/**
 * Socket I/O of the study grading view (Assessment.vue): the pinned assessment version and the stored
 * `assessment_result` of a step. Plain functions taking the socket, so the component keeps only its state.
 *
 * No `@/` imports (plain Node tests).
 *
 * @author Eyad Mohamed
 */

import {configurationFromDefinition} from "assessment-score";
import {ASSESSMENT_RESULT_KEY} from "../../../assets/serviceDocumentDataKeys.js";
import {requestAssessment} from "../../dashboard/assessments/assessmentSocket.js";

/**
 * The rubrics and criteria to grade for the pinned version (texts in `language`, criteria by occurrence), or the
 * error of a loaded definition that cannot be turned into them (shown to the user instead of an empty sidebar).
 * Both are null while the definition of exactly this version is not loaded.
 *
 * @param {Object|null} definition - Loaded assessmentGetDefinition data
 * @param {number|string|null} assessmentId - Version pinned by the step
 * @param {string} language - Interface language
 * @param {Function} [convert] - Definition → configuration (the shared module's configurationFromDefinition)
 * @returns {{configuration: Object|null, error: Error|null}}
 */
export function gradingConfiguration(definition, assessmentId, language, convert = configurationFromDefinition) {
  if (!assessmentId || !definition || definition.id !== Number(assessmentId)) {
    return {configuration: null, error: null};
  }
  try {
    return {configuration: convert(definition, language), error: null};
  } catch (error) {
    console.error("Assessment definition could not be prepared for grading", error);
    return {configuration: null, error};
  }
}

/**
 * Loads the full definition of an assessment version (assessmentGetDefinition). A request that is not answered in
 * time or cannot be sent (no connection) fails like a refused one, so the grading view never waits forever.
 *
 * @param {Object} socket - The component's $socket
 * @param {number} assessmentId
 * @param {Object} [options] - `{timeoutMs}` (default: the assessment request timeout)
 * @returns {Promise<{definition: Object|null, response: Object}>} definition null when the request failed; the
 *   response then has the backend's (or the client's timeout / not connected) `key` and `params`
 */
export async function loadAssessmentDefinition(socket, assessmentId, options = {}) {
  try {
    const definition = await requestAssessment(socket, "assessmentGetDefinition", {assessmentId: Number(assessmentId)}, options);
    return {definition, response: {success: true, data: definition}};
  } catch (error) {
    return {definition: null, response: error?.response ?? {success: false}};
  }
}

/**
 * Stores the assessment result of a step (documentDataSave).
 *
 * @param {Object} socket - The component's $socket
 * @param {{documentId: number, studySessionId: number, studyStepId: number, value: Object}} result
 * @returns {Promise<Object>} the response; rejects with the response when the save failed
 */
export function saveAssessmentResult(socket, {documentId, studySessionId, studyStepId, value}) {
  return new Promise((resolve, reject) => {
    socket.emit("documentDataSave", {documentId, studySessionId, studyStepId, key: ASSESSMENT_RESULT_KEY, value},
      (response) => (response?.success ? resolve(response) : reject(response)));
  });
}

/**
 * A stored assessment result as JSON text, to compare it with the last saved one.
 *
 * @param {*} raw - Stored value (object or JSON text)
 * @returns {string|null}
 */
export function resultJson(raw) {
  if (!raw) return null;
  if (typeof raw === "string") return raw;
  try {
    return JSON.stringify(raw);
  } catch (_error) {
    return null;
  }
}
