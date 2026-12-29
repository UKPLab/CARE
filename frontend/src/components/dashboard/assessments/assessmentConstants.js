/**
 * Option lists for the assessment management dashboard.
 *
 * Values mirror the identifiers used by the assessment JSON configurations
 * (backend/db/migrations/*-basic-configuration-expose_*.json) and the score
 * calculation in utils/modules/assessment-score.
 *
 * @author Eyad Mohamed
 */

/**
 * Calculation methods a NEW rubric can choose.
 * `sum` (shown as "Summation") adds the criterion scores; `max` starts at defaultPoints and adds the criterion
 * scores (deduction-based rubrics), never going below zero.
 */
export const CALCULATION_METHODS = Object.freeze([
  { value: "sum", labelKey: "assessmentManagement.calculation.sum", usesDefaultPoints: false },
  { value: "max", labelKey: "assessmentManagement.calculation.max", usesDefaultPoints: true },
]);

/**
 * Calculation values that are no longer offered for new rubrics but may be stored in older ones. A stored
 * rubric keeps and shows its value (and a new version copied from it keeps it until the user changes it).
 * `min` capped the criterion sum at the rubric maximum.
 */
export const LEGACY_CALCULATION_METHODS = Object.freeze([
  { value: "min", labelKey: "assessmentManagement.calculation.min", usesDefaultPoints: false },
]);

/**
 * Whether a calculation method needs the defaultPoints field.
 *
 * @param {string} method - Calculation method value
 * @returns {boolean}
 */
export function usesDefaultPoints(method) {
  return CALCULATION_METHODS.some((m) => m.value === method && m.usesDefaultPoints);
}

/**
 * The options of the calculation select for a rubric whose current value is `current`: the methods of new
 * rubrics, plus the stored value when it is a legacy or unknown one (so it is shown and not lost).
 *
 * @param {string|null|undefined} current - Calculation value of the rubric being shown or copied
 * @returns {Array<{value: string, labelKey: string|null, usesDefaultPoints: boolean}>} `labelKey` is null for an
 *   unknown value, which is shown as it is
 */
export function calculationOptions(current) {
  const options = [...CALCULATION_METHODS];
  if (current && !options.some((m) => m.value === current)) {
    options.push(LEGACY_CALCULATION_METHODS.find((m) => m.value === current)
      ?? { value: current, labelKey: null, usesDefaultPoints: false });
  }
  return options;
}

/**
 * Usage status of a version or group (from the backend: `inUse`, `referenced`, `notInUse`) and its badge colour. The
 * same three words are used for a group in the dashboard tables and for one version in the Versions modal; what
 * they are about is decided by the backend. Bootstrap's `text-bg-*` classes keep the text readable in light and
 * dark mode, like the status badges of the Studies table.
 */
export const USAGE_STATUS_BADGES = Object.freeze({
  inUse: "text-bg-success",
  referenced: "text-bg-warning",
  notInUse: "text-bg-secondary",
});

/**
 * BasicTable column showing the usage status as a coloured badge (column type `badge` with key and class mappings,
 * as in StudyTable). Rows keep the backend value in `status`; rows without a status show an empty, uncoloured badge.
 *
 * @param {string} name - Translated column title
 * @param {function(string): string} $t - vue-i18n translate function
 * @returns {Object} column definition
 */
export function usageStatusColumn(name, $t) {
  const statuses = Object.keys(USAGE_STATUS_BADGES);
  return {
    name,
    key: "status",
    sortable: true,
    type: "badge",
    typeOptions: {
      keyMapping: { ...Object.fromEntries(statuses.map((status) => [status, $t(`assessmentManagement.status.${status}`)])), default: "" },
      classMapping: { ...USAGE_STATUS_BADGES, default: "d-none" },
    },
  };
}
