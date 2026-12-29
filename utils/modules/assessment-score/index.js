/**
 * Identity of a criterion in scores and assessment states: its occurrence `key` when the configuration has one
 * (versioned assessments: "<assessment_rubric id>:<rubric_criterion id>", unique even when a criterion or a rubric
 * occurs more than once), otherwise its name (legacy configurations, unchanged behaviour).
 *
 * @param {Object} criterion
 * @returns {string}
 */
function criterionKey(criterion) {
    return (criterion && (criterion.key || criterion.name)) || "";
}

/**
 * Shared assessment score calculation for CARE frontend and backend.
 *
 * Bonus rubrics add their score to the achieved points but not their maximum to the total maximum; the achieved
 * points are capped at the total maximum once, after all rubrics, so the order of the rubrics never changes the result.
 *
 * Point bounds: a configured bound is always respected. A missing one is derived from what the calculation can reach
 * with the criteria ("max", Base + Adjustments: defaultPoints plus the criterion sum, never below 0) and is moved to
 * the configured bound where it would contradict it, so a minimum never exceeds its maximum. An empty rubric reaches
 * 0. Of two configured bounds that contradict each other (only possible in old data) the maximum counts.
 *
 * @param {Object} config - Full assessment configuration (with rubrics & criteria)
 * @param {Object} scores - Flat map { [criterionKey]: number } (see criterionKey)
 * @returns {{
 *   total_max_points: number,
 *   total_min_points: number,
 *   achieved_points: number,
 *   rubrics: Object,
 *   warnings: string[]
 * }}
 */
function calculateAssessmentScore(config, scores = {}) {
    const warnings = [];

    const rubrics = Array.isArray(config?.rubrics) ? config.rubrics : [];

    // 1. Collect known criteria
    const knownCriteria = new Set();
    rubrics.forEach((rubric) => {
        (rubric.criteria || []).forEach((crit) => {
            const key = criterionKey(crit);
            if (key) knownCriteria.add(key);
        });
    });

    // 2. Warn about unknown scores
    const scoreKeys = Object.keys(scores);
    const unknownScores = scoreKeys.filter((k) => !knownCriteria.has(k));
    if (unknownScores.length) {
        warnings.push(
            `Scores provided for unknown criteria (ignored): ${unknownScores.sort().join(", ")}`
        );
    }

    let total_max_points = 0;
    let total_min_points = 0;
    let achieved_points = 0;
    const rubricResults = {};

    rubrics.forEach((rubric) => {
        const rubric_name = rubric.name || "";
        const rubric_code = rubric.key || rubric.code || rubric_name;
        const criteria = rubric.criteria || [];
        const calc = rubric.calculation || "sum";

        const crit_scores = [];
        let crit_min_points_sum = 0;
        let crit_max_points_sum = 0;

        // 3. Criterion-level handling
        criteria.forEach((crit) => {
            if (!crit) return;
            const cname = crit.name || "<unnamed>";
            const ckey = criterionKey(crit) || cname;

            const bound = (value) => (value === undefined || value === null ? null : Number(value) || 0);
            let cmin = bound(crit.minPoints);
            let cmax = bound(crit.maxPoints);

            // a missing bound is 0, unless that would contradict the configured one
            if (cmin === null) {
                cmin = Math.min(0, cmax ?? 0);
                warnings.push(
                    `Criterion '${cname}' in rubric '${rubric_name}' has no minPoints, defaulting to ${cmin}.`
                );
            }
            if (cmax === null) {
                cmax = Math.max(0, cmin);
                warnings.push(
                    `Criterion '${cname}' in rubric '${rubric_name}' has no maxPoints, defaulting to ${cmax}.`
                );
            }
            cmin = Math.min(cmin, cmax);

            crit_min_points_sum += cmin;
            crit_max_points_sum += cmax;

            const rawVal =
                Object.prototype.hasOwnProperty.call(scores, ckey) && scores[ckey] != null
                    ? Number(scores[ckey])
                    : 0;

            let clamped = Number.isFinite(rawVal) ? rawVal : 0;
            if (clamped < cmin || clamped > cmax) {
                warnings.push(
                    `Score ${rawVal} for criterion '${cname}' in rubric '${rubric_name}' was clamped to [${cmin}, ${cmax}].`
                );
                if (clamped < cmin) clamped = cmin;
                if (clamped > cmax) clamped = cmax;
            }

            crit_scores.push(clamped);
        });

        // 4. Rubric-level min/max: configured, or derived from what the calculation can reach (see above)
        const base = Number(rubric.defaultPoints) || 0;
        const reachable = (sum) => {
            if (!crit_scores.length) return 0;
            return calc === "max" ? Math.max(0, base + sum) : sum;
        };
        const configured = (value) => (value === undefined || value === null ? null : Number(value) || 0);
        const configuredMin = configured(rubric.minPoints);
        const configuredMax = configured(rubric.maxPoints);

        const rubric_max = configuredMax ?? Math.max(reachable(crit_max_points_sum), configuredMin ?? -Infinity);
        let rubric_min = configuredMin ?? Math.min(reachable(crit_min_points_sum), rubric_max);
        if (rubric_min > rubric_max) {
            warnings.push(
                `Rubric '${rubric_name}' has minPoints ${rubric_min} above maxPoints ${rubric_max}; the maximum counts.`
            );
            rubric_min = rubric_max;
        }
        if (configuredMin === null) {
            warnings.push(
                `Rubric '${rubric_name}' has no minPoints, derived from criteria as ${rubric_min}.`
            );
        }
        if (configuredMax === null) {
            warnings.push(
                `Rubric '${rubric_name}' has no maxPoints, derived from criteria as ${rubric_max}.`
            );
        }

        // 5. Compute rubric raw score according to calculation
        const sumCrit = crit_scores.reduce((acc, v) => acc + v, 0);
        const rubric_raw_score = (() => {
            if (!crit_scores.length) return 0;
            if (calc === "sum") return sumCrit;
            if (calc === "min") return Math.min(sumCrit, rubric_max);
            if (calc === "max") {
                const computed = base + sumCrit;
                return computed < 0 ? 0 : computed;
            }
            warnings.push(
                `Unknown calculation '${calc}' for rubric '${rubric_name}', falling back to 'sum'.`
            );
            return sumCrit;
        })();

        // 6. Clamp rubric score
        let rubric_score = rubric_raw_score;
        if (rubric_score < rubric_min) rubric_score = rubric_min;
        if (rubric_score > rubric_max) rubric_score = rubric_max;

        rubricResults[rubric_code] = {
            name: rubric_name,
            score: rubric_score,
            min: rubric_min,
            max: rubric_max,
            isBonus: rubric.isBonus === true,
        };

        const isBonusRubric = rubric.isBonus === true;

        if (!isBonusRubric) {
            total_max_points += rubric_max;
            total_min_points += rubric_min;
        }
        achieved_points += rubric_score;
    });

    // capped once, after all rubrics: a bonus rubric listed first is not cut to a maximum that is not complete yet
    achieved_points = Math.min(achieved_points, total_max_points);

    return {
        total_max_points,
        total_min_points,
        achieved_points,
        rubrics: rubricResults,
        warnings,
    };
}

/**
 * Converts assessmentState into { criterionName: score }.
 *
 * @param {Object} assessmentState
 * @returns {Object}
 */
function buildScoresFromState(assessmentState = {}) {
    const scores = {};
    Object.entries(assessmentState).forEach(([name, st]) => {
        if (!st || typeof st !== "object") return;
        const raw =
            typeof st.currentScore === "number" ? st.currentScore : Number(st.currentScore);
        scores[name] = Number.isFinite(raw) ? raw : 0;
    });
    return scores;
}

const ASSESSMENT_RESULT_KEY = "assessment_result";
const OCCURRENCE_KEY = /^\d+:\d+$/;

/**
 * Parse a document_data assessment value.
 * Accepts fenced JSON, a double-encoded JSON string, and an `{ output }` wrapper.
 *
 * @param {*} value - Raw document_data.value
 * @returns {*|null}
 */
function parseStoredAssessmentValue(value) {
    let parsed = value;
    if (typeof parsed === "string") {
        const trimmed = parsed.trim();
        const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
        try {
            parsed = JSON.parse(fenced ? fenced[1].trim() : trimmed);
        } catch (_error) {
            return null;
        }
    }
    if (typeof parsed === "string") {
        try {
            parsed = JSON.parse(parsed);
        } catch (_error) {
            return null;
        }
    }
    if (
        parsed &&
        typeof parsed === "object" &&
        !Array.isArray(parsed) &&
        parsed.output != null &&
        parsed.assessment == null
    ) {
        return parseStoredAssessmentValue(parsed.output);
    }
    return parsed;
}

/**
 * True when a stored assessment_result marks any criterion as saved by a grader.
 * A saved score of 0 still counts.
 *
 * @param {*} value - Raw document_data.value
 * @returns {boolean}
 */
function hasSavedCriterion(value) {
    const parsed = parseStoredAssessmentValue(value);
    if (!parsed || typeof parsed !== "object") return false;
    const entries = Array.isArray(parsed) ? parsed : Object.values(parsed);
    return entries.some((item) => item && typeof item === "object" && item.isSaved === true);
}

/**
 * Flatten a stored document_data assessment value into { criterionName: score }.
 * Hook/NLP results are often a list or `{ Clarity: 4 }`, not `{ Clarity: { currentScore } }`.
 *
 * @param {*} value - Raw document_data.value
 * @returns {Object}
 */
function scoresFromStoredValue(value) {
    const parsed = parseStoredAssessmentValue(value);
    if (!parsed || typeof parsed !== "object") return {};

    const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed.assessment)
            ? parsed.assessment
            : Array.isArray(parsed.criteria)
                ? parsed.criteria
                : Array.isArray(parsed.results)
                    ? parsed.results
                    : null;
    if (list) {
        const scores = {};
        list.forEach((item) => {
            if (!item || typeof item !== "object") return;
            // an occurrence key ("<assessment_rubric id>:<rubric_criterion id>") identifies exactly one criterion
            const name = OCCURRENCE_KEY.test(item.key) ? item.key : item.name || item.criterion || item.criterionName || item.title;
            const raw = Number(item.currentScore ?? item.score ?? item.points);
            if (name && Number.isFinite(raw)) scores[name] = raw;
        });
        return scores;
    }

    const fromState = buildScoresFromState(parsed);
    if (Object.keys(fromState).length) return fromState;

    const scores = {};
    Object.entries(parsed).forEach(([name, stored]) => {
        if (typeof stored === "number" && Number.isFinite(stored)) {
            scores[name] = stored;
        }
    });
    return scores;
}

/**
 * Scores given by criterion name (AI services that do not return the occurrence key) moved to the occurrence key of
 * the one criterion with that name, as the grading view matches them. A name used by several criteria stays
 * unmatched. Legacy configurations, keyed by name, are returned unchanged.
 *
 * @param {Object} config - Assessment configuration
 * @param {Object} scores - { [criterionKey or name]: score }
 * @returns {Object}
 */
function scoresByOccurrence(config, scores = {}) {
    const count = criterionNameCounts(config);
    const result = {...scores};
    forEachCriterionName(config, (key, _label, criterion) => {
        if (!criterion.key || key in scores) return;
        const name = criterionNames(criterion).find((candidate) => count[candidate] === 1 && candidate in scores);
        if (name !== undefined) {
            result[key] = scores[name];
            delete result[name];
        }
    });
    return result;
}

/**
 * Prefer a human-saved assessment_result row over hook/NLP rows.
 * The saved row wins when any criterion has isSaved === true, including an all-zero grade.
 * Otherwise the first hook/NLP row with scores is used.
 *
 * @param {Array<{key?: string, value?: *}>} rows - document_data rows for one document
 * @returns {Object} Flat map of criterion name to score
 */
function pickScoresFromGradeRows(rows) {
    let savedScores = {};
    let savedByHuman = false;
    let hookScores = {};
    for (const row of rows || []) {
        if (!row) continue;
        const scores = scoresFromStoredValue(row.value);
        if (!Object.keys(scores).length) continue;
        if (row.key === ASSESSMENT_RESULT_KEY) {
            savedScores = scores;
            savedByHuman = hasSavedCriterion(row.value);
        } else if (!Object.keys(hookScores).length) {
            hookScores = scores;
        }
    }
    if (savedByHuman) return savedScores;
    return Object.keys(hookScores).length ? hookScores : savedScores;
}

/**
 * State of a criterion in the assessment form before anything was entered.
 *
 * @returns {{assessment: string, editedAssessment: string, currentScore: number, isEditing: boolean, isSaved: boolean}}
 */
function defaultCriterionState() {
    return {
        assessment: "",
        editedAssessment: "",
        currentScore: 0,
        isEditing: false,
        isSaved: false,
    };
}

/**
 * Calls fn with the key (see criterionKey), the name and the criterion itself of every criterion of the
 * configuration, in rubric order.
 *
 * @param {Object} config - Assessment configuration (with rubrics & criteria)
 * @param {function(string, string, Object): void} fn
 */
function forEachCriterionName(config, fn) {
    (config?.rubrics || []).forEach((rubric) => {
        (rubric.criteria || []).forEach((criterion) => {
            const key = criterionKey(criterion);
            if (key) fn(key, criterion.name || key, criterion);
        });
    });
}

/** The names an AI answer may use for a criterion: the shown one, and the English one the services receive. */
function criterionNames(criterion) {
    return [...new Set([criterion.name, criterion.promptName].filter(Boolean))];
}

/** @returns {Object<string, number>} how many criteria of the configuration go by each name */
function criterionNameCounts(config) {
    const count = {};
    forEachCriterionName(config, (_key, _name, criterion) => {
        criterionNames(criterion).forEach((name) => {
            count[name] = (count[name] || 0) + 1;
        });
    });
    return count;
}

/**
 * A score proposed by an AI service, made valid for the criterion: a number, within the criterion's point range
 * where it has one. Anything else becomes the lowest possible score.
 *
 * @param {Object} criterion - Configured criterion (minPoints, maxPoints)
 * @param {*} score - Proposed score
 * @returns {number}
 */
function validAiScore(criterion, score) {
    const bound = (value) => (value === null || value === undefined || value === "" ? null : Number(value));
    const min = bound(criterion?.minPoints);
    const max = bound(criterion?.maxPoints);
    const number = typeof score === "number" ? score : (typeof score === "string" && score.trim() !== "" ? Number(score) : NaN);
    if (!Number.isFinite(number)) return Number.isFinite(min) ? min : 0;
    if (Number.isFinite(max) && number > max) return max;
    if (Number.isFinite(min) && number < min) return min;
    return number;
}

/**
 * Adds an empty state for each configured criterion without one.
 *
 * @param {Object} config - Assessment configuration
 * @param {Object} assessmentState - { [criterionName]: criterion state }
 * @returns {Object} A new assessment state
 */
function withDefaultCriterionStates(config, assessmentState = {}) {
    const state = {...assessmentState};
    forEachCriterionName(config, (name) => {
        if (!state[name]) state[name] = defaultCriterionState();
    });
    return state;
}

/**
 * Names (for display) of the configured criteria that are not saved yet.
 *
 * @param {Object} config - Assessment configuration
 * @param {Object} assessmentState - { [criterionKey]: criterion state }
 * @returns {string[]}
 */
function unsavedCriterionNames(config, assessmentState = {}) {
    const names = [];
    forEachCriterionName(config, (key, name) => {
        const state = assessmentState[key];
        if (!state || state.isSaved !== true) names.push(name);
    });
    return names;
}

/**
 * Parses a stored assessment_result value into { [criterionName]: criterion state }; unreadable values give {}.
 *
 * @param {*} raw - Stored value, a JSON string or an object
 * @returns {Object}
 */
function parseSavedAssessment(raw) {
    if (typeof raw === "string" && raw) {
        try {
            return JSON.parse(raw);
        } catch (e) {
            console.error("Failed to parse saved assessment_result JSON", e);
            return {};
        }
    }
    return raw && typeof raw === "object" ? raw : {};
}

/**
 * Converts the result of an AI assessment (NLP skill or AI hook) into criterion states.
 * Accepts a list or `{ assessment: [...] }`, also as JSON, with items in form state
 * (`{ name, assessment, currentScore }`) or as `{ criterion, justification, score }`. Versioned assessments
 * identify a criterion occurrence by `key` (see configurationFromDefinition); an item with only a key is kept.
 *
 * @param {*} value - Stored AI result
 * @returns {Array<Object>|null} Criterion states with their `name` (and `key` when given), null if the value has no list
 */
function normalizeAiAssessment(value) {
    if (!value) return null;

    let list = null;
    if (typeof value === "string") {
        try {
            const parsed = JSON.parse(value);
            if (Array.isArray(parsed)) {
                list = parsed;
            } else if (parsed && Array.isArray(parsed.assessment)) {
                list = parsed.assessment;
            }
        } catch (e) {
            console.error("Failed to parse AI assessment JSON", e);
            return null;
        }
    } else if (Array.isArray(value)) {
        list = value;
    } else if (typeof value === "object" && Array.isArray(value.assessment)) {
        list = value.assessment;
    }
    if (!list) return null;

    return list
        .map((item) => {
            if (!item) return null;
            const key = typeof item.key === "string" && item.key ? {key: item.key} : {};
            if ((item.assessment !== undefined || item.currentScore !== undefined) && (item.name || item.criterion || key.key)) {
                return {name: item.name || item.criterion || key.key, ...item};
            }
            const name = item.criterion || item.name || key.key;
            if (!name) return null;
            return {
                name,
                ...key,
                assessment: item.justification || "",
                editedAssessment: "",
                currentScore: typeof item.score === "number" ? item.score : 0,
            };
        })
        .filter(Boolean);
}

/**
 * Fills the criterion states of the configured criteria from a saved assessment and an AI assessment.
 * Saved answers win; answers taken over from an earlier step and AI answers are shown, but not saved yet.
 * AI scores are bounded to the criterion's point range (see validAiScore); AI answers for unknown criteria are ignored.
 *
 * @param {Object} config - Assessment configuration
 * @param {Object} assessmentState - Current { [criterionName]: criterion state }
 * @param {Object} sources
 * @param {Object} sources.saved - Saved { [criterionName]: criterion state } (see parseSavedAssessment)
 * @param {boolean} sources.fromPreviousStep - The saved answers are those of an earlier step
 * @param {Array<Object>|null} sources.ai - AI criterion states (see normalizeAiAssessment)
 * @returns {Object} A new assessment state
 */
function mergeAssessmentSources(config, assessmentState, {saved = {}, fromPreviousStep = false, ai = null} = {}) {
    // AI answers match a criterion by its occurrence key; by name only when that name occurs once (no collisions)
    const nameCount = criterionNameCounts(config);
    const aiByName = {};
    (ai || []).forEach((item) => {
        if (item && item.key) aiByName[item.key] = item;
    });
    forEachCriterionName(config, (key, _label, criterion) => {
        const byName = (ai || []).find((item) => item && !item.key
            && criterionNames(criterion).includes(item.name) && nameCount[item.name] === 1);
        if (!aiByName[key] && byName) aiByName[key] = byName;
    });

    const state = {...assessmentState};
    forEachCriterionName(config, (name, _label, criterion) => {
        if (saved[name]) {
            state[name] = {
                ...defaultCriterionState(),
                ...saved[name],
                isSaved: fromPreviousStep ? false : saved[name].isSaved === true,
            };
        } else if (aiByName[name]) {
            // AI answers are proposals: the score is made valid for the criterion before it is shown
            const proposal = aiByName[name];
            state[name] = {...defaultCriterionState(), ...proposal, currentScore: validAiScore(criterion, proposal.currentScore), isSaved: false};
        } else {
            state[name] = state[name] || defaultCriterionState();
        }
    });
    return state;
}

/**
 * The part of each criterion state that is stored as assessment_result.
 *
 * @param {Object} assessmentState - { [criterionName]: criterion state }
 * @returns {Object} { [criterionName]: { assessment, editedAssessment, currentScore, isSaved } }
 */
function persistedAssessment(assessmentState = {}) {
    const data = {};
    Object.entries(assessmentState).forEach(([name, state]) => {
        if (!state) return;
        data[name] = {
            assessment: state.assessment,
            editedAssessment: state.editedAssessment || "",
            currentScore: state.currentScore,
            isSaved: state.isSaved === true,
        };
    });
    return data;
}

/**
 * Text of a multilingual value (`{"en": ..., "de": ...}`) for display: the wanted language, else English, else the first
 * language that has text when the stored codes are sorted alphabetically. Empty and blank translations count as
 * missing; a plain string (older data) has no language and is returned as it is. The one fallback rule of the
 * application (backend and frontend).
 *
 * @param {Object|string|null|undefined} value
 * @param {string} [language]
 * @returns {string} never an object; the value is not changed
 */
function localizedText(value, language = "en") {
    const usable = (text) => typeof text === "string" && text.trim() !== "";
    if (!value || typeof value !== "object" || Array.isArray(value)) return usable(value) ? value : "";
    const code = [language, "en", ...Object.keys(value).sort()].find((candidate) => usable(value[candidate]));
    return code === undefined ? "" : value[code];
}

/**
 * Configuration in the shape the score calculator and the study views use, built from a versioned assessment
 * (`assessmentGetDefinition`: rubric links in order, each with its rubric, its criterion links in order and their
 * criteria with scoring options).
 *
 * Every rubric gets the key "r<assessment_rubric id>" and every criterion the occurrence key
 * "<assessment_rubric id>:<rubric_criterion id>", so two occurrences of the same rubric or criterion version never
 * share a result. Names and descriptions are shown in `language` (English fallback); a criterion without bounds takes
 * the lowest and highest points of its scoring options (0 without options); scoring options are sorted by points.
 * The association ids are kept for results, exports and AI requests.
 *
 * @param {Object} definition - Assessment version with `rubrics`
 * @param {string} [language]
 * @returns {{name: string, description: string, assessmentId: number, rubrics: Object[]}}
 */
function configurationFromDefinition(definition, language = "en") {
    const number = (value) => (value === null || value === undefined || value === "" ? null : Number(value));
    const links = [...(definition?.rubrics || [])].sort((a, b) => a.rubricPositionInAssessment - b.rubricPositionInAssessment);
    return {
        name: localizedText(definition?.name, language),
        description: localizedText(definition?.description, language),
        assessmentId: definition?.id,
        rubrics: links.filter((link) => link && link.rubric).map((link) => {
            const rubric = link.rubric;
            const criteria = [...(rubric.criteria || [])]
                .sort((a, b) => a.criterionPositionInRubric - b.criterionPositionInRubric)
                .filter((criterionLink) => criterionLink && criterionLink.criterion)
                .map((criterionLink) => {
                    const criterion = criterionLink.criterion;
                    const scoring = [...(criterion.scoringOptions || [])]
                        .map((option) => ({points: Number(option.points), description: localizedText(option.description, language)}))
                        .sort((a, b) => a.points - b.points);
                    const points = scoring.map((option) => option.points);
                    const configuredMin = number(criterion.minPoints);
                    const configuredMax = number(criterion.maxPoints);
                    const minPoints = configuredMin ?? (points.length ? Math.min(...points) : Math.min(0, configuredMax ?? 0));
                    const maxPoints = configuredMax ?? (points.length ? Math.max(...points) : Math.max(0, configuredMin ?? 0));
                    const name = localizedText(criterion.name, language);
                    // AI services receive the English name, which may differ from the shown one
                    const promptName = localizedText(criterion.name, "en");
                    return {
                        key: `${link.id}:${criterionLink.id}`,
                        name,
                        ...(promptName === name ? {} : {promptName}),
                        description: localizedText(criterion.description, language),
                        minPoints,
                        maxPoints,
                        scoring,
                        settings: criterion.settings || {},
                        assessmentRubricId: link.id,
                        rubricCriterionId: criterionLink.id,
                        criterionId: criterion.id,
                    };
                });
            return {
                key: `r${link.id}`,
                name: localizedText(rubric.name, language),
                description: localizedText(rubric.description, language),
                calculation: rubric.calculation || "sum",
                minPoints: number(rubric.minPoints),
                maxPoints: number(rubric.maxPoints),
                defaultPoints: number(rubric.defaultPoints),
                isBonus: rubric.isBonus === true,
                settings: rubric.settings || {},
                assessmentRubricId: link.id,
                rubricId: rubric.id,
                criteria,
            };
        }),
    };
}

/**
 * Export columns of the criterion scores, in rubric and criterion order. Versioned assessments get one column per
 * criterion occurrence labelled "<rubric>: <criterion>", made unique with the occurrence key where two occurrences
 * would share a label; legacy configurations keep one column per criterion name (the name is the score key).
 *
 * @param {Object} config - Assessment configuration (legacy content or configurationFromDefinition)
 * @returns {{key: string, label: string}[]} score key and column label
 */
function criterionColumns(config) {
    const columns = [];
    (config?.rubrics || []).forEach((rubric) => {
        (rubric?.criteria || []).forEach((criterion) => {
            if (criterion?.key) {
                columns.push({key: criterion.key, label: `${rubric.name}: ${criterion.name}`});
            } else if (criterion?.name && !columns.some((column) => column.key === criterion.name)) {
                columns.push({key: criterion.name, label: criterion.name});
            }
        });
    });
    const counts = {};
    columns.forEach(({label}) => { counts[label] = (counts[label] || 0) + 1; });
    return columns.map(({key, label}) => ({key, label: counts[label] > 1 ? `${label} [${key}]` : label}));
}

module.exports = {
    criterionKey,
    criterionColumns,
    localizedText,
    configurationFromDefinition,
    calculateAssessmentScore,
    buildScoresFromState,
    scoresFromStoredValue,
    pickScoresFromGradeRows,
    scoresByOccurrence,
    defaultCriterionState,
    withDefaultCriterionStates,
    unsavedCriterionNames,
    parseSavedAssessment,
    normalizeAiAssessment,
    validAiScore,
    mergeAssessmentSources,
    persistedAssessment,
};
