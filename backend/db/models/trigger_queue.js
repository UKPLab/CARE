'use strict';
const MetaModel = require("../MetaModel.js");
const { assertTriggerAdminWrite } = require("../../utils/helper/trigger/adminWrite.js");

module.exports = (sequelize, DataTypes) => {
    /**
     * Trigger queue / execution log model.
     * Records each run of a trigger rule (FIFO worker entries).
     */
    class TriggerQueue extends MetaModel {
        static autoTable = true;

        static associate(models) {
            TriggerQueue.belongsTo(models["trigger"], { foreignKey: "triggerId", as: "trigger" });
            TriggerQueue.belongsTo(models["user"], { foreignKey: "userId", as: "user" });
            TriggerQueue.belongsTo(models["submission"], { foreignKey: "submissionId", as: "submission" });
        }

        /**
         * Loads trigger queue rows and attaches submitter/assignment IDs via submissionId,
         * including soft-deleted (replaced) submissions, without changing trigger_queue.userId ownership.
         *
         * @param {Object} [options={}] Sequelize query options.
         * @returns {Promise<Array<Object>|undefined>}
         */
        static async getAll(options = {}) {
            const queryOptions = { ...options };
            const includeSubmission = !Array.isArray(queryOptions.attributes)
                && Boolean(TriggerQueue.sequelize?.models?.submission);

            if (includeSubmission) {
                // No deleted filter on submission so replaced (soft-deleted) submissions still resolve.
                const submissionInclude = {
                    model: TriggerQueue.sequelize.models["submission"],
                    as: "submission",
                    attributes: ["userId", "assignmentId"],
                    required: false,
                };
                queryOptions.include = queryOptions.include
                    ? [...queryOptions.include, submissionInclude]
                    : [submissionInclude];
                queryOptions.nest = false;
            }

            const rows = await super.getAll(queryOptions);
            if (!includeSubmission || !Array.isArray(rows)) {
                return rows;
            }

            return rows.map((row) => {
                const mapped = { ...row };
                mapped.submissionUserId = mapped["submission.userId"] ?? mapped.submission?.userId ?? null;
                mapped.submissionAssignmentId = mapped["submission.assignmentId"] ?? mapped.submission?.assignmentId ?? null;
                delete mapped["submission.userId"];
                delete mapped["submission.assignmentId"];
                return mapped;
            });
        }
    }

    TriggerQueue.init({
        triggerId: DataTypes.INTEGER,
        submissionId: DataTypes.INTEGER,
        status: DataTypes.INTEGER,
        userId: DataTypes.INTEGER,
        configuration: DataTypes.JSONB,
        errorMessage: DataTypes.TEXT,
        attemptCount: DataTypes.INTEGER,
        startedAt: DataTypes.DATE,
        completedAt: DataTypes.DATE,
        deleted: DataTypes.BOOLEAN,
        deletedAt: DataTypes.DATE,
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
    }, {
        sequelize,
        modelName: 'trigger_queue',
        tableName: 'trigger_queue',
        hooks: {
            beforeCreate: async (_row, options) => {
                await assertTriggerAdminWrite(sequelize, options);
            },
            beforeUpdate: async (_row, options) => {
                await assertTriggerAdminWrite(sequelize, options);
            },
        },
    });

    return TriggerQueue;
};
