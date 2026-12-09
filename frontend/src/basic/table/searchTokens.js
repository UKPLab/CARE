/**
 * Filter tokens for the table search bar (basic/table/Search.vue).
 *
 * A token is `{key, operator, value}`. The same token can be produced by picking from the dropdown
 * or by typing / pasting `key:operator value`, and serializes back to that text so a whole query
 * can be copied and reused. Which keys exist and what they accept comes from the table's schema:
 *
 *   {state: {label: "Status", type: "enum", options: ["running", "closed"]},
 *    collab: {label: "Collaborative", type: "boolean"},
 *    sessions: {label: "Sessions", type: "numeric"},
 *    createdAt: {label: "Created", type: "date"},
 *    timestamp: {label: "Time", type: "datetime"}}
 *
 * `date` compares whole calendar days. `datetime` compares instants: the value is kept as an ISO
 * string with a zone (copy / paste stays exact) and shown in the viewer's local time; typed values
 * `YYYY-MM-DD HH:MM` are read as local time. `..` is a range on one chip: `[from, to]`, `to`
 * exclusive (`timestamp:..[2026-12-01 14:00, 2026-12-01 15:00]`).
 *
 * Lists: `=` `[1,2]` exact set. `~` `[1,2]` has 1 and 2 (extras ok). `%` `[1,2]` has 1 or 2.
 * `!=` `[1,2,null]` none of. Mixed `[1,null]` is invalid on `=` / `~`.
 * 
 * @author Andrii Niktin
 */

export const OPERATOR_LABELS = {
  "=": "=",
  "!=": "!=",
  "~": "~",
  "%": "%",
  ">": ">",
  ">=": "\u2265",
  "<": "<",
  "<=": "\u2264",
  "..": "..",
};

/** Chip text for `~`, `%` and `..` */
export const OPERATOR_LABEL_KEYS = {
  "~": "common.searchOp.contains",
  "%": "common.searchOp.containsAny",
  "..": "common.searchOp.between",
};

/** Right-hand words in the operator dropdown */
export const OPERATOR_HINTS = {
  "=": "common.searchOp.is",
  "!=": "common.searchOp.isNot",
  ...OPERATOR_LABEL_KEYS,
  ">": "common.searchOp.greaterThan",
  ">=": "common.searchOp.greaterOrEqual",
  "<": "common.searchOp.lessThan",
  "<=": "common.searchOp.lessOrEqual",
};

/** Right-hand words in the operator dropdown for a calendar date. */
export const DATE_OPERATOR_HINTS = {
  "=": "common.searchOp.on",
  ">": "common.searchOp.after",
  ">=": "common.searchOp.onOrAfter",
  "<": "common.searchOp.before",
  "<=": "common.searchOp.onOrBefore",
  "..": "common.searchOp.between",
};

// Types whose value is typed rather than picked from a list — the token stays incomplete until a
// value is entered, so `sessions:>=` never becomes a filter on its own.
const TYPED_VALUE_TYPES = new Set(["numeric", "text", "date", "datetime"]);

/** Column spec only when this key was defined on the schema */
function ownEntry(schema, key) {
  if (!schema || !Object.hasOwn(schema, key)) return undefined;
  return schema[key];
}

/** True when the value for this key has to be typed (no options to pick). */
export function needsTypedValue(schema, key) {
  return TYPED_VALUE_TYPES.has(ownEntry(schema, key)?.type);
}

export const NUMERIC_OPERATORS = ["=", ">", ">=", "<", "<=", "%"];
export const NUMERIC_OPERATORS_NE = [...NUMERIC_OPERATORS, "!="];

const OPERATORS_BY_TYPE = {
  boolean: ["=", "!=", "%"],
  enum: ["=", "!=", "%"],
  numeric: NUMERIC_OPERATORS_NE,
  date: ["=", ">", ">=", "<", "<=", "%"],
  datetime: ["..", ">=", ">", "<", "<="],
  text: ["=", "!=", "~", "%"],
};

/** Dropdown order: `=` / `!=` first, comparisons, then `~` / `%`. */
const OPERATOR_ORDER = ["..", "=", "!=", ">", ">=", "<", "<=", "~", "%"];

function orderedOperators(ops) {
  const rank = new Map(OPERATOR_ORDER.map((operator, index) => [operator, index]));
  return [...ops].sort((left, right) => (rank.get(left) ?? 99) - (rank.get(right) ?? 99));
}

// One chip as text: `key:operatorvalue`. Operator is optional (`state:running` → default `=`).
const TOKEN_OPERATORS = "(\\.\\.|!=|>=|<=|~|%|=|>|<)";
const TOKEN_PATTERN = new RegExp(`^([A-Za-z_][A-Za-z0-9_]*):${TOKEN_OPERATORS}?(.*)$`);
/** Incomplete `key:operator` in the draft (`sessions:%`) — waiting for a value. */
export const PENDING_TOKEN_PATTERN = new RegExp(`^([A-Za-z_][A-Za-z0-9_]*):${TOKEN_OPERATORS}$`);

// One segment is either something ending in a quoted value (`state:="not started"`) or a bare word.
const SEGMENT_PATTERN = /[^\s"]*"[^"]*"|\S+/g;

const TRUTHY = ["yes", "true", "1"];
const FALSY = ["no", "false", "0"];

const LIST_OPERATORS = new Set(["=", "!=", "~", "%"]);

function isListOperator(operator) {
  return LIST_OPERATORS.has(operator);
}

/** null, empty string, or the word "null". */
function isMissingItem(item) {
  return item === null || item === "" || (typeof item === "string" && /^null$/i.test(item.trim()));
}

/**
 * Cell text → tokens. `2,3` / `[1, 2]` / `2` / empty (missing).
 * @param {*} value
 * @returns {string[]}
 */
export function parseCellTokens(value) {
  if (value === null || value === undefined) return [];
  const text = String(value).trim();
  if (isMissingItem(text)) return [];
  const inner = text.startsWith("[") && text.endsWith("]") ? text.slice(1, -1).trim() : text;
  if (!inner) return [];
  return inner.split(",").map((item) => item.trim()).filter((item) => !isMissingItem(item));
}

/** Which items are real values, and whether the list also asks for missing / no group. */
function queryListParts(value) {
  const items = Array.isArray(value) ? value : [value];
  const present = [];
  let missing = false;
  items.forEach((item) => {
    if (isMissingItem(item)) missing = true;
    else present.push(String(item).trim());
  });
  return {present, missing};
}

/** Same items, ignoring order and duplicates (`=`). */
function sameTokenSet(left, right) {
  const a = [...new Set(left.map(String))].sort();
  const b = [...new Set(right.map(String))].sort();
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

/** At least one item in common (`%`, `!=`). */
function tokenSetsOverlap(left, right) {
  const set = new Set(left.map(String));
  return right.some((item) => set.has(String(item)));
}

/** Cell has every required item; extras are fine (`~`). */
function tokenSetContainsAll(cell, required) {
  const set = new Set(cell.map(String));
  return required.every((item) => set.has(String(item)));
}

/** `=` / `~` cannot mean both "has 1" and "is missing". */
function mixedMissingInvalid(operator, missing, hasPresent) {
  return (operator === "=" || operator === "~") && missing && hasPresent;
}

/**
 * List chip vs a cell: `=` exact set, `~` has all, `%` has any, `!=` none of.
 * Mixed `[1,null]` on `=` / `~` is invalid (returns false).
 * @returns {boolean}
 */
export function matchesTokenList(cellValue, operator, filterValue) {
  const cell = parseCellTokens(cellValue);
  const cellMissing = cell.length === 0;
  const {present, missing} = queryListParts(filterValue);
  if (operator === "=") {
    if (mixedMissingInvalid(operator, missing, present.length > 0)) return false;
    if (missing) return cellMissing;
    return !cellMissing && sameTokenSet(cell, present);
  }
  if (operator === "!=") {
    if (present.length > 0 && tokenSetsOverlap(cell, present)) return false;
    if (missing && cellMissing) return false;
    return true;
  }
  if (operator === "~") {
    if (mixedMissingInvalid(operator, missing, present.length > 0)) return false;
    if (missing) return cellMissing;
    return present.length > 0 && tokenSetContainsAll(cell, present);
  }
  if (operator === "%") {
    if (present.length > 0 && tokenSetsOverlap(cell, present)) return true;
    if (missing && cellMissing) return true;
    return false;
  }
  return false;
}

/**
 * Turn `[1, 2]` into a list of items. `[]` means missing / no group.
 * Empty slots (`[1,,2]` or a trailing comma) are rejected
 * @param {string} text
 * @returns {{items: Array}|{invalid: true}|null} null when the text is not a list
 */
export function parseBracketList(text) {
  const trimmed = String(text ?? "").trim();
  if (trimmed.length < 2 || trimmed[0] !== "[" || trimmed[trimmed.length - 1] !== "]") {
    return null;
  }
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) {
    return {items: [null]};
  }
  const parts = inner.split(",").map((item) => item.trim());
  if (parts.some((item) => item === "")) {
    return {invalid: true};
  }
  return {
    items: parts.map((item) => (isMissingItem(item) ? null : item)),
  };
}

function yesNoLabels(t) {
  return {yes: t("common.yes"), no: t("common.no")};
}

/** yes/true/1, no/false/0, or the current Yes/No translation. */
function matchesBoolWord(value, t) {
  const lower = value.toLowerCase();
  if (TRUTHY.includes(lower)) return true;
  if (FALSY.includes(lower)) return false;
  const labels = yesNoLabels(t);
  if (lower === String(labels.yes).toLowerCase()) return true;
  if (lower === String(labels.no).toLowerCase()) return false;
  return null;
}

/** Chip/dropdown name for a column. */
export function keyLabel(schema, key) {
  return ownEntry(schema, key)?.label || key;
}

/** Operators this column may use. */
export function operatorsFor(schema, key) {
  const entry = ownEntry(schema, key);
  if (!entry) return [];
  return orderedOperators(entry.operators || OPERATORS_BY_TYPE[entry.type] || OPERATORS_BY_TYPE.text);
}

/** Omitted operator (`state:running`). Text still defaults to contains. */
export function defaultOperator(schema, key) {
  const ops = operatorsFor(schema, key);
  if (ownEntry(schema, key)?.type === "text" && ops.includes("~")) return "~";
  return ops.includes("=") ? "=" : (ops[0] || "=");
}

/** Values that can be picked from the dropdown; numeric, date, and text keys are typed instead. */
export function optionsFor(schema, key, t) {
  const entry = ownEntry(schema, key);
  if (!entry) return [];
  if (entry.type === "boolean") {
    const labels = yesNoLabels(t);
    return [
      {value: true, label: labels.yes},
      {value: false, label: labels.no},
    ];
  }
  if (entry.type === "enum") {
    return (entry.options || entry.values || []).map((option) => (
      typeof option === "object"
        ? {value: option.value, label: option.label ?? String(option.value)}
        : {value: option, label: String(option)}
    ));
  }
  return [];
}

/** Strip wrapping quotes so `state:="not started"` keeps the space in the value. */
export function unquote(value) {
  const text = String(value ?? "").trim();
  if (text.length > 1 && text.startsWith("\"") && text.endsWith("\"")) {
    return text.slice(1, -1);
  }
  return text;
}

/**
 * Instant of a `datetime` chip as an ISO string (UTC), or null.
 * Accepts ISO with a zone (`2026-12-01T13:00:00.000Z`, `...+01:00`) as is, and
 * `YYYY-MM-DD HH:MM` / `YYYY-MM-DDTHH:MM` as the viewer's local time.
 * @param {*} value
 * @returns {string|null}
 */
export function parseDateTime(value) {
  const text = String(value ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(text)) {
    const date = new Date(text);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/.exec(text);
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const date = new Date(year, month - 1, day, hour, minute);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day
    || date.getHours() !== hour || date.getMinutes() !== minute) {
    return null;
  }
  return date.toISOString();
}

/** Calendar day `YYYY-MM-DD`, or null when the text is not a real date. */
export function parseIsoDate(value) {
  const text = String(value ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const year = Number(text.slice(0, 4));
  const month = Number(text.slice(5, 7));
  const day = Number(text.slice(8, 10));
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return text;
}

/**
 * Parse a single value for this column (number, date, yes/no, …).
 * @returns {*|null} that value, or null if it does not fit.
 */
function coerceScalar(schema, key, raw, t) {
  const entry = ownEntry(schema, key);
  if (!entry) return null;
  const value = String(raw ?? "").trim();
  if (!value) return null;

  if (entry.type === "boolean") {
    return matchesBoolWord(value, t);
  }
  if (entry.type === "numeric") {
    // Digits only — no Number("0x10") / Number("1e2") / eval. Values go to SQL via Sequelize binds.
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }
  if (entry.type === "date") {
    return parseIsoDate(value);
  }
  if (entry.type === "datetime") {
    return parseDateTime(value);
  }
  if (entry.type === "enum") {
    const options = optionsFor(schema, key, t);
    if (options.length === 0) return value;
    const match = options.find((option) => (
      String(option.label).toLowerCase() === value.toLowerCase() ||
      String(option.value).toLowerCase() === value.toLowerCase()
    ));
    return match ? match.value : null;
  }
  return value;
}

/**
 * Parse lists `[1, 2]` here; 
 * @returns {*|null} null when the text is not valid for this column.
 */
export function coerceValue(schema, key, raw, t, operator = "=") {
  const entry = ownEntry(schema, key);
  if (!entry) return null;
  const value = String(raw ?? "").trim();
  if (!value) return null;

  if (operator === "..") {
    return coerceRange(schema, key, value, t);
  }
  if (isListOperator(operator) && operatorsFor(schema, key).includes(operator)) {
    if (isMissingItem(value)) {
      return [null];
    }
    // "is any of": `warn, error` is the same as `[warn, error]`.
    const listText = operator === "%" && value.includes(",") && !value.startsWith("[")
      ? `[${value}]`
      : value;
    const parsed = parseBracketList(listText);
    if (parsed?.invalid) {
      return null;
    }
    if (parsed?.items) {
      const coerced = parsed.items.map((item) => (
        item === null ? null : coerceScalar(schema, key, item, t)
      ));
      if (coerced.some((item, index) => item === null && parsed.items[index] !== null)) return null;
      const hasMissing = coerced.some((item) => item === null);
      const hasPresent = coerced.some((item) => item !== null);
      if (mixedMissingInvalid(operator, hasMissing, hasPresent)) return null;
      return coerced;
    }
  }
  return coerceScalar(schema, key, value, t);
}

// A second value for a column that already has a chip: these operators merge into one list chip.
// `=` and `%` become "any of" (`%`), `!=` stays "none of". Anything else replaces the old chip.
const MERGE_INTO = {"=": "%", "%": "%", "!=": "!="};

/**
 * Operator the merged chip gets, or undefined when this operator does not merge.
 * `~` merges into "has all of" only on enum / list columns (roles: `~[student,user]`); on plain
 * text `~` is a substring match, and two substrings are not a list.
 */
function mergeTarget(schema, key, operator) {
  if (operator === "~") {
    const entry = ownEntry(schema, key);
    return entry && (entry.type === "enum" || entry.list) ? "~" : undefined;
  }
  return MERGE_INTO[operator];
}

/** Items of a chip value for merging: a scalar, or a list (`=` only when it holds one item). */
function mergeItems(token) {
  if (!Array.isArray(token.value)) return [token.value];
  // `=` with a list is "exactly this set"; only a one-item list (`=null`) reads as one value.
  if (token.operator === "=" && token.value.length !== 1) return null;
  return token.value;
}

/**
 * Whether another value for this chip's column would be merged into it.
 * @param {Object} schema
 * @param {{key: string, operator: string, value: *}} token
 * @returns {boolean}
 */
export function canMergeInto(schema, token) {
  if (!token) return false;
  const target = mergeTarget(schema, token.key, token.operator);
  return !!target && operatorsFor(schema, token.key).includes(target) && mergeItems(token) !== null;
}

/**
 * One chip for two chips of the same column: `level:=warn` + `level:=error` →
 * `level:%[warn,error]` (any of), `x:!=a` + `x:!=b` → `x:!=[a,b]` (none of), on enum / list
 * columns `roles:~a` + `roles:~b` → `roles:~[a,b]` (has all of). Values are kept in order
 * without duplicates.
 * @returns {{key, operator, value}|null} the merged chip, or null when the new chip should
 *   replace the old one (other operators, e.g. `>=` then `<`, or `~` on plain text)
 */
export function mergeTokens(schema, existing, incoming) {
  if (!existing || !incoming || existing.key !== incoming.key) return null;
  if (!canMergeInto(schema, existing)) return null;
  const target = mergeTarget(schema, existing.key, existing.operator);
  if (mergeTarget(schema, incoming.key, incoming.operator) !== target) return null;
  const added = mergeItems(incoming);
  if (added === null) return null;
  const seen = new Set();
  const value = [...mergeItems(existing), ...added].filter((item) => {
    const id = item === null ? "\u0000null" : String(item);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  // The same value again: keep the chip as it was.
  if (value.length === 1) return {key: existing.key, operator: existing.operator, value: existing.value};
  return {key: existing.key, operator: target, value};
}

/** Values already in a mergeable chip, to leave out of its value dropdown. */
export function mergedValues(schema, token) {
  if (!canMergeInto(schema, token)) return [];
  return mergeItems(token);
}

/**
 * `[from, to]` of a range chip: two values of the column, from before to; else null.
 * @returns {Array|null}
 */
function coerceRange(schema, key, value, t) {
  if (!operatorsFor(schema, key).includes("..")) return null;
  const parsed = parseBracketList(value);
  if (!parsed?.items || parsed.items.length !== 2 || parsed.items.includes(null)) return null;
  const [from, to] = parsed.items.map((item) => coerceScalar(schema, key, item, t));
  if (from === null || to === null) return null;
  if (new Date(from).getTime() >= new Date(to).getTime()) return null;
  return [from, to];
}

/** Chip text for one value: Yes/No, the enum label, or the word null. */
function displayScalar(schema, key, value, t) {
  if (value === null) {
    return "null";
  }
  const entry = ownEntry(schema, key);
  if (entry && (entry.type === "boolean")) {
    const labels = yesNoLabels(t);
    return value ? labels.yes : labels.no;
  }
  if (entry && entry.type === "enum") {
    const match = optionsFor(schema, key, t).find((option) => option.value === value);
    if (match) return match.label;
  }
  if (entry && entry.type === "datetime") {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) {
      return date.toLocaleString(undefined, {
        day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
      });
    }
  }
  return String(value);
}

/**
 * Value as shown on the chip. Lists keep the `[1, 2]` shape.
 * @returns {string}
 */
export function displayValue(schema, token, t) {
  if (token.operator === ".." && Array.isArray(token.value)) {
    return token.value.map((item) => displayScalar(schema, token.key, item, t)).join(" \u2013 ");
  }
  if (Array.isArray(token.value)) {
    return `[${token.value.map((item) => displayScalar(schema, token.key, item, t)).join(", ")}]`;
  }
  return displayScalar(schema, token.key, token.value, t);
}

const CHIP_LABELS = "common.searchChip";

/** "A, B or C" (`disjunction`) / "A, B and C" (`conjunction`) in the given language. */
function joinList(items, locale, type) {
  if (items.length < 2) return items[0] ?? "";
  try {
    return new Intl.ListFormat(locale || undefined, {style: "long", type}).format(items);
  } catch (_error) {
    return items.join(", ");
  }
}

/**
 * Label drawn on the chip, as a short phrase: "Level is Warning or Error", "Service is not
 * empty", "Time from 1 Dec, 14:00 to 1 Dec, 15:00", "Sessions ≥ 3". The copyable / editable text
 * of the chip stays `serializeToken` (`level:%[warn,error]`).
 * @param {Object} schema
 * @param {{key: string, operator: string, value: *}} token
 * @param {Function} t vue-i18n translate
 * @param {string} [locale] current language, for joining lists
 * @returns {string}
 */
export function tokenLabel(schema, token, t, locale) {
  const key = keyLabel(schema, token.key);
  const type = ownEntry(schema, token.key)?.type;
  const isDate = type === "date" || type === "datetime";
  const values = Array.isArray(token.value) ? token.value : [token.value];
  // `null` reads as "empty", lists as "A, B or C" / "A, B and C" in the current language.
  const shown = values.map((item) => (
    item === null ? t(`${CHIP_LABELS}.empty`) : displayScalar(schema, token.key, item, t)
  ));
  const anyOf = joinList(shown, locale, "disjunction");
  const allOf = joinList(shown, locale, "conjunction");
  const label = (name, params) => t(`${CHIP_LABELS}.${name}`, {key, ...params});
  const compare = (operator) => label("compare", {
    operator: isDate ? t(DATE_OPERATOR_HINTS[operator]) : (OPERATOR_LABELS[operator] || operator),
    value: anyOf,
  });

  switch (token.operator) {
    case "..":
      return label("range", {from: shown[0], to: shown[1]});
    case "=":
      if (isDate) return compare("=");
      // `=` with several items: the cell holds exactly these (multi-value cells such as roles).
      return values.length > 1 ? label("isExactly", {value: allOf}) : label("is", {value: anyOf});
    case "%":
      return isDate ? compare("=") : label("is", {value: anyOf});
    case "!=":
      return label("isNot", {value: anyOf});
    case "~":
      return values.length > 1 ? label("has", {value: allOf}) : label("contains", {value: anyOf});
    default:
      return compare(token.operator);
  }
}

/** Canonical text for one value in the copied query. Booleans stay yes/no, not Ja/Nein. */
function serializeScalar(schema, key, value) {
  if (value === null) {
    return "null";
  }
  const entry = ownEntry(schema, key);
  if (entry && (entry.type === "boolean")) {
    return value ? "yes" : "no";
  }
  return String(value);
}

/**
 * Token as text for the copyable query
 */
export function serializeToken(schema, token) {
  const value = Array.isArray(token.value)
    ? `[${token.value.map((item) => serializeScalar(schema, token.key, item)).join(",")}]`
    : serializeScalar(schema, token.key, token.value);
  return `${token.key}:${token.operator}${/\s/.test(value) ? `"${value}"` : value}`;
}

/**
 * Parse a single `key:operator value` segment.
 * @returns {{key: string, operator: string, value: *}|null} null when it is plain search text
 */
export function parseToken(schema, segment, t) {
  const match = TOKEN_PATTERN.exec(segment);
  if (!match) return null;
  const [, key, operator, rawValue] = match;
  if (!ownEntry(schema, key)) return null;
  const resolved = operator || defaultOperator(schema, key);
  if (!operatorsFor(schema, key).includes(resolved)) return null;
  const value = coerceValue(schema, key, unquote(rawValue), t, resolved);
  if (value === null) return null;
  return {key, operator: resolved, value};
}

/**
 * Split text into tokens and leftover free-text words (quoted values stay in one piece).
 * @returns {{tokens: Array<Object>, text: string[]}}
 */
export function parseQuery(schema, text, t) {
  const segments = String(text || "").match(SEGMENT_PATTERN) || [];
  const tokens = [];
  const rest = [];
  segments.forEach((segment) => {
    const token = parseToken(schema, segment, t);
    if (token) {
      tokens.push(token);
    } else {
      rest.push(segment);
    }
  });
  return {tokens, text: rest};
}
