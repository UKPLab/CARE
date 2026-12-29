/**
 * Small helpers shared by the assessment management modals.
 *
 * Error values are i18n keys relative to `assessmentManagement.errors`. The forms have their own checks
 * (criterionForm.js, rubricForm.js, assessmentForm.js); the backend decides what is valid.
 *
 * @author Eyad Mohamed
 */

/**
 * Convert the raw string of a number input; empty stays empty so "required" can be reported.
 *
 * @param {string} raw - Input value
 * @returns {number|string}
 */
export function parsePoints(raw) {
  return String(raw).trim() === "" ? "" : Number(raw);
}

/**
 * Error keys of a field that is still empty: `required` (a value is missing) and `requiredName` (the name has no
 * text in any content language). A freshly opened modal is empty, so these wait until the user has left the field
 * or tried to submit; every other problem (not a number, outside the range, too long) is shown as soon as it exists.
 */
export const EMPTY_FIELD_ERRORS = Object.freeze(["required", "requiredName"]);

/**
 * The errors to show: empty-field errors only for touched fields, all other errors always.
 *
 * Validity is not affected: the modals keep Next / Create disabled for every error, shown or not.
 *
 * @param {Object<string, string>} errors - Field → error key (relative to `assessmentManagement.errors`)
 * @param {Object<string, boolean>} touched - Field → true once the user left the field or tried to submit
 * @param {function(string, string): string} translate - (key, field) → message
 * @returns {Object<string, string>} Field → translated message
 */
export function shownFieldErrors(errors, touched, translate) {
  return Object.fromEntries(
    Object.entries(errors)
      .filter(([field, key]) => !EMPTY_FIELD_ERRORS.includes(key) || touched[field])
      .map(([field, key]) => [field, translate(key, field)])
  );
}
