"use strict";

const {configurationFromDefinition} = require("assessment-score");
const {positiveInt} = require("./positiveInt.js");
const {loadAssessments} = require("./assessmentVersions.js");

/** Language of assessment texts sent to AI and NLP services: English is the one every text has */
const PROMPT_LANGUAGE = "en";

/**
 * The content of an assessment version as AI and NLP services receive it: the configuration shape of legacy
 * assessment configurations (rubrics with criteria, bounds and scoring), plus the occurrence `key` of every criterion
 * ("<assessment_rubric id>:<rubric_criterion id>") and rubric ("r<assessment_rubric id>"). Answers that name the key
 * are matched to exactly that criterion occurrence (see normalizeAiAssessment / mergeAssessmentSources).
 *
 * @param {Object} models Sequelize models
 * @param {*} assessmentId id of a live assessment version
 * @param {Object} [options] Sequelize options (transaction)
 * @returns {Promise<Object|null>} null when the id is not a live version
 */
async function assessmentVersionContent(models, assessmentId, options = {}) {
    const id = positiveInt(assessmentId);
    if (!id) {
        return null;
    }
    const [definition] = await loadAssessments(models, {id}, options);
    return definition ? configurationFromDefinition(definition, PROMPT_LANGUAGE) : null;
}

module.exports = {assessmentVersionContent, PROMPT_LANGUAGE};
