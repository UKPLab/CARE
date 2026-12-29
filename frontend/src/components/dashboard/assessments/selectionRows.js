/**
 * Rows of the version selection tables (criteria of a rubric, rubrics of an assessment). A row is ONE VERSION: its
 * `id` is the version id that the backend stores, so the selection is pinned to exactly that version. Soft-deleted
 * versions are never returned by the backend, so they are never offered.
 *
 * No `@/` imports (plain Node tests).
 *
 * @author Eyad Mohamed
 */

import { localized } from "./multilingual.js";

const isNumber = (value) => typeof value === "number" && Number.isFinite(value);

/**
 * Text of a point range; a missing bound is open.
 *
 * @param {number|null} min
 * @param {number|null} max
 * @returns {string} "min – max", "≥ min", "≤ max" or "–"
 */
export function formatRange(min, max) {
  if (isNumber(min) && isNumber(max)) return `${min} – ${max}`;
  if (isNumber(min)) return `≥ ${min}`;
  if (isNumber(max)) return `≤ ${max}`;
  return "–";
}

/**
 * Row of one criterion or rubric version. The multilingual name and description are shown in `language` (English
 * fallback), so the table can search and sort them as text.
 *
 * @param {Object} version - Version with `id`, `name`, `description`, `versionNumber`, `minPoints`, `maxPoints`
 * @param {string} [language] - Display language
 * @returns {{id: number, name: string, description: string, versionNumber: number, detail: string, points: string}}
 */
export function versionRow(version, language) {
  return {
    id: version.id,
    name: localized(version.name, language),
    description: localized(version.description, language),
    versionNumber: version.versionNumber,
    detail: `v${version.versionNumber}`,
    points: formatRange(version.minPoints ?? null, version.maxPoints ?? null),
  };
}

/**
 * Rows of the available versions, ordered by name, then newest version first.
 *
 * @param {Object[]} versions - All live versions as returned by `criterionGetAll` / `rubricGetAll`
 * @param {string} [language] - Display language
 * @returns {Object[]}
 */
export function versionRows(versions, language) {
  return versions
    .map((version) => versionRow(version, language))
    .sort((a, b) => a.name.localeCompare(b.name) || b.id - a.id);
}

/**
 * Rows of the criteria of a stored rubric (read-only list), in the order of the rubric.
 *
 * @param {Object} rubric - Rubric with `criteria`: `{criterionId, criterionPositionInRubric, criterion}`
 * @param {string} [language] - Display language
 * @returns {Object[]}
 */
export function rowsFromRubricCriteria(rubric, language) {
  return [...(rubric.criteria ?? [])]
    .sort((a, b) => a.criterionPositionInRubric - b.criterionPositionInRubric)
    .map((link) => versionRow({ ...link.criterion, id: link.criterionId }, language));
}

/**
 * Rows of the rubrics of a stored assessment (read-only list), in the order of the assessment.
 *
 * @param {Object} assessment - Assessment with `rubrics`: `{rubricId, rubricPositionInAssessment, rubric}`
 * @param {string} [language] - Display language
 * @returns {Object[]}
 */
export function rowsFromAssessmentRubrics(assessment, language) {
  return [...(assessment.rubrics ?? [])]
    .sort((a, b) => a.rubricPositionInAssessment - b.rubricPositionInAssessment)
    .map((link) => versionRow({ ...link.rubric, id: link.rubricId }, language));
}
