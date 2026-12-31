const {randomUUID} = require("node:crypto");

// The rows are written directly, without the model hooks. This way a test can also create situations
// that the interface does not allow, such as a running session in a closed study.
const WITHOUT_HOOKS = {hooks: false};

/**
 * Create an open study with one step.
 *
 * @param {Object} models database models
 * @param {Object} values columns of the study, e.g. {userId, closed}
 * @returns {Promise<Object>} the study
 */
async function createStudy(models, values) {
    const step = await models.workflow_step.findOne({where: {workflowStepPrevious: null}, raw: true});
    const study = await models.study.create(
        {name: "Integration test", hash: randomUUID(), workflowId: step.workflowId, projectId: 1, ...values},
        WITHOUT_HOOKS
    );
    await models.study_step.create(
        {studyId: study.id, stepType: step.stepType, workflowStepId: step.id}, WITHOUT_HOOKS
    );
    return study;
}

/**
 * Create a study session.
 *
 * @param {Object} models database models
 * @param {Object} values columns of the session, e.g. {studyId, userId, start, end}
 * @returns {Promise<Object>} the session
 */
async function createSession(models, values) {
    return models.study_session.create({hash: randomUUID(), ...values}, WITHOUT_HOOKS);
}

module.exports = {createStudy, createSession};
