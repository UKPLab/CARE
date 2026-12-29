/**
 * Logic of the range mode of the form slider (Slider.vue with `options.range: true`, drawn by RangeSlider.vue).
 *
 * The model is `[low, high]`; an end that is `null` (or not a finite number) is not active. Both ends active: two
 * thumbs; one end active: one thumb; none: only the track. The thumbs are not tied to an end: each keeps its own
 * value while it is dragged, and the model is always the ordered pair of the two thumbs, so a thumb dragged past the
 * other one simply becomes the other end (dragging the left thumb of [-3, 5] to 7 gives [5, 7]) and the drag goes on
 * without a jump. A model that is not ordered (typed by the user, e.g. [7, 5]) is shown as it is; the form reports it.
 *
 * No `@/` imports (plain Node tests).
 *
 * @author Eyad Mohamed
 */

/**
 * @param {*} value
 * @returns {boolean} whether the end is active (a finite number)
 */
export function isActiveEnd(value) {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Which ends of a model are active.
 *
 * @param {Array|*} model - `[low, high]`
 * @returns {{low: boolean, high: boolean}}
 */
export function activeEnds(model) {
  const [low, high] = Array.isArray(model) ? model : [null, null];
  return { low: isActiveEnd(low), high: isActiveEnd(high) };
}

/**
 * Thumb values for a model. While the model is the ordered pair of the current thumbs (e.g. right after a drag),
 * the thumbs are kept as they are, so the thumb being dragged keeps its identity when it passes the other one.
 *
 * @param {Array} model - `[low, high]`
 * @param {{a: number|null, b: number|null}} [current] - Thumbs shown now
 * @returns {{a: number|null, b: number|null}} `a` is the only thumb when one end is active
 */
export function thumbsFromModel(model, current = { a: null, b: null }) {
  const [low, high] = Array.isArray(model) ? model : [null, null];
  const ends = activeEnds(model);
  if (ends.low && ends.high) {
    const { a, b } = current;
    const same = isActiveEnd(a) && isActiveEnd(b) && Math.min(a, b) === low && Math.max(a, b) === high;
    return same && low <= high ? { a, b } : { a: low, b: high };
  }
  if (ends.low) return { a: low, b: null };
  if (ends.high) return { a: high, b: null };
  return { a: null, b: null };
}

/**
 * Model for thumb values: the ordered pair of both thumbs, or the one thumb at its end.
 *
 * @param {{a: number|null, b: number|null}} thumbs
 * @param {{low: boolean, high: boolean}} ends - Active ends
 * @returns {Array<number|null>} `[low, high]`
 */
export function modelFromThumbs({ a, b }, ends) {
  if (ends.low && ends.high) return [Math.min(a, b), Math.max(a, b)];
  if (ends.low) return [a, null];
  if (ends.high) return [null, a];
  return [null, null];
}

/**
 * Position of a value on the track, 0 (left end) to 1 (right end); values outside the track sit at its end.
 *
 * @param {number} value
 * @param {number} min - Left end of the track
 * @param {number} max - Right end of the track
 * @returns {number}
 */
export function trackFraction(value, min, max) {
  const span = max - min;
  if (!(span > 0)) return 0;
  return Math.min(1, Math.max(0, (value - min) / span));
}

/**
 * The coloured part of the track: between the two thumbs, from the minimum thumb to the right end, or from the left
 * end to the maximum thumb; nothing when no end is active.
 *
 * @param {Array} model - `[low, high]`
 * @param {number} min - Left end of the track
 * @param {number} max - Right end of the track
 * @returns {{from: number, to: number}|null} fractions of the track
 */
export function selectedInterval(model, min, max) {
  const [low, high] = Array.isArray(model) ? model : [null, null];
  const ends = activeEnds(model);
  if (ends.low && ends.high) {
    return { from: trackFraction(Math.min(low, high), min, max), to: trackFraction(Math.max(low, high), min, max) };
  }
  if (ends.low) return { from: trackFraction(low, min, max), to: 1 };
  if (ends.high) return { from: 0, to: trackFraction(high, min, max) };
  return null;
}

/**
 * Which end a thumb stands for at the moment (for its accessible name): with both ends active the thumb with the
 * smaller value is the lower end; a single thumb is the end that is active.
 *
 * @param {"a"|"b"} thumb
 * @param {{a: number|null, b: number|null}} thumbs
 * @param {{low: boolean, high: boolean}} ends
 * @returns {"low"|"high"}
 */
export function thumbEnd(thumb, thumbs, ends) {
  if (ends.low && ends.high) {
    const other = thumb === "a" ? thumbs.b : thumbs.a;
    const own = thumbs[thumb];
    if (own === other) return thumb === "a" ? "low" : "high";
    return own < other ? "low" : "high";
  }
  return ends.low ? "low" : "high";
}
