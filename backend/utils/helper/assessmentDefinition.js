"use strict";

const TranslatableError = require("../TranslatableError");
const {
    isObject, readMultilingual, readNumber, readSettings, assertPointsRange, localizedText, loadRubrics, toNumber,
} = require("./assessmentVersions.js");

/**
 * Portable JSON definition of one assessment version (export and import of the Assessments tab).
 *
 * Format `care-assessment-definition`, version 1:
 * {
 *   "format": "care-assessment-definition", "formatVersion": 1,
 *   "exportedAt": "<ISO date>", "title": "<English name, informational>",
 *   "assessment": {"name": {...}, "description": {...}, "versionNumber": 3, "rubrics": ["rubric-1", ...]},
 *   "rubrics": [{"ref": "rubric-1", "name": {...}, "description": {...}, "versionNumber": 2, "minPoints": 0, "maxPoints": 10,
 *                "calculation": "sum", "defaultPoints": null, "isBonus": false, "settings": {...},
 *                "criteria": ["criterion-1", ...]}],
 *   "criteria": [{"ref": "criterion-1", "name": {...}, "description": {...}, "versionNumber": 1, "minPoints": null,
 *                 "maxPoints": 3, "settings": {...}, "scoringOptions": [{"points": 1, "description": {...}}]}]
 * }
 * Names and descriptions are multilingual objects (language code → text). Lists are in their order (rubrics of the
 * assessment, criteria of a rubric; scoring options by points). A criterion or rubric version used several times is
 * defined once and referenced by its `ref`, so shared references survive. The file holds no database id, no user,
 * no result: it can be imported into any CARE installation. `versionNumber` and `title` are informational.
 *
 * Import policy: every imported criterion, rubric and assessment starts a NEW group at version 1 (numbers and ids are
 * assigned by the backend); nothing is matched by name and nothing existing is changed. Entries that the assessment
 * does not reach are ignored. The whole file is validated before anything is written, and the caller's transaction
 * makes the creation all-or-nothing.
 */

const FORMAT = "care-assessment-definition";
const FORMAT_VERSION = 1;
const CALCULATIONS = new Set(["sum", "max", "min"]);
const MAX_ENTRIES = 1000;

const invalidAt = (path) => new TranslatableError("errors.assessment.import.invalidField", {path});

/** Runs a field reader and reports its failure at the path of the field in the file. */
function at(path, read) {
    try {
        return read();
    } catch (error) {
        if (error instanceof TranslatableError && error.key?.startsWith("errors.assessment.import.")) {
            throw error;
        }
        throw invalidAt(path);
    }
}

/**
 * The export document of one live assessment version.
 * @param {Object} models Sequelize models
 * @param {number} assessmentId
 * @param {Object} [options] Sequelize options (transaction)
 * @returns {Promise<Object|null>} null when the version does not exist (or is deleted)
 */
async function exportAssessmentDefinition(models, assessmentId, options = {}) {
    const {assessment, assessment_rubric: assessmentRubric} = models;
    const row = await assessment.findOne({where: {id: assessmentId, deleted: false}, transaction: options.transaction});
    if (!row) {
        return null;
    }
    const links = await assessmentRubric.findAll({
        where: {assessmentId, deleted: false}, order: [["rubricPositionInAssessment", "ASC"]], transaction: options.transaction,
    });
    const rubricIds = links.map((link) => link.rubricId);
    const rubrics = rubricIds.length ? await loadRubrics(models, {id: rubricIds}, options) : [];
    const rubricById = new Map(rubrics.map((rubric) => [rubric.id, rubric]));

    const criterionRefs = new Map();
    const criteria = [];
    const criterionRef = (criterion) => {
        if (!criterionRefs.has(criterion.id)) {
            const ref = `criterion-${criterionRefs.size + 1}`;
            criterionRefs.set(criterion.id, ref);
            criteria.push({
                ref,
                name: criterion.name,
                description: criterion.description,
                versionNumber: criterion.versionNumber,
                minPoints: toNumber(criterion.minPoints),
                maxPoints: toNumber(criterion.maxPoints),
                settings: criterion.settings ?? {},
                scoringOptions: (criterion.scoringOptions ?? []).map((option) => ({points: toNumber(option.points), description: option.description})),
            });
        }
        return criterionRefs.get(criterion.id);
    };

    const rubricRefs = new Map();
    const rubricEntries = [];
    const rubricRef = (rubric) => {
        if (!rubricRefs.has(rubric.id)) {
            const ref = `rubric-${rubricRefs.size + 1}`;
            rubricRefs.set(rubric.id, ref);
            rubricEntries.push({
                ref,
                name: rubric.name,
                description: rubric.description,
                versionNumber: rubric.versionNumber,
                minPoints: rubric.minPoints,
                maxPoints: rubric.maxPoints,
                calculation: rubric.calculation,
                defaultPoints: rubric.defaultPoints,
                isBonus: rubric.isBonus,
                settings: rubric.settings ?? {},
                criteria: rubric.criteria.map((link) => criterionRef(link.criterion)),
            });
        }
        return rubricRefs.get(rubric.id);
    };

    const assessmentRubrics = rubricIds.map((id) => rubricRef(rubricById.get(id)));
    return {
        format: FORMAT,
        formatVersion: FORMAT_VERSION,
        exportedAt: new Date().toISOString(),
        title: localizedText(row.name),
        assessment: {name: row.name, description: row.description, versionNumber: row.versionNumber, rubrics: assessmentRubrics},
        rubrics: rubricEntries,
        criteria,
    };
}

/** References of a list, checked against the defined entries; no entry twice in one list. */
function readRefs(value, path, defined) {
    if (!Array.isArray(value) || value.length > MAX_ENTRIES) {
        throw invalidAt(path);
    }
    value.forEach((ref, index) => {
        if (typeof ref !== "string") {
            throw invalidAt(`${path}[${index}]`);
        }
        if (!defined.has(ref)) {
            throw new TranslatableError("errors.assessment.import.missingReference", {ref, path: `${path}[${index}]`});
        }
        if (value.indexOf(ref) !== index) {
            throw new TranslatableError("errors.assessment.import.duplicateReference", {ref, path});
        }
    });
    return value;
}

/** Entries of `criteria` or `rubrics` by their `ref`. */
function indexEntries(list, path, readEntry) {
    if (!Array.isArray(list) || list.length > MAX_ENTRIES) {
        throw invalidAt(path);
    }
    const byRef = new Map();
    list.forEach((entry, index) => {
        const entryPath = `${path}[${index}]`;
        if (!isObject(entry) || typeof entry.ref !== "string" || entry.ref.trim() === "") {
            throw invalidAt(`${entryPath}.ref`);
        }
        if (byRef.has(entry.ref)) {
            throw new TranslatableError("errors.assessment.import.duplicateReference", {ref: entry.ref, path});
        }
        byRef.set(entry.ref, {path: entryPath, raw: entry});
    });
    return byRef;
}

/** Common fields of a criterion or rubric entry. */
function readVersionFields(entry, path) {
    const fields = {
        name: at(`${path}.name`, () => readMultilingual(entry, "name", {required: true})),
        description: at(`${path}.description`, () => readMultilingual(entry, "description", {maxLength: Infinity})),
        minPoints: at(`${path}.minPoints`, () => readNumber(entry, "minPoints")),
        maxPoints: at(`${path}.maxPoints`, () => readNumber(entry, "maxPoints")),
        settings: at(`${path}.settings`, () => readSettings(entry.settings === undefined ? {} : entry.settings)),
    };
    at(`${path}.maxPoints`, () => assertPointsRange(fields.minPoints, fields.maxPoints));
    return fields;
}

/**
 * Validates a whole definition document; nothing is written.
 * @param {*} document parsed JSON
 * @returns {{assessment: Object, rubrics: Map<string, Object>, criteria: Map<string, Object>}} normalised values of the
 *   entries the assessment reaches, keyed by ref
 * @throws {TranslatableError} errors.assessment.import.*
 */
function validateAssessmentDefinition(document) {
    if (!isObject(document) || document.format !== FORMAT || document.formatVersion !== FORMAT_VERSION) {
        throw new TranslatableError("errors.assessment.import.format", {format: FORMAT, version: FORMAT_VERSION});
    }
    if (!isObject(document.assessment)) {
        throw invalidAt("assessment");
    }
    const criterionEntries = indexEntries(document.criteria ?? [], "criteria");
    const rubricEntries = indexEntries(document.rubrics ?? [], "rubrics");

    const assessment = {
        name: at("assessment.name", () => readMultilingual(document.assessment, "name", {required: true})),
        description: at("assessment.description", () => readMultilingual(document.assessment, "description", {maxLength: Infinity})),
        rubrics: readRefs(document.assessment.rubrics ?? [], "assessment.rubrics", rubricEntries),
    };

    const rubrics = new Map();
    const criteria = new Map();
    for (const rubricRef of assessment.rubrics) {
        const {path, raw} = rubricEntries.get(rubricRef);
        const calculation = raw.calculation ?? null;
        if (calculation !== null && !CALCULATIONS.has(calculation)) {
            throw invalidAt(`${path}.calculation`);
        }
        if (raw.isBonus !== undefined && typeof raw.isBonus !== "boolean") {
            throw invalidAt(`${path}.isBonus`);
        }
        rubrics.set(rubricRef, {
            ...readVersionFields(raw, path),
            calculation,
            defaultPoints: at(`${path}.defaultPoints`, () => readNumber(raw, "defaultPoints")),
            isBonus: raw.isBonus ?? false,
            criteria: readRefs(raw.criteria ?? [], `${path}.criteria`, criterionEntries),
        });
        for (const criterionRef of rubrics.get(rubricRef).criteria) {
            if (criteria.has(criterionRef)) {
                continue;
            }
            const entry = criterionEntries.get(criterionRef);
            const fields = readVersionFields(entry.raw, entry.path);
            const rawOptions = entry.raw.scoringOptions ?? [];
            if (!Array.isArray(rawOptions) || rawOptions.length > MAX_ENTRIES) {
                throw invalidAt(`${entry.path}.scoringOptions`);
            }
            const seenPoints = new Set();
            const scoringOptions = rawOptions.map((option, index) => {
                const optionPath = `${entry.path}.scoringOptions[${index}]`;
                if (!isObject(option)) {
                    throw invalidAt(optionPath);
                }
                const points = at(`${optionPath}.points`, () => readNumber(option, "points", true));
                const value = Number(points);
                if ((fields.minPoints !== null && value < Number(fields.minPoints)) || (fields.maxPoints !== null && value > Number(fields.maxPoints))) {
                    throw new TranslatableError("errors.assessment.import.optionOutOfRange", {path: `${optionPath}.points`});
                }
                if (seenPoints.has(value)) {
                    throw new TranslatableError("errors.assessment.import.duplicateOption", {path: `${optionPath}.points`});
                }
                seenPoints.add(value);
                return {points, description: at(`${optionPath}.description`, () => readMultilingual(option, "description", {maxLength: Infinity}))};
            });
            criteria.set(criterionRef, {...fields, scoringOptions});
        }
    }
    return {assessment, rubrics, criteria};
}

/**
 * Creates the validated definition as new groups (version 1 each) in the caller's transaction.
 * @param {Object} models Sequelize models
 * @param {ReturnType<validateAssessmentDefinition>} definition
 * @param {import("sequelize").Transaction} transaction
 * @returns {Promise<number>} id of the new assessment version
 */
async function createAssessmentDefinition(models, definition, transaction) {
    const {criterion, criterion_scoring_option: scoringOption, rubric, rubric_criterion: rubricCriterion,
        assessment, assessment_rubric: assessmentRubric} = models;
    const criterionIds = new Map();
    for (const [ref, {scoringOptions, ...fields}] of definition.criteria) {
        const row = await criterion.create({...fields, versionNumber: 1}, {transaction});
        if (scoringOptions.length) {
            await scoringOption.bulkCreate(scoringOptions.map((option) => ({...option, criterionId: row.id})), {transaction});
        }
        criterionIds.set(ref, row.id);
    }
    const rubricIds = new Map();
    for (const [ref, {criteria, ...fields}] of definition.rubrics) {
        const row = await rubric.create({...fields, versionNumber: 1}, {transaction});
        if (criteria.length) {
            await rubricCriterion.bulkCreate(criteria.map((criterionRef, index) => ({
                rubricId: row.id, criterionId: criterionIds.get(criterionRef), criterionPositionInRubric: index + 1,
            })), {transaction});
        }
        rubricIds.set(ref, row.id);
    }
    const {rubrics, ...fields} = definition.assessment;
    const row = await assessment.create({...fields, versionNumber: 1, previousAssessmentVersionId: null}, {transaction});
    if (rubrics.length) {
        await assessmentRubric.bulkCreate(rubrics.map((rubricRef, index) => ({
            assessmentId: row.id, rubricId: rubricIds.get(rubricRef), rubricPositionInAssessment: index + 1,
        })), {transaction});
    }
    return row.id;
}

module.exports = {FORMAT, FORMAT_VERSION, exportAssessmentDefinition, validateAssessmentDefinition, createAssessmentDefinition};
