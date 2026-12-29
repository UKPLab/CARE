'use strict';

/**
 * The Dialogue Assessment Workflow (20261203130000) came from `dev` with the legacy picker `configurationId`, and it
 * runs after that picker was removed everywhere else (20261126010409). Its steps get the assessment-version picker
 * instead, required, like every other assessment step.
 * Refuses to run while a study step still uses a legacy assessment configuration.
 * The rollback gives the changed steps the legacy picker back and refuses while one of their study steps uses an
 * assessment version.
 * @author Eyad Mohamed
 */

const WORKFLOW = 'Dialogue Assessment Workflow';

const assessmentField = {
    key: 'assessmentId',
    label: 'assessmentManagement.study.assessmentLabel',
    type: 'select',
    required: true,
    options: {source: 'assessmentVersions'},
    help: 'assessmentManagement.study.assessmentHelp',
};

const legacyField = {
    key: 'configurationId',
    label: 'Assessment Configuration File:',
    type: 'select',
    required: true,
    options: {
        table: 'configuration',
        name: 'name',
        value: 'id',
        filter: [{key: 'type', value: 0}, {key: 'deleted', value: false}],
    },
    help: 'Select the configuration file for assessment sidebar.',
};

async function replacePicker(queryInterface, transaction, from, to) {
    const [rows] = await queryInterface.sequelize.query(
        `SELECT s.id, s.configuration FROM workflow_step s JOIN workflow w ON w.id = s."workflowId"
         WHERE w.name = :workflow ORDER BY s.id`,
        {replacements: {workflow: WORKFLOW}, transaction});
    for (const row of rows) {
        const fields = row.configuration?.settings?.fields;
        if (!Array.isArray(fields) || !fields.some((field) => field?.key === from)) continue;
        const configuration = {
            ...row.configuration,
            settings: {...row.configuration.settings, fields: fields.map((field) => (field?.key === from ? to : field))},
        };
        await queryInterface.sequelize.query(
            'UPDATE workflow_step SET configuration = CAST(:configuration AS jsonb), "updatedAt" = now() WHERE id = :id',
            {replacements: {configuration: JSON.stringify(configuration), id: row.id}, transaction});
    }
}

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const [[{count}]] = await queryInterface.sequelize.query(
                `SELECT count(*)::int AS count FROM study_step s JOIN configuration c ON c.type = 0
                   AND c.id::text = COALESCE(s.configuration #>> '{settings,configurationId}', s.configuration #>> '{configurationId}')`,
                {transaction});
            if (count > 0) {
                throw new Error(`${count} study step(s) still use a legacy assessment configuration; change them first.`);
            }
            await replacePicker(queryInterface, transaction, 'configurationId', assessmentField);
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const [[{count}]] = await queryInterface.sequelize.query(
                `SELECT count(*)::int AS count FROM study_step s
                   JOIN workflow_step ws ON ws.id = s."workflowStepId" JOIN workflow w ON w.id = ws."workflowId"
                 WHERE w.name = :workflow AND s.configuration #>> '{settings,assessmentId}' IS NOT NULL`,
                {replacements: {workflow: WORKFLOW}, transaction});
            if (count > 0) {
                throw new Error(`${count} study step(s) use an assessment version; change them before rolling back.`);
            }
            await replacePicker(queryInterface, transaction, 'assessmentId', legacyField);
        });
    },
};
