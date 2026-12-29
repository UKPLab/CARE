'use strict';

/**
 * Study steps can use a versioned assessment (`settings.assessmentId`, a pinned assessment version) besides the
 * legacy assessment configuration (`settings.configurationId`) during the transition: every workflow step that
 * offers the legacy picker gets an `assessmentId` picker next to it, and neither is required on its own any more
 * (the two form one group, exactly one is chosen; see GeneralSettingStep). A study step may never hold both: the
 * CHECK constraint `study_step_assessment_source_check` refuses it.
 * The rollback removes the new picker, makes the legacy one required again and drops the constraint; it refuses to
 * run while a study step uses an assessment version.
 *
 * @author Eyad Mohamed
 */

const GROUP = 'assessmentSource';

const isLegacyPicker = (field) => field?.key === 'configurationId' && field?.options?.table === 'configuration';

const assessmentField = {
    key: 'assessmentId',
    label: 'assessmentManagement.study.assessmentLabel',
    type: 'select',
    required: false,
    group: GROUP,
    options: {source: 'assessmentVersions'},
    help: 'assessmentManagement.study.assessmentHelp',
};

async function workflowStepsWithPicker(queryInterface, transaction) {
    const [rows] = await queryInterface.sequelize.query(
        "SELECT id, configuration FROM workflow_step WHERE configuration #> '{settings,fields}' IS NOT NULL ORDER BY id",
        {transaction});
    return rows.filter((row) => (row.configuration.settings.fields || []).some(isLegacyPicker));
}

async function saveFields(queryInterface, transaction, row, fields) {
    const configuration = {...row.configuration, settings: {...row.configuration.settings, fields}};
    await queryInterface.sequelize.query(
        'UPDATE workflow_step SET configuration = CAST(:configuration AS jsonb), "updatedAt" = now() WHERE id = :id',
        {replacements: {configuration: JSON.stringify(configuration), id: row.id}, transaction});
}

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            for (const row of await workflowStepsWithPicker(queryInterface, transaction)) {
                const fields = row.configuration.settings.fields.filter((field) => field?.key !== 'assessmentId');
                const index = fields.findIndex(isLegacyPicker);
                fields[index] = {...fields[index], required: false, group: GROUP};
                fields.splice(index, 0, assessmentField);
                await saveFields(queryInterface, transaction, row, fields);
            }
            await queryInterface.sequelize.query(
                `ALTER TABLE study_step ADD CONSTRAINT study_step_assessment_source_check
                 CHECK (configuration #>> '{settings,assessmentId}' IS NULL OR configuration #>> '{settings,configurationId}' IS NULL)`,
                {transaction});
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const [[{count}]] = await queryInterface.sequelize.query(
                "SELECT count(*)::int AS count FROM study_step WHERE configuration #>> '{settings,assessmentId}' IS NOT NULL",
                {transaction});
            if (count > 0) {
                throw new Error(`${count} study step(s) use an assessment version; change them before rolling back.`);
            }
            await queryInterface.sequelize.query('ALTER TABLE study_step DROP CONSTRAINT study_step_assessment_source_check', {transaction});
            for (const row of await workflowStepsWithPicker(queryInterface, transaction)) {
                const fields = row.configuration.settings.fields
                    .filter((field) => field?.key !== 'assessmentId')
                    .map((field) => {
                        if (!isLegacyPicker(field)) {
                            return field;
                        }
                        const {group: _group, ...legacy} = field;
                        return {...legacy, required: true};
                    });
                await saveFields(queryInterface, transaction, row, fields);
            }
        });
    },
};
