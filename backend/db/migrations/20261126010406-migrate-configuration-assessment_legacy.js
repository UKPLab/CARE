'use strict';

/**
 * One-time migration of the legacy assessment configurations (`configuration`, type 0, JSON content) into versioned
 * assessments, and of every stored reference to them. Everything runs in one transaction; every configuration and
 * every rewritten row is recorded in `assessment_legacy_mapping` (unique per row, so nothing is migrated twice).
 *
 * Per configuration (1:1, nothing is merged across configurations):
 * - each legacy criterion becomes version 1 of a new criterion group with its scoring options, each legacy rubric
 *   version 1 of a new rubric group, the configuration version 1 of a new assessment group; order is kept.
 * - texts are stored under the configuration's language: `content.language` (en, de or fr) when given, otherwise
 *   the language detected from function words in all its texts (clear majority required). The legacy content has
 *   one language and no translations; nothing is translated.
 * - fields without a column are kept: criterion `code`, `function`, `subjective`, `expertLevel` and other scalar
 *   fields go to the criterion `settings`, rubric `code` and other scalar fields to the rubric `settings`; anything
 *   else (top-level `type`, `version`, option extras, non-scalar values) is listed in the mapping `details`.
 * - nothing referenced stays legacy: the migration stops, changing nothing, and lists each blocker when a
 *   referenced configuration is malformed (no rubric list, a rubric or criterion without a name, a non-numeric
 *   number, minimum above maximum), when a configuration's language cannot be determined (add `"language"` to its
 *   content), or when a reference cannot be rewritten (a mapping that mixes assessment and other configurations).
 *   Fix the data and run it again. Steps of an older format that embed a legacy content but no configuration id are
 *   not assessment steps (nothing grades with them) and are left as they are.
 * - malformed configurations that nothing references, and deleted ones that nothing references, are skipped and
 *   recorded. Ambiguities (repeated criterion names, options outside the bounds, unknown calculations) are migrated
 *   as they are and recorded as warnings.
 *
 * References (the original JSON is kept in `original`):
 * - `study_step`: `settings.configurationId` or a top-level `configurationId` becomes `settings.assessmentId`; AI /
 *   NLP inputs `{type: "configuration", configurationId}` become `{type: "assessmentVersion", assessmentId, table:
 *   "assessment"}`. The copy of the picker definitions in a step's `settings.fields` is left as it is: the settings
 *   dialog reads the pickers from `workflow_step` (updated by 20261125234037).
 * - `trigger`, `trigger_action`, `trigger_queue`: the same input shapes, and `{table: "configuration", fileIds}`
 *   whose ids are all migrated configurations (mappings of other configuration types stay untouched).
 * - `document_data` `assessment_result` of migrated steps: each criterion name becomes the occurrence key(s)
 *   `<assessment_rubric id>:<rubric_criterion id>` of that name; a name used twice is copied to each occurrence,
 *   which is how the legacy calculator scored it, so totals do not change. Unknown names are kept as they are.
 *   AI and NLP result rows are not rewritten (raw service output, matched by unique name when read).
 *
 * The legacy `configuration` rows are not changed. The rollback restores every recorded row, refusing rows changed
 * since, and removes the created versions, refusing when they have newer versions or other users.
 *
 * @author Eyad Mohamed
 */

const CRITERION_COLUMNS = ['name', 'description', 'minPoints', 'maxPoints', 'scoring'];
const RUBRIC_COLUMNS = ['name', 'description', 'criteria', 'minPoints', 'maxPoints', 'calculation', 'defaultPoints', 'isBonus'];
const ASSESSMENT_COLUMNS = ['name', 'description', 'rubrics', 'language'];
const LANGUAGES = ['en', 'de', 'fr'];
const HOLDERS = ['trigger', 'trigger_action', 'trigger_queue'];

/** frequent function words; a language is detected only with a clear majority */
const FUNCTION_WORDS = {
    en: ['the', 'and', 'is', 'not', 'with', 'an', 'for', 'of', 'to', 'in', 'are', 'be', 'or', 'no', 'by', 'on', 'as', 'it', 'this', 'that', 'from', 'only', 'how'],
    de: ['der', 'die', 'das', 'und', 'ist', 'nicht', 'mit', 'ein', 'eine', 'für', 'von', 'zu', 'im', 'den', 'auf', 'sind', 'wird', 'oder', 'keine', 'des', 'dem', 'auch', 'bei', 'sich', 'werden', 'wie', 'nur'],
    fr: ['le', 'la', 'les', 'et', 'est', 'pas', 'avec', 'un', 'une', 'pour', 'du', 'des', 'dans', 'sont', 'ou', 'aucun', 'sur', 'par', 'au', 'aux', 'que', 'qui'],
};
const CALCULATIONS = ['sum', 'max', 'min'];

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isScalar = (value) => ['string', 'number', 'boolean'].includes(typeof value);
const text = (value, language) => (typeof value === 'string' && value.trim() !== '' ? {[language]: value} : {});
const positiveId = (value) => (Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : null);

/** null for absent, a finite number, or NaN for anything unusable */
function number(value) {
    if (value === null || value === undefined || value === '') return null;
    const parsed = typeof value === 'number' ? value : (typeof value === 'string' ? Number(value) : NaN);
    return Number.isFinite(parsed) ? parsed : NaN;
}

/**
 * Checks one legacy content and splits its fields.
 * @returns {{errors: string[], warnings: string[], unsupported: Object[]}}
 */
function inspect(content) {
    const errors = [];
    const warnings = [];
    const unsupported = [];
    if (!isObject(content) || !Array.isArray(content.rubrics)) {
        return {errors: ['content has no rubric list'], warnings, unsupported};
    }
    Object.keys(content).filter((key) => !ASSESSMENT_COLUMNS.includes(key))
        .forEach((key) => unsupported.push({path: key, value: content[key]}));
    if (typeof content.name !== 'string' || !content.name.trim()) warnings.push('configuration has no name in its content; the configuration name is used');
    const names = {};
    content.rubrics.forEach((rubric, r) => {
        const at = `rubrics[${r}]`;
        if (!isObject(rubric) || typeof rubric.name !== 'string' || !rubric.name.trim()) {
            errors.push(`${at} has no name`);
            return;
        }
        const [min, max] = [number(rubric.minPoints), number(rubric.maxPoints)];
        [['minPoints', min], ['maxPoints', max], ['defaultPoints', number(rubric.defaultPoints)]]
            .forEach(([field, value]) => Number.isNaN(value) && errors.push(`${at}.${field} is not a number`));
        if (min !== null && max !== null && min > max) errors.push(`${at} minPoints is above maxPoints`);
        if (rubric.calculation !== undefined && !CALCULATIONS.includes(rubric.calculation)) warnings.push(`${at}.calculation "${rubric.calculation}" is unknown`);
        if (!Array.isArray(rubric.criteria)) {
            errors.push(`${at} has no criterion list`);
            return;
        }
        rubric.criteria.forEach((criterion, c) => {
            const cat = `${at}.criteria[${c}]`;
            if (!isObject(criterion) || typeof criterion.name !== 'string' || !criterion.name.trim()) {
                errors.push(`${cat} has no name`);
                return;
            }
            names[criterion.name] = (names[criterion.name] || 0) + 1;
            const [cmin, cmax] = [number(criterion.minPoints), number(criterion.maxPoints)];
            [['minPoints', cmin], ['maxPoints', cmax]].forEach(([field, value]) => Number.isNaN(value) && errors.push(`${cat}.${field} is not a number`));
            if (cmin !== null && cmax !== null && cmin > cmax) errors.push(`${cat} minPoints is above maxPoints`);
            Object.keys(criterion).filter((key) => !CRITERION_COLUMNS.includes(key) && !isScalar(criterion[key]))
                .forEach((key) => unsupported.push({path: `${cat}.${key}`, value: criterion[key]}));
            (Array.isArray(criterion.scoring) ? criterion.scoring : []).forEach((option, o) => {
                const points = number(option?.points);
                if (points === null || Number.isNaN(points)) {
                    errors.push(`${cat}.scoring[${o}].points is not a number`);
                    return;
                }
                if ((cmin !== null && points < cmin) || (cmax !== null && points > cmax)) warnings.push(`${cat}.scoring[${o}] (${points} points) is outside the criterion bounds`);
                Object.keys(option).filter((key) => !['points', 'description'].includes(key))
                    .forEach((key) => unsupported.push({path: `${cat}.scoring[${o}].${key}`, value: option[key]}));
            });
            if (criterion.scoring !== undefined && !Array.isArray(criterion.scoring)) errors.push(`${cat}.scoring is not a list`);
        });
        Object.keys(rubric).filter((key) => !RUBRIC_COLUMNS.includes(key) && !isScalar(rubric[key]))
            .forEach((key) => unsupported.push({path: `${at}.${key}`, value: rubric[key]}));
    });
    Object.entries(names).filter(([, count]) => count > 1)
        .forEach(([name, count]) => warnings.push(`criterion name "${name}" occurs ${count} times; stored results of that name are copied to each occurrence`));
    return {errors, warnings, unsupported};
}

/**
 * The language of a legacy content: `content.language` when it is a content language, otherwise the language whose
 * function words occur at least 5 times and at least twice as often as those of any other language.
 * @returns {{language: string|null, counts: Object<string, number>}}
 */
function contentLanguage(content) {
    if (LANGUAGES.includes(content.language)) return {language: content.language, counts: {}};
    const texts = [];
    const collect = (node) => {
        if (typeof node === 'string') texts.push(node);
        else if (Array.isArray(node)) node.forEach(collect);
        else if (isObject(node)) ['name', 'description', 'rubrics', 'criteria', 'scoring'].forEach((key) => collect(node[key]));
    };
    collect(content);
    const words = texts.join(' ').toLowerCase().match(/\p{L}+/gu) || [];
    const counts = Object.fromEntries(LANGUAGES.map((language) => [language, words.filter((word) => FUNCTION_WORDS[language].includes(word)).length]));
    const [first, second] = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    return {language: first[1] >= 5 && first[1] >= 2 * second[1] ? first[0] : null, counts};
}

/** ids of the configurations an input mapping refers to: `{type: "configuration", configurationId}` or `{table: "configuration", fileIds}` */
function configurationReferences(value, into = new Set()) {
    if (Array.isArray(value)) value.forEach((child) => configurationReferences(child, into));
    if (!isObject(value)) return into;
    if (value.type === 'configuration' && positiveId(value.configurationId)) into.add(positiveId(value.configurationId));
    if (value.table === 'configuration' && Array.isArray(value.fileIds)) value.fileIds.map(positiveId).filter(Boolean).forEach((id) => into.add(id));
    Object.values(value).forEach((child) => configurationReferences(child, into));
    return into;
}

/** scalar fields without a column, as settings */
const settingsOf = (source, columns) => Object.fromEntries(Object.entries(source)
    .filter(([key, value]) => !columns.includes(key) && isScalar(value)));

/**
 * Rewrites the configuration references inside any JSON value. `assessmentIds` maps configuration id -> assessment id.
 * @returns {{value: *, changed: boolean}}
 */
function rewriteInputs(value, assessmentIds) {
    let changed = false;
    const walk = (node) => {
        if (Array.isArray(node)) return node.map(walk);
        if (!isObject(node)) return node;
        let next = Object.fromEntries(Object.entries(node).map(([key, child]) => [key, walk(child)]));
        const configurationId = positiveId(next.configurationId);
        if (next.type === 'configuration' && configurationId && assessmentIds.has(configurationId)) {
            const {configurationId: _legacy, ...rest} = next;
            next = {...rest, type: 'assessmentVersion', table: 'assessment', assessmentId: assessmentIds.get(configurationId)};
            // a saved input-map source is matched by its `value` (see settingSources.assessmentVersionInputSources)
            if (typeof next.value === 'string' && next.value.startsWith('config_')) next.value = `assessment_version_${next.assessmentId}`;
            changed = true;
        }
        if (next.table === 'configuration' && Array.isArray(next.fileIds) && next.fileIds.length
            && next.fileIds.every((id) => assessmentIds.has(positiveId(id)))) {
            next = {...next, table: 'assessment', fileIds: next.fileIds.map((id) => assessmentIds.get(positiveId(id)))};
            changed = true;
        }
        return next;
    };
    return {value: walk(value), changed};
}

/** occurrence keys of every criterion name: {name: ["<assessment_rubric id>:<rubric_criterion id>", ...]} */
function rewriteResult(value, keysByName) {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    if (!isObject(parsed)) throw new Error('result is not an object');
    const unknown = [];
    const next = {};
    for (const [name, state] of Object.entries(parsed)) {
        const keys = keysByName[name];
        if (!keys) {
            unknown.push(name);
            next[name] = state;
            continue;
        }
        keys.forEach((key) => { next[key] = state; });
    }
    return {value: typeof value === 'string' ? JSON.stringify(next) : next, unknown};
}

module.exports = {
    async up(queryInterface) {
        const {sequelize} = queryInterface;
        await sequelize.transaction(async (transaction) => {
            const query = async (sql, replacements = {}) => (await sequelize.query(sql, {replacements, transaction}))[0];
            const insert = async (sql, replacements) => (await query(`${sql} RETURNING id`, replacements))[0].id;
            const record = (entity, entityId, configurationId, assessmentId, status, original, details) => query(
                `INSERT INTO assessment_legacy_mapping (entity, "entityId", "configurationId", "assessmentId", status, original, details)
                 VALUES (:entity, :entityId, :configurationId, :assessmentId, :status, CAST(:original AS jsonb), CAST(:details AS jsonb))`,
                {entity, entityId, configurationId, assessmentId, status, original: original === null ? null : JSON.stringify(original), details: JSON.stringify(details)});

            const done = new Set((await query("SELECT \"entityId\" FROM assessment_legacy_mapping WHERE entity = 'configuration'")).map((row) => row.entityId));
            const steps = await query('SELECT id, configuration FROM study_step ORDER BY id');
            const stepConfigurationId = (configuration) => positiveId(configuration?.settings?.configurationId ?? configuration?.configurationId);
            const holderRows = {};
            for (const table of HOLDERS) {
                holderRows[table] = await query(`SELECT id, configuration FROM "${table}" WHERE configuration IS NOT NULL ORDER BY id`);
            }
            const referenced = new Set(steps.map((step) => stepConfigurationId(step.configuration)).filter(Boolean));
            [...steps, ...Object.values(holderRows).flat()].forEach((row) => configurationReferences(row.configuration, referenced));
            const blockers = [];

            // 1. configurations -> versions
            const assessmentIds = new Map();
            const keysByConfiguration = new Map();
            const configurations = await query('SELECT id, name, content, deleted FROM configuration WHERE type = 0 ORDER BY id');
            for (const configuration of configurations) {
                if (done.has(configuration.id)) continue;
                let content = configuration.content;
                if (typeof content === 'string') {
                    try { content = JSON.parse(content); } catch (e) { content = null; }
                }
                if (configuration.deleted && !referenced.has(configuration.id)) {
                    await record('configuration', configuration.id, configuration.id, null, 'skipped', null, {reasons: ['deleted and not referenced']});
                    continue;
                }
                const {errors, warnings, unsupported} = inspect(content);
                if (errors.length && referenced.has(configuration.id)) {
                    blockers.push(`configuration ${configuration.id} "${configuration.name}" is malformed and still referenced: ${errors.join('; ')}`);
                    continue;
                }
                if (errors.length) {
                    await record('configuration', configuration.id, configuration.id, null, 'skipped', null, {reasons: errors, warnings});
                    continue;
                }
                const {language, counts} = contentLanguage(content);
                if (!language) {
                    blockers.push(`configuration ${configuration.id} "${configuration.name}": its language cannot be determined (function words ${JSON.stringify(counts)}); add "language": "en", "de" or "fr" to its content`);
                    continue;
                }
                const say = (value) => text(value, language);
                const keysByName = {};
                const rubricLinks = [];
                for (const rubric of content.rubrics) {
                    const criterionIds = [];
                    for (const criterion of rubric.criteria) {
                        const criterionId = await insert(
                            `INSERT INTO criterion ("versionNumber", name, description, "minPoints", "maxPoints", settings)
                             VALUES (1, CAST(:name AS jsonb), CAST(:description AS jsonb), :min, :max, CAST(:settings AS jsonb))`,
                            {name: JSON.stringify(say(criterion.name)), description: JSON.stringify(say(criterion.description)),
                                min: number(criterion.minPoints), max: number(criterion.maxPoints),
                                settings: JSON.stringify(settingsOf(criterion, CRITERION_COLUMNS))});
                        for (const option of criterion.scoring || []) {
                            await query(
                                `INSERT INTO criterion_scoring_option ("criterionId", points, description)
                                 VALUES (:criterionId, :points, CAST(:description AS jsonb))`,
                                {criterionId, points: number(option.points), description: JSON.stringify(say(option.description))});
                        }
                        criterionIds.push([criterion.name, criterionId]);
                    }
                    const rubricId = await insert(
                        `INSERT INTO rubric ("versionNumber", name, description, "minPoints", "maxPoints", calculation, "defaultPoints", "isBonus", settings)
                         VALUES (1, CAST(:name AS jsonb), CAST(:description AS jsonb), :min, :max, :calculation, :defaultPoints, :isBonus, CAST(:settings AS jsonb))`,
                        {name: JSON.stringify(say(rubric.name)), description: JSON.stringify(say(rubric.description)),
                            min: number(rubric.minPoints), max: number(rubric.maxPoints), calculation: rubric.calculation ?? null,
                            defaultPoints: number(rubric.defaultPoints), isBonus: rubric.isBonus === true,
                            settings: JSON.stringify(settingsOf(rubric, RUBRIC_COLUMNS))});
                    const links = [];
                    for (const [position, [name, criterionId]] of criterionIds.entries()) {
                        const linkId = await insert(
                            `INSERT INTO rubric_criterion ("rubricId", "criterionId", "criterionPositionInRubric") VALUES (:rubricId, :criterionId, :position)`,
                            {rubricId, criterionId, position: position + 1});
                        links.push([name, linkId]);
                    }
                    rubricLinks.push([rubricId, links]);
                }
                const assessmentName = typeof content.name === 'string' && content.name.trim() ? content.name : configuration.name;
                const assessmentId = await insert(
                    `INSERT INTO assessment ("versionNumber", name, description) VALUES (1, CAST(:name AS jsonb), CAST(:description AS jsonb))`,
                    {name: JSON.stringify(say(assessmentName)), description: JSON.stringify(say(content.description))});
                for (const [position, [rubricId, links]] of rubricLinks.entries()) {
                    const associationId = await insert(
                        `INSERT INTO assessment_rubric ("assessmentId", "rubricId", "rubricPositionInAssessment") VALUES (:assessmentId, :rubricId, :position)`,
                        {assessmentId, rubricId, position: position + 1});
                    links.forEach(([name, linkId]) => {
                        keysByName[name] = [...(keysByName[name] || []), `${associationId}:${linkId}`];
                    });
                }
                assessmentIds.set(configuration.id, assessmentId);
                keysByConfiguration.set(configuration.id, keysByName);
                await record('configuration', configuration.id, configuration.id, assessmentId, 'migrated', null, {keysByName, language, languageCounts: counts, warnings, unsupported});
            }
            if (blockers.length) {
                throw new Error(`The legacy assessment migration changed nothing; fix these first:\n- ${blockers.join('\n- ')}`);
            }
            // configurations migrated earlier keep their mapping for the references below
            for (const row of await query("SELECT \"configurationId\", \"assessmentId\", details FROM assessment_legacy_mapping WHERE entity = 'configuration' AND status = 'migrated'")) {
                if (!assessmentIds.has(row.configurationId)) {
                    assessmentIds.set(row.configurationId, row.assessmentId);
                    keysByConfiguration.set(row.configurationId, row.details.keysByName || {});
                }
            }

            const recorded = async (entity) => new Set((await query('SELECT "entityId" FROM assessment_legacy_mapping WHERE entity = :entity', {entity})).map((row) => row.entityId));

            // 2. study steps (and their AI / NLP inputs)
            const doneSteps = await recorded('study_step');
            const migratedSteps = new Map();
            for (const step of steps) {
                if (doneSteps.has(step.id)) continue;
                const configurationId = stepConfigurationId(step.configuration);
                let configuration = step.configuration;
                let changed = false;
                let target = null;
                if (configurationId && assessmentIds.has(configurationId)) {
                    target = configurationId;
                    const {configurationId: _top, ...rest} = configuration;
                    const {configurationId: _setting, ...settings} = rest.settings || {};
                    configuration = {...rest, settings: {...settings, assessmentId: assessmentIds.get(configurationId)}};
                    changed = true;
                }
                const inputs = rewriteInputs(configuration, assessmentIds);
                if (!changed && !inputs.changed) continue;
                await query('UPDATE study_step SET configuration = CAST(:configuration AS jsonb), "updatedAt" = now() WHERE id = :id',
                    {configuration: JSON.stringify(inputs.value), id: step.id});
                await record('study_step', step.id, target || 0, target ? assessmentIds.get(target) : null, 'migrated', step.configuration,
                    {written: inputs.value, inputsRewritten: inputs.changed});
                if (target) migratedSteps.set(step.id, target);
            }

            // 3. stored results of the migrated steps
            const doneData = await recorded('document_data');
            if (migratedSteps.size) {
                const rows = await query(
                    `SELECT id, "studyStepId", value FROM document_data WHERE key = 'assessment_result' AND "studyStepId" IN (:stepIds) ORDER BY id`,
                    {stepIds: [...migratedSteps.keys()]});
                for (const row of rows) {
                    if (doneData.has(row.id)) continue;
                    const configurationId = migratedSteps.get(row.studyStepId);
                    let result;
                    try {
                        result = rewriteResult(row.value, keysByConfiguration.get(configurationId));
                    } catch (e) {
                        await record('document_data', row.id, configurationId, assessmentIds.get(configurationId), 'skipped', row.value, {reasons: [e.message]});
                        continue;
                    }
                    await query('UPDATE document_data SET value = CAST(:value AS jsonb), "updatedAt" = now() WHERE id = :id',
                        {value: JSON.stringify(result.value), id: row.id});
                    await record('document_data', row.id, configurationId, assessmentIds.get(configurationId), 'migrated', row.value,
                        {written: result.value, unknownNames: result.unknown});
                }
            }

            // 4. trigger mappings
            for (const table of HOLDERS) {
                const doneRows = await recorded(table);
                for (const row of holderRows[table]) {
                    if (doneRows.has(row.id)) continue;
                    const inputs = rewriteInputs(row.configuration, assessmentIds);
                    if (!inputs.changed) continue;
                    await query(`UPDATE "${table}" SET configuration = CAST(:configuration AS jsonb), "updatedAt" = now() WHERE id = :id`,
                        {configuration: JSON.stringify(inputs.value), id: row.id});
                    await record(table, row.id, 0, null, 'migrated', row.configuration, {written: inputs.value});
                }
            }

            // 5. nothing may still use a legacy assessment configuration
            const legacyIds = new Set((await query('SELECT id FROM configuration WHERE type = 0')).map((row) => row.id));
            const left = [];
            for (const step of await query('SELECT id, configuration FROM study_step ORDER BY id')) {
                const configurationId = stepConfigurationId(step.configuration);
                if (configurationId && legacyIds.has(configurationId)) left.push(`study_step ${step.id} uses configuration ${configurationId}`);
                [...configurationReferences(step.configuration)].filter((id) => legacyIds.has(id))
                    .forEach((id) => left.push(`study_step ${step.id} maps configuration ${id} together with other configurations`));
            }
            for (const table of HOLDERS) {
                for (const row of await query(`SELECT id, configuration FROM "${table}" WHERE configuration IS NOT NULL ORDER BY id`)) {
                    [...configurationReferences(row.configuration)].filter((id) => legacyIds.has(id))
                        .forEach((id) => left.push(`${table} ${row.id} maps configuration ${id} together with other configurations`));
                }
            }
            if (left.length) {
                throw new Error(`The legacy assessment migration changed nothing; these references cannot be migrated:\n- ${left.join('\n- ')}`);
            }
        });
    },

    async down(queryInterface) {
        const {sequelize} = queryInterface;
        await sequelize.transaction(async (transaction) => {
            const query = async (sql, replacements = {}) => (await sequelize.query(sql, {replacements, transaction}))[0];
            const same = (a, b) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));

            // 1. restore the holders, refusing rows changed since the migration
            const rows = await query("SELECT * FROM assessment_legacy_mapping WHERE entity <> 'configuration' AND status = 'migrated' ORDER BY id DESC");
            const columns = {study_step: 'configuration', trigger: 'configuration', trigger_action: 'configuration', trigger_queue: 'configuration', document_data: 'value'};
            const changed = [];
            for (const row of rows) {
                const [current] = await query(`SELECT "${columns[row.entity]}" AS value FROM "${row.entity}" WHERE id = :id`, {id: row.entityId});
                if (current && !same(current.value, row.details.written)) changed.push(`${row.entity} #${row.entityId}`);
            }
            if (changed.length) {
                throw new Error(`Cannot roll back the legacy assessment migration: changed since: ${changed.join(', ')}`);
            }
            for (const row of rows) {
                await query(`UPDATE "${row.entity}" SET "${columns[row.entity]}" = CAST(:original AS jsonb), "updatedAt" = now() WHERE id = :id`,
                    {original: JSON.stringify(row.original), id: row.entityId});
            }

            // 2. remove the created versions, refusing when they were built upon
            const created = (await query("SELECT \"assessmentId\" FROM assessment_legacy_mapping WHERE entity = 'configuration' AND status = 'migrated'"))
                .map((row) => row.assessmentId);
            if (created.length) {
                const rubricIds = (await query('SELECT DISTINCT "rubricId" FROM assessment_rubric WHERE "assessmentId" IN (:created)', {created})).map((row) => row.rubricId);
                const criterionIds = rubricIds.length
                    ? (await query('SELECT DISTINCT "criterionId" FROM rubric_criterion WHERE "rubricId" IN (:rubricIds)', {rubricIds})).map((row) => row.criterionId)
                    : [];
                const blockers = await query(
                    `SELECT 'assessment version ' || id AS what FROM assessment WHERE "previousAssessmentVersionId" IN (:created) AND id NOT IN (:created)
                     UNION ALL SELECT 'assessment ' || "assessmentId" || ' uses a migrated rubric' FROM assessment_rubric WHERE "rubricId" IN (:rubricIds) AND "assessmentId" NOT IN (:created)
                     UNION ALL SELECT 'rubric ' || "rubricId" || ' uses a migrated criterion' FROM rubric_criterion WHERE "criterionId" IN (:criterionIds) AND "rubricId" NOT IN (:rubricIds)
                     UNION ALL SELECT 'newer version of rubric group ' || r."rubricGroupId" FROM rubric r WHERE r."rubricGroupId" IN (SELECT "rubricGroupId" FROM rubric WHERE id IN (:rubricIds)) AND r.id NOT IN (:rubricIds)
                     UNION ALL SELECT 'newer version of criterion group ' || c."criterionGroupId" FROM criterion c WHERE c."criterionGroupId" IN (SELECT "criterionGroupId" FROM criterion WHERE id IN (:criterionIds)) AND c.id NOT IN (:criterionIds)
                     UNION ALL SELECT 'newer version of assessment group ' || a."assessmentGroupId" FROM assessment a WHERE a."assessmentGroupId" IN (SELECT "assessmentGroupId" FROM assessment WHERE id IN (:created)) AND a.id NOT IN (:created)`,
                    {created, rubricIds: rubricIds.length ? rubricIds : [0], criterionIds: criterionIds.length ? criterionIds : [0]});
                if (blockers.length) {
                    throw new Error(`Cannot roll back the legacy assessment migration: the migrated versions are in use: ${blockers.map((row) => row.what).join(', ')}`);
                }
                await query('DELETE FROM assessment WHERE id IN (:created)', {created});
                if (rubricIds.length) await query('DELETE FROM rubric WHERE id IN (:rubricIds)', {rubricIds});
                if (criterionIds.length) await query('DELETE FROM criterion WHERE id IN (:criterionIds)', {criterionIds});
            }
            await query('DELETE FROM assessment_legacy_mapping');
        });
    },
};

/** JSON with sorted object keys, for comparisons that ignore key order (jsonb reorders keys) */
function sortKeys(value) {
    if (typeof value === 'string') {
        try { return sortKeys(JSON.parse(value)); } catch (e) { return value; }
    }
    if (Array.isArray(value)) return value.map(sortKeys);
    if (isObject(value)) return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeys(value[key])]));
    return value;
}
