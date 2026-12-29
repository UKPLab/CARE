/**
 * Dynamic option sources of the workflow step settings (GeneralSettingStep) and assessment-version input sources.
 *
 * No `@/` imports (plain Node tests).
 *
 * @author Eyad Mohamed
 */
import {localizedText} from "assessment-score";

/**
 * Select options of the live assessment versions: "<name> (v<n>)" with the latest version of each assessment first
 * and marked, then its older versions; a version is chosen exactly (pinned), never "the latest" in general.
 *
 * @param {Array<{id: number, assessmentGroupId: number, versionNumber: number, name: Object, isLatest: boolean}>} versions
 * @param {string} language - Interface language for the names
 * @param {string} latestLabel - Translated marker of the latest version
 * @param {string} noneLabel - Translated text of the empty choice (the first option, value null)
 * @returns {Array<{value: number|null, name: string}>} options of the Select field (array mode)
 */
export function assessmentVersionOptions(versions, language, latestLabel, noneLabel) {
  return [{value: null, name: noneLabel}, ...[...(versions || [])]
    .sort((a, b) => a.assessmentGroupId - b.assessmentGroupId || (b.isLatest === true) - (a.isLatest === true) || b.versionNumber - a.versionNumber)
    .map((version) => ({
      value: version.id,
      name: `${localizedText(version.name, language)} (v${version.versionNumber})${version.isLatest ? ` – ${latestLabel}` : ""}`,
    }))];
}

/**
 * Select options of the study step assessment picker: for a new choice only the latest live version of each
 * assessment, so the picker offers one entry per assessment. A version the step already pins stays listed (marked as
 * an older version) when it is not the latest, so opening the settings of an existing step shows and keeps its exact
 * version; a newer version is never chosen in its place. When the latest version is deleted, the latest remaining
 * live version is the one offered (`isLatest` comes from the server). Versions are still stored by id.
 *
 * Other users of the version list (AI input sources, exports, publishing) list every live version; this filter is
 * only for the study step.
 *
 * @param {Array<{id: number, assessmentGroupId: number, versionNumber: number, name: Object, isLatest: boolean}>} versions
 * @param {Array<number|string|null|undefined>} keepIds - Version ids the step pins (stored and current choice)
 * @param {string} language - Interface language for the names
 * @param {string} olderLabel - Translated marker of a pinned version that is not the latest
 * @param {string} noneLabel - Translated text of the empty choice (the first option, value null)
 * @returns {Array<{value: number|null, name: string}>} options of the Select field (array mode)
 */
export function studyAssessmentOptions(versions, keepIds, language, olderLabel, noneLabel) {
  const keep = new Set((keepIds || []).map(Number).filter((id) => Number.isInteger(id) && id > 0));
  return [{value: null, name: noneLabel}, ...[...(versions || [])]
    .filter((version) => version.isLatest === true || keep.has(Number(version.id)))
    .sort((a, b) => a.assessmentGroupId - b.assessmentGroupId || (b.isLatest === true) - (a.isLatest === true) || b.versionNumber - a.versionNumber)
    .map((version) => ({
      value: version.id,
      name: `${localizedText(version.name, language)} (v${version.versionNumber})${version.isLatest ? "" : ` – ${olderLabel}`}`,
    }))];
}

/**
 * Input sources of AI hooks and NLP skills for the live assessment versions: the service receives the version's
 * rubrics and criteria with the occurrence keys its answers are matched by (resolved on the server). Saved as
 * `{type: "assessmentVersion", assessmentId}`; the database protects a version referenced this way from deletion.
 *
 * @param {Array<Object>} versions - Rows of assessmentGetSelectable
 * @param {string} language - Interface language for the names
 * @param {string} latestLabel - Translated marker of the latest version
 * @param {function(string): string} label - Translated source name for "<name> (v<n>)"
 * @returns {Array<Object>} sources of the input map
 */
export function assessmentVersionInputSources(versions, language, latestLabel, label) {
  return assessmentVersionOptions(versions, language, latestLabel, "").slice(1).map((option) => ({
    value: `assessment_version_${option.value}`,
    name: label(option.name),
    requiresTableSelection: false,
    assessmentId: option.value,
    table: "assessment",
    type: "assessmentVersion",
  }));
}

