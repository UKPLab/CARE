'use strict';

/**
 * Admin setting for the LiteLLM RPC request timeout (in seconds).
 * displayGroup uses plain text "AI & NLP" so the setting appears in the existing AI & NLP section.
 */
const settings = [{
    key: "rpc.litellm.timeout",
    value: "300",
    type: "integer",
    description: "settings.aiService.litellmTimeout.description",
    displayName: "settings.aiService.litellmTimeout.displayName",
    displayGroup: "AI & NLP",
    displaySubsection: "settings.aiService.litellm",
    onlyAdmin: true,
    allowUserOverride: false,
}];

/** @type {import('sequelize-cli').Migration} */
module.exports = {
    async up(queryInterface) {
        const now = new Date();
        await queryInterface.bulkInsert("setting", settings.map((setting) => ({
            ...setting,
            createdAt: now,
            updatedAt: now,
        })));
    },

    async down(queryInterface) {
        await queryInterface.bulkDelete("setting", {
            key: settings.map((setting) => setting.key),
        });
    },
};
