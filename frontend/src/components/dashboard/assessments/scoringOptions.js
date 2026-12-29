/**
 * Order of the scoring options in the criterion modal. Options have no stored order: they are shown in ascending
 * order of points. Equal points keep the order in which the options were added (their `uid`), and an option whose
 * points are empty or not a number comes last, so an option being typed never jumps around unpredictably.
 *
 * A finite integer range (both bounds set and whole numbers) also has a natural scale of one-point steps: a new
 * criterion is prefilled with it and it limits the number of options. Fractional points stay allowed: as soon as a
 * bound or an option is fractional, the scale is finer than one point and nothing is prefilled or limited.
 *
 * No `@/` imports (plain Node tests).
 *
 * @author Eyad Mohamed
 */

const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
const isIntegerRange = (min, max) => Number.isInteger(min) && Number.isInteger(max) && min <= max;

/** Largest range that is prefilled (0 to 100); a longer list of options is not useful to generate. */
export const PREFILL_LIMIT = 101;

/**
 * Points of the prefilled options: every whole number from `min` to `max`.
 *
 * @param {number|null} min - Active minimum points
 * @param {number|null} max - Active maximum points
 * @returns {number[]} Empty unless both bounds are integers and the range is not larger than PREFILL_LIMIT
 */
export function prefillPoints(min, max) {
  if (!isIntegerRange(min, max) || max - min + 1 > PREFILL_LIMIT) return [];
  return Array.from({ length: max - min + 1 }, (_, index) => min + index);
}

/**
 * How many options the point range permits: `max - min + 1`.
 *
 * @param {Array<{points: *}>} options
 * @param {number|null} min - Active minimum points
 * @param {number|null} max - Active maximum points
 * @returns {number|null} null when there is no limit (open or fractional range, or fractional option points)
 */
export function maxOptionCount(options, min, max) {
  const fractional = options.some((option) => isNumber(option.points) && !Number.isInteger(option.points));
  return isIntegerRange(min, max) && !fractional ? max - min + 1 : null;
}

/**
 * Points used by more than one option.
 *
 * @param {Array<{points: *}>} options
 * @returns {Set<number>}
 */
export function duplicatePoints(options) {
  const seen = new Set();
  const duplicates = new Set();
  for (const { points } of options) {
    if (!isNumber(points)) continue;
    if (seen.has(points)) duplicates.add(points);
    seen.add(points);
  }
  return duplicates;
}

/**
 * Options sorted for display; the array itself is not changed.
 *
 * @param {Array<{uid: number, points: *}>} options
 * @returns {Array}
 */
export function sortOptions(options) {
  return [...options].sort((a, b) => {
    const aValid = isNumber(a.points);
    const bValid = isNumber(b.points);
    if (aValid && bValid && a.points !== b.points) return a.points - b.points;
    if (aValid !== bValid) return aValid ? -1 : 1;
    return a.uid - b.uid;
  });
}
