"use strict";

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.addColumn(
        "trigger_queue",
        "submissionId",
        {
          type: Sequelize.INTEGER,
          allowNull: true,
          references: {
            model: "submission",
            key: "id",
          },
          onDelete: "SET NULL",
          onUpdate: "CASCADE",
        },
        { transaction }
      );

      await queryInterface.addIndex("trigger_queue", ["submissionId"], {
        transaction,
      });

      // Backfill only rows whose JSONB submissionId is a valid integer still present in submission
      // (including soft-deleted submissions) so the foreign key constraint cannot fail.
      await queryInterface.sequelize.query(
        `UPDATE "trigger_queue" AS tq
         SET "submissionId" = (tq."configuration"->'event'->>'submissionId')::integer
         FROM "submission" AS s
         WHERE tq."submissionId" IS NULL
           AND (tq."configuration"->'event'->>'submissionId') ~ '^[0-9]+$'
           AND s."id" = (tq."configuration"->'event'->>'submissionId')::integer`,
        { transaction }
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.removeIndex("trigger_queue", ["submissionId"], {
        transaction,
      });
      await queryInterface.removeColumn("trigger_queue", "submissionId", {
        transaction,
      });
    });
  },
};
