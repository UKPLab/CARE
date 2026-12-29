/**
 * Rows and columns of the selection step of the import modal (ImportFormatModal.vue): one row per parsed item.
 *
 * No `@/` imports (plain Node tests).
 */

/** Columns preferred first when the importing page gives none */
const PRIORITY = ["name", "title", "id"];

/**
 * Columns derived from the first item: up to three scalar fields (name, title and id first), plus the number of child
 * records when a child table is imported.
 *
 * @param {Array<Object>|null} items - Parsed file content
 * @param {string|null} childTable - Child table of the import (e.g. "workflow_step")
 * @returns {Array<{name: string, key: string, sortable: boolean}>}
 */
export function importColumns(items, childTable = null) {
  if (!items?.length) return [];
  const first = items[0];
  const scalarKeys = Object.keys(first).filter((key) => {
    const value = first[key];
    return !Array.isArray(value) && (typeof value !== "object" || value === null);
  });
  const ordered = [
    ...PRIORITY.filter((key) => scalarKeys.includes(key)),
    ...scalarKeys.filter((key) => !PRIORITY.includes(key)),
  ].slice(0, 3);
  const columns = ordered.map((key) => ({ name: key.charAt(0).toUpperCase() + key.slice(1), key, sortable: true }));
  if (childTable) {
    columns.push({ name: childTable, key: "_childCount", sortable: true });
  }
  return columns;
}

/**
 * Table rows: every item with its index (`_idx`, the identity used by the selection), a label (`_label`: name, title
 * or id, else the fallback) and, with a child table, its number of child records (`_childCount`).
 *
 * @param {Array<Object>|null} items - Parsed file content
 * @param {string|null} childTable
 * @param {function(number): string} fallbackLabel - Label of an item without name, title or id (1-based position)
 * @returns {Array<Object>}
 */
export function importRows(items, childTable, fallbackLabel) {
  if (!items) return [];
  return items.map((item, idx) => {
    const row = { ...item, _idx: idx };
    row._label = item.name || item.title || item.id || fallbackLabel(idx + 1);
    if (childTable) {
      row._childCount = (item[childTable] || []).length;
    }
    return row;
  });
}
