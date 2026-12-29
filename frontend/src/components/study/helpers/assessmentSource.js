/**
 * Assessment of a study step: the pinned assessment version (`settings.assessmentId`).
 *
 * No `@/` imports (plain Node tests).
 *
 * @author Eyad Mohamed
 */

const positiveId = (value) => (Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : null);

/**
 * @param {Object|null|undefined} configuration - Study step configuration
 * @returns {boolean} whether the step grades with an assessment version
 */
export function hasAssessment(configuration) {
  return positiveId(configuration?.settings?.assessmentId) !== null;
}

/**
 * Short token of the assessment version a step grades with, for lists and filters: "A<id>", or null.
 *
 * @param {Object|null|undefined} configuration - Study step configuration
 * @returns {string|null}
 */
export function assessmentToken(configuration) {
  const assessmentId = positiveId(configuration?.settings?.assessmentId);
  return assessmentId ? `A${assessmentId}` : null;
}

/**
 * Label of an assessment token: "A<id>: <name> (v<n>)".
 *
 * @param {string} token - From assessmentToken
 * @param {Object} params
 * @param {Object<number, Object>} params.versions - Assessment versions by id (assessmentGetSelectable rows)
 * @param {function(Object, string): string} params.localize - Multilingual value → text (localizedText)
 * @param {string} params.language
 * @param {string} params.unknown - Text for an unknown assessment
 * @returns {string}
 */
export function assessmentTokenLabel(token, { versions, localize, language, unknown }) {
  const version = versions[Number(String(token).slice(1))];
  return `${token}: ${version ? `${localize(version.name, language)} (v${version.versionNumber})` : unknown}`;
}
