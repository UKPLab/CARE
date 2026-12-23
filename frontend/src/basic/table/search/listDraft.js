/**
 * Draft of a value list ("Select multiple"): the user types `warn, error, ` between the [ ]
 * the search bar draws, and the chip gets `[warn, error]`.
 */

/**
 * Split the draft into the finished items and the one being typed (after the last comma).
 * @param {string} draft
 * @returns {{done: string[], current: string}}
 */
export function draftListItems(draft) {
  const parts = String(draft ?? "").split(",");
  const current = parts.pop().trim();
  const done = parts.map((item) => item.trim()).filter(Boolean);
  return {done, current};
}

/**
 * The draft as list text for coerceValue: `warn, error, ` → `[warn, error]`. Brackets the
 * user typed are kept out, empty items and a trailing comma are dropped.
 * @param {string} draft
 * @returns {string} "" when nothing was typed
 */
export function draftListText(draft) {
  const inner = String(draft ?? "").trim().replace(/^\[/, "").replace(/\]$/, "");
  const items = inner.split(",").map((item) => item.trim()).filter(Boolean);
  return items.length > 0 ? `[${items.join(", ")}]` : "";
}
