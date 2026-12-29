/**
 * Rows of the assessment table of the publish-assessment wizard: the live assessment versions.
 *
 * @author Eyad Mohamed
 */

import { localizedText } from "assessment-score";

/**
 * One row per live assessment version, per assessment the newest version first; the row id is the version id.
 *
 * @param {Object} params
 * @param {Array<Object>} params.versions rows of assessmentGetSelectable
 * @param {string} params.language interface language for the multilingual names
 * @param {string} params.latestLabel translated marker of the latest version
 * @param {function(string|Date): string} [params.formatDate]
 * @returns {Array<{id: number, name: string, version: string, createdAt: string}>}
 */
export function versionRows({ versions, language, latestLabel, formatDate = defaultDate }) {
  return [...(versions || [])]
    .map((version) => ({ version, name: localizedText(version.name, language) }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.version.assessmentGroupId - b.version.assessmentGroupId
      || b.version.versionNumber - a.version.versionNumber)
    .map(({ version, name }) => ({
      id: version.id,
      name,
      version: version.isLatest ? `v${version.versionNumber} – ${latestLabel}` : `v${version.versionNumber}`,
      createdAt: formatDate(version.createdAt),
    }));
}

function defaultDate(value) {
  return value ? new Date(value).toLocaleDateString() : "-";
}
