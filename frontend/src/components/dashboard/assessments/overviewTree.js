/**
 * The read-only overview of an assessment, rubric or criterion version as a plain tree of nodes, built from the answer
 * of `assessmentGet`, `rubricGet` or `criterionGet`.
 *
 * The answer already holds the exact versions it uses (rubrics of an assessment, criteria of a rubric), so nothing
 * else is loaded and nothing is replaced by a newer version.
 *
 * A node is `{key, type, label, version, subtitle, count, emptyText, details, children}`. `details` (a list of properties) is
 * only set on the nodes whose content is text instead of child nodes. Keys are built from the path through the
 * association rows, so a criterion used by two rubrics is two nodes that expand and collapse on their own.
 *
 * No `@/` imports (plain Node tests).
 *
 * @author Eyad Mohamed
 */
import { calculationOptions, usesDefaultPoints } from "./assessmentConstants.js";
import { localized } from "./multilingual.js";

const PREFIX = "assessmentManagement";

/** Key of the root node */
export const ROOT_KEY = "overview";

const isSet = (value) => value !== null && value !== undefined && value !== "";

/** Settings values of any JSON shape as `{label, value}` or `{label, entries}` (never raw JSON). */
function settingsEntries(settings, ctx) {
  return Object.entries(settings).map(([label, value]) => {
    if (value !== null && typeof value === "object") {
      const entries = settingsEntries(value, ctx);
      return entries.length ? { label, entries } : { label, value: ctx.t(`${PREFIX}.overview.empty`), muted: true };
    }
    return isSet(value) ? { label, value: String(value) } : { label, value: ctx.t(`${PREFIX}.overview.empty`), muted: true };
  });
}

/** Builders for the property rows of a details section. */
function properties(ctx) {
  const label = (name) => ctx.t(`${PREFIX}.fields.${name}`);
  const missing = (name, key) => ({ label: label(name), value: ctx.t(`${PREFIX}.overview.${key}`), muted: true });
  return {
    text(name, value) {
      return isSet(value) ? { label: label(name), value: String(value) } : missing(name, "notProvided");
    },
    /** A point value; an unset one is named as such, so it cannot be mistaken for 0 */
    points(name, value) {
      return isSet(value) ? { label: label(name), value: String(value) } : missing(name, "notSet");
    },
    date(name, value) {
      const date = new Date(value ?? NaN);
      return Number.isNaN(date.getTime()) ? missing(name, "notProvided") : { label: label(name), value: date.toLocaleString(ctx.locale) };
    },
    settings(value) {
      const title = ctx.t(`${PREFIX}.settings.title`);
      const entries = value && typeof value === "object" ? settingsEntries(value, ctx) : [];
      return entries.length ? { label: title, entries } : { label: title, value: ctx.t(`${PREFIX}.settings.empty`), muted: true };
    },
  };
}

/** Name, description and version, which all three entities have. */
function commonProperties(entity, ctx) {
  const row = properties(ctx);
  return [
    row.text("name", localized(entity.name, ctx.locale)),
    row.text("description", localized(entity.description, ctx.locale)),
    row.text("version", entity.versionNumber),
  ];
}

/**
 * "0–10 points"; with a negative bound the dash is spaced ("-2 – 2 points"), with one bound "At least 1 point" or
 * "Up to 4 points", and empty when neither is set.
 */
function pointRange({ minPoints: min, maxPoints: max }, ctx) {
  if (isSet(min) && isSet(max)) {
    const spaced = Number(min) < 0 || Number(max) < 0;
    return ctx.t(`${PREFIX}.overview.${spaced ? "rangeSpaced" : "range"}`, { min, max });
  }
  if (isSet(min)) {
    return ctx.t(`${PREFIX}.overview.atLeast`, { points: pointsLabel(min, ctx) });
  }
  return isSet(max) ? ctx.t(`${PREFIX}.overview.atMost`, { points: pointsLabel(max, ctx) }) : "";
}

/** "1 point", "2 points"; French also uses the singular for 0. */
function pointsLabel(points, ctx) {
  const value = Math.abs(Number(points));
  const singular = ctx.locale === "fr" ? value < 2 : value === 1;
  return ctx.t(`${PREFIX}.overview.${singular ? "point" : "points"}`, { points });
}

const node = (key, type, label, extra = {}) => ({
  key, type, label, version: "", subtitle: "", count: null, emptyText: "", details: null, children: [], ...extra,
});

const detailsNode = (parentKey, type, rows) =>
  node(`${parentKey}/details`, "details", type, { details: rows });

function folder(parentKey, name, labelKey, emptyKey, children, ctx) {
  return node(`${parentKey}/${name}`, "folder", ctx.t(labelKey), { count: children.length, emptyText: ctx.t(emptyKey), children });
}

/** A rubric or criterion node; an entity the answer does not hold (deleted) is shown as unavailable. */
function entityNode(key, type, entity, ctx, build) {
  if (!entity) {
    return node(key, type, ctx.t(`${PREFIX}.overview.unavailable.${type}`));
  }
  const label = localized(entity.name, ctx.locale) || ctx.t(`${PREFIX}.overview.unnamed`);
  return node(key, type, label, { version: `v${entity.versionNumber}`, subtitle: pointRange(entity, ctx), children: build(entity) });
}

function optionNode(parentKey, option, index, ctx) {
  const row = properties(ctx);
  return node(`${parentKey}/${option.id ?? `i${index}`}`, "option", pointsLabel(option.points, ctx), {
    details: [row.text("description", localized(option.description, ctx.locale))],
  });
}

function criterionNode(key, criterion, ctx) {
  return entityNode(key, "criterion", criterion, ctx, (entity) => {
    const row = properties(ctx);
    const optionsKey = `${key}/options`;
    const options = [...(entity.scoringOptions ?? [])]
      .sort((a, b) => Number(a.points) - Number(b.points))
      .map((option, index) => optionNode(optionsKey, option, index, ctx));
    return [
      detailsNode(key, ctx.t(`${PREFIX}.overview.criterionDetails`), [
        ...commonProperties(entity, ctx),
        row.points("minPoints", entity.minPoints),
        row.points("maxPoints", entity.maxPoints),
        row.settings(entity.settings),
        row.date("createdAt", entity.createdAt),
      ]),
      folder(key, "options", `${PREFIX}.overview.scoringOptions`, `${PREFIX}.criterion.noOptions`, options, ctx),
    ];
  });
}

/** The associations of one level in their configured order. */
function ordered(links, positionKey) {
  return [...(links ?? [])].sort((a, b) => Number(a[positionKey] ?? 0) - Number(b[positionKey] ?? 0));
}

function rubricProperties(rubric, ctx) {
  const row = properties(ctx);
  const method = calculationOptions(rubric.calculation).find((m) => m.value === rubric.calculation);
  const calculation = method?.labelKey ? ctx.t(method.labelKey) : rubric.calculation;
  const withDefault = usesDefaultPoints(rubric.calculation) || isSet(rubric.defaultPoints);
  return [
    ...commonProperties(rubric, ctx),
    row.points("minPoints", rubric.minPoints),
    row.points("maxPoints", rubric.maxPoints),
    row.text("calculation", calculation),
    ...(withDefault ? [row.points("defaultPoints", rubric.defaultPoints)] : []),
    row.text("isBonus", ctx.t(`${PREFIX}.overview.${rubric.isBonus ? "yes" : "no"}`)),
    row.settings(rubric.settings),
    row.date("createdAt", rubric.createdAt),
  ];
}

function rubricNode(key, rubric, ctx) {
  return entityNode(key, "rubric", rubric, ctx, (entity) => {
    const criteria = ordered(entity.criteria, "criterionPositionInRubric")
      .map((link, index) => criterionNode(`${key}/criteria/${link.id ?? `i${index}`}`, link.criterion, ctx));
    return [
      detailsNode(key, ctx.t(`${PREFIX}.overview.rubricDetails`), rubricProperties(entity, ctx)),
      folder(key, "criteria", `${PREFIX}.fields.criteria`, `${PREFIX}.overview.noCriteria`, criteria, ctx),
    ];
  });
}

function assessmentNode(key, assessment, ctx) {
  const row = properties(ctx);
  const rubrics = ordered(assessment.rubrics, "rubricPositionInAssessment")
    .map((link, index) => rubricNode(`${key}/rubrics/${link.id ?? `i${index}`}`, link.rubric, ctx));
  return node(key, "assessment", localized(assessment.name, ctx.locale) || ctx.t(`${PREFIX}.overview.unnamed`), {
    version: `v${assessment.versionNumber}`,
    children: [
      detailsNode(key, ctx.t(`${PREFIX}.overview.assessmentDetails`), [
        ...commonProperties(assessment, ctx),
        row.date("createdAt", assessment.createdAt),
      ]),
      folder(key, "rubrics", `${PREFIX}.fields.rubrics`, `${PREFIX}.overview.noRubrics`, rubrics, ctx),
    ],
  });
}

const ROOT_BUILDERS = { assessment: assessmentNode, rubric: rubricNode, criterion: criterionNode };

/**
 * @param {"assessment"|"rubric"|"criterion"} kind - What the root of the tree is
 * @param {Object} entity - Answer of `<kind>Get`
 * @param {{t: function(string, Object=): string, locale: string}} ctx - Translate function and interface language
 * @returns {Object} root node
 */
export function buildOverviewTree(kind, entity, ctx) {
  return ROOT_BUILDERS[kind](ROOT_KEY, entity, ctx);
}

/** Keys that are open when the overview is shown: the root and its collections (not the entities inside them). */
export function initiallyExpanded(root) {
  return [root.key, ...root.children.filter((child) => child.type === "folder").map((child) => child.key)];
}

/** Whether a node can be opened (it has child nodes, text content, or is an empty collection). */
export function isExpandable(treeNode) {
  return treeNode.children.length > 0 || treeNode.details !== null || treeNode.count !== null;
}

/** Keys of every node that can be opened. */
export function expandableKeys(root) {
  return [...(isExpandable(root) ? [root.key] : []), ...root.children.flatMap(expandableKeys)];
}

/**
 * The nodes that are on screen, top to bottom, with the key of their parent (for the keyboard).
 *
 * @param {Object} root
 * @param {Object<string, boolean>} expanded - Open keys
 * @returns {Array<{node: Object, parentKey: string|null}>}
 */
export function visibleNodes(root, expanded, parentKey = null) {
  const children = expanded[root.key] ? root.children.flatMap((child) => visibleNodes(child, expanded, root.key)) : [];
  return [{ node: root, parentKey }, ...children];
}
