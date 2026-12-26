'use strict';

/**
 * User-owned logical model configuration referencing credential rows (`ai_credential`).
 * Hooks ensure attached credentials remain valid for the same `userId`.
 *
 * @author Akash Gundapuneni
 */
const MetaModel = require('../MetaModel.js');
const TranslatableError = require("../../utils/TranslatableError");
const {Op} = require("sequelize");

module.exports = (sequelize, DataTypes) => {
    class AiModel extends MetaModel {
        // Cascade ai_model_share rows to anyone subscribing to ai_model, and the
        // owner's user row back to anyone the model is shared with.
        static autoTable = {
            foreignTables: [
                { table: "ai_model_share", by: "aiModelId" },
            ],
            parentTables: [
                { table: "user", by: "userId" },
            ],
        };

        static associate(models) {
            AiModel.belongsTo(models["ai_credential"], { foreignKey: "aiCredentialId", as: "credential" });
            AiModel.belongsTo(models["user"], { foreignKey: "userId", as: "user" });
            AiModel.hasMany(models["ai_model_share"], { foreignKey: "aiModelId", as: "shares" });
            AiModel.hasMany(models["ai_budget"], { foreignKey: "aiModelId", as: "budgets" });
            AiModel.hasMany(models["ai_hook_models"], { foreignKey: "aiModelId", as: "hookModels" });
            AiModel.hasMany(models["ai_log"], { foreignKey: "aiModelId", as: "logs" });
        }

        /**
         * Grants row visibility to anyone with an active direct-user or role-based
         * ai_model_share grant for this model, in addition to the owner
         * (returned as owned; shared rows are read-only).
         *
         * @param {number} userId Viewer's id.
         * @returns {Promise<{owned: object, shared: object|null}>}
         */
        static async getUserFilter(userId) {
            const roleIds = await sequelize.models.user_role_matching.getUserRolesById(userId);
            const shareRows = await sequelize.models.ai_model_share.findAll({
                where: {
                    deleted: false,
                    expiryDate: {[Op.gt]: new Date()},
                    [Op.or]: [
                        {userId},
                        ...(roleIds.length ? [{roleId: {[Op.in]: roleIds}}] : []),
                    ],
                },
                attributes: ["aiModelId"],
                raw: true,
            });
            const modelIds = [...new Set(shareRows.map((row) => Number(row.aiModelId)))]
                .filter((id) => Number.isInteger(id) && id > 0);
            return {
                owned: {userId},
                shared: modelIds.length > 0 ? {id: {[Op.in]: modelIds}} : null,
            };
        }

        /**
         * Socket writes must come from the model owner. Share recipients stay read-only.
         * Trusted backend paths omit context.currentUserId and skip this check.
         *
         * @param {import('sequelize').Model} aiModel Mutated instance triggering the hook.
         * @param {{ context?: { currentUserId?: number } }} [options={}]
         */
        static validateOwner(aiModel, options = {}) {
            const currentUserId = Number(options?.context?.currentUserId);
            if (!Number.isInteger(currentUserId) || currentUserId <= 0) {
                return;
            }
            const ownerUserId = Number(
                aiModel._previousDataValues?.userId ?? aiModel.userId
            );
            if (ownerUserId !== currentUserId) {
                throw new TranslatableError("errors.ai.model.updateNotAllowed");
            }
        }

        /**
         * Ensures linked credentials exist, belong to this model owner, and allow enablement semantics.
         *
         * @param {import('sequelize').Model} aiModel Mutated instance triggering the hook.
         * @param {{ transaction?: import('sequelize').Transaction }} [options={}] Sequelize hook options bundle.
         */
        static async validateCredentialOwnership(aiModel, options = {}) {
            if (!aiModel.aiCredentialId) {
                return;
            }

            const credential = await sequelize.models.ai_credential.findByPk(aiModel.aiCredentialId, {
                transaction: options.transaction,
            });

            if (!credential || credential.deleted) {
                throw new TranslatableError("errors.ai.credential.selectedNotFound");
            }

            if (credential.userId !== aiModel.userId) {
                throw new TranslatableError("errors.ai.credential.selectedNotOwned");
            }

            if (!credential.enabled && aiModel.enabled) {
                throw new TranslatableError("errors.ai.model.credentialDisabled");
            }
        }
    }

    AiModel.init({
        aiCredentialId: DataTypes.INTEGER,
        userId: DataTypes.INTEGER,
        name: DataTypes.STRING,
        model: DataTypes.STRING,
        description: DataTypes.TEXT,
        additionalParameters: DataTypes.JSONB,
        // Model context window in tokens; the chat guard derives its soft/hard limits from it. Null = no cap.
        contextWindowTokens: DataTypes.INTEGER,
        enabled: DataTypes.BOOLEAN,
        freeModel: DataTypes.BOOLEAN,
        deleted: DataTypes.BOOLEAN,
        deletedAt: DataTypes.DATE,
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
    }, {
        sequelize,
        modelName: 'ai_model',
        tableName: 'ai_model',
        hooks: {
            beforeCreate: async (aiModel, options) => {
                AiModel.validateOwner(aiModel, options);
                await AiModel.validateCredentialOwnership(aiModel, options);
            },
            beforeUpdate: async (aiModel, options) => {
                AiModel.validateOwner(aiModel, options);
                // Deleting a credential also deletes its models, so a deleted model needs no valid credential
                if (aiModel.deleted) {
                    return;
                }
                await AiModel.validateCredentialOwnership(aiModel, options);
            },
        },
    });

    return AiModel;
};
