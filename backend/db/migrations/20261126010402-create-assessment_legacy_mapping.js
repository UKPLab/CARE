'use strict';

/**
 * Record of the one-time migration of legacy assessment configurations (20261126010406-migrate-configuration-
 * assessment_legacy.js): one row per migrated or skipped configuration and per rewritten holder row.
 *
 * - `entity` / `entityId`: the row the record is about (`configuration`, `study_step`, `document_data`, `trigger`,
 *   `trigger_action`); unique, so nothing is migrated twice.
 * - `configurationId` / `assessmentId`: the legacy configuration and the assessment version it became.
 * - `status`: `migrated` or `skipped` (malformed configuration, kept as it is).
 * - `original`: the holder's JSON before it was rewritten (restored by the rollback).
 * - `details`: criterion name -> occurrence keys, warnings, unsupported fields, skip reasons.
 *
 * Plain integer columns, no foreign keys: the record must not block later deletions.
 * @author Eyad Mohamed
 */

module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await queryInterface.createTable('assessment_legacy_mapping', {
                id: {
                    type: Sequelize.INTEGER,
                    primaryKey: true,
                    autoIncrement: true,
                    allowNull: false,
                },
                entity: {
                    type: Sequelize.STRING,
                    allowNull: false,
                },
                entityId: {
                    type: Sequelize.INTEGER,
                    allowNull: false,
                },
                configurationId: {
                    type: Sequelize.INTEGER,
                    allowNull: false,
                },
                assessmentId: {
                    type: Sequelize.INTEGER,
                    allowNull: true,
                },
                status: {
                    type: Sequelize.STRING,
                    allowNull: false,
                },
                original: {
                    type: Sequelize.JSONB,
                    allowNull: true,
                },
                details: {
                    type: Sequelize.JSONB,
                    allowNull: false,
                    defaultValue: {},
                },
                createdAt: {
                    type: Sequelize.DATE,
                    allowNull: false,
                    defaultValue: Sequelize.fn('NOW'),
                },
                updatedAt: {
                    type: Sequelize.DATE,
                    allowNull: false,
                    defaultValue: Sequelize.fn('NOW'),
                },
            }, {transaction});

            await queryInterface.addConstraint('assessment_legacy_mapping', {
                type: 'unique',
                fields: ['entity', 'entityId'],
                name: 'assessment_legacy_mapping_entity_unique',
                transaction,
            });
            await queryInterface.sequelize.query(
                `ALTER TABLE assessment_legacy_mapping ADD CONSTRAINT assessment_legacy_mapping_status_check
                 CHECK (status IN ('migrated', 'skipped'))`,
                {transaction});
            await queryInterface.addIndex('assessment_legacy_mapping', ['configurationId'], {name: 'assessment_legacy_mapping_configurationId_index', transaction});
        });
    },

    async down(queryInterface) {
        await queryInterface.dropTable('assessment_legacy_mapping');
    },
};
