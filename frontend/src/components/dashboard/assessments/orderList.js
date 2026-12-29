/**
 * Reordering of the ordered version lists (criteria of a rubric, rubrics of an assessment).
 *
 * No `@/` imports (plain Node tests).
 *
 * @author Eyad Mohamed
 */

/**
 * The list with the entry at `from` moved to `to`; the others keep their relative order. The input is not changed.
 *
 * @param {Array} list
 * @param {number} from
 * @param {number} to
 * @returns {Array}
 */
export function moveItem(list, from, to) {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) {
    return [...list];
  }
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/**
 * Place of a dragged card among the other cards: the number of cards whose middle is above the dragged card's centre.
 *
 * @param {number[]} middles - Vertical middles of the other cards, in list order
 * @param {number} centre - Vertical centre of the dragged card, in the same coordinates
 * @returns {number} index the dragged card gets
 */
export function dropIndex(middles, centre) {
  return middles.filter((middle) => middle < centre).length;
}
