'use strict';

/**
 * Sequelize model for per-user LLM provider credentials and orchestration state.
 * Soft-delete/disable cascades to linked models via afterUpdate (same pattern as study/document).
 *
 * @author Akash Gundapuneni
 */
const MetaModel = require('../MetaModel.js');
const TranslatableError = require("../../utils/TranslatableError");

module.exports = (sequelize, DataTypes) => {
    class AiCredential extends MetaModel {
        static autoTable = true;

        static associate(models) {
            AiCredential.belongsTo(models["user"], { foreignKey: "userId", as: "user" });
            AiCredential.hasMany(models["ai_model"], { foreignKey: "aiCredentialId", as: "models" });
        }

        static validateOwner(credential, options = {}) {
            const currentUserId = Number(options?.context?.currentUserId);
            if (!Number.isInteger(currentUserId) || currentUserId <= 0) {
                return;
            }
            const ownerUserId = Number(
                credential._previousDataValues?.userId ?? credential.userId
            );
            if (ownerUserId !== currentUserId) {
                throw new TranslatableError("errors.ai.credential.updateNotAllowed");
            }
        }

        /**
         * Soft-delete linked models (and their shares / budgets / hook links).
         *
         * @param {Object} credential Soft-deleted credential instance.
         * @param {Object} options Sequelize hook options (transaction + context).
         */
        static async cascadeSoftDelete(credential, options = {}) {
            const {Op} = require("sequelize");
            const transaction = options.transaction;
            const db = sequelize.models;

            const models = await db.ai_model.findAll({
                where: {aiCredentialId: credential.id, deleted: false},
                attributes: ["id"],
                raw: true,
                transaction,
            });
            const modelIds = models.map((m) => m.id);
            if (modelIds.length === 0) {
                return;
            }

            // lazy: bulk Model.update, not a deleteById loop — one query per child table.
            // individualHooks still fills transaction.changes. Switch to deleteById if a
            // child table later needs MetaModel-only updateById (field whitelist, cache).
            await db.ai_model.update(
                {deleted: true, deletedAt: new Date()},
                {
                    where: {id: {[Op.in]: modelIds}, deleted: false},
                    transaction,
                    context: options.context,
                    individualHooks: true,
                },
            );

            await db.ai_model_share.update(
                {deleted: true, deletedAt: new Date()},
                {
                    where: {aiModelId: {[Op.in]: modelIds}, deleted: false},
                    transaction,
                    context: options.context,
                    individualHooks: true,
                },
            );

            await db.ai_budget.update(
                {deleted: true, deletedAt: new Date()},
                {
                    where: {aiModelId: {[Op.in]: modelIds}, deleted: false},
                    transaction,
                    context: options.context,
                    individualHooks: true,
                },
            );

            // No context: hooks of other users can use a shared model, and their links must be deleted too
            await db.ai_hook_models.update(
                {deleted: true, deletedAt: new Date()},
                {
                    where: {aiModelId: {[Op.in]: modelIds}, deleted: false},
                    transaction,
                    individualHooks: true,
                },
            );
        }

        /**
         * Disable linked models when the credential is disabled.
         *
         * @param {Object} credential Disabled credential instance.
         * @param {Object} options Sequelize hook options (transaction + context).
         */
        static async cascadeDisable(credential, options = {}) {
            await sequelize.models.ai_model.update(
                {enabled: false},
                {
                    where: {aiCredentialId: credential.id, deleted: false},
                    transaction: options.transaction,
                    context: options.context,
                    individualHooks: true,
                },
            );
        }
    }

    AiCredential.init({
        userId: DataTypes.INTEGER,
        name: DataTypes.STRING,
        apiKey: DataTypes.TEXT,
        provider: DataTypes.STRING,
        apiBaseUrl: DataTypes.STRING,
        apiVersion: DataTypes.STRING,
        enabled: DataTypes.BOOLEAN,
        additionalParameters: DataTypes.JSONB,
        deleted: DataTypes.BOOLEAN,
        deletedAt: DataTypes.DATE,
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
    }, {
        sequelize,
        modelName: 'ai_credential',
        tableName: 'ai_credential',
        hooks: {
            beforeUpdate: (credential, options) => {
                AiCredential.validateOwner(credential, options);
            },
            afterUpdate: async (credential, options) => {
                if (credential.deleted && !credential._previousDataValues.deleted) {
                    await AiCredential.cascadeSoftDelete(credential, options);
                    return;
                }
                if (
                    credential.enabled === false &&
                    credential._previousDataValues.enabled !== false
                ) {
                    await AiCredential.cascadeDisable(credential, options);
                }
            },
        },
    });

    return AiCredential;
};
