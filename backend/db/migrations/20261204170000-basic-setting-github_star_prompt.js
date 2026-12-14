'use strict';

/**
 * Admin switch for the GitHub star prompt shown after a study is finished (#543).
 * onlyAdmin is false because every client reads the value to decide whether to show the prompt.
 * displayGroup/displaySubsection are plain text so the setting is listed next to app.study.enabled.
 */
const settings = [{
    key: "app.study.githubStarPrompt.enabled",
    value: "true",
    type: "boolean",
    description: "settings.githubStarPrompt.enabled.description",
    displayName: "settings.githubStarPrompt.enabled.displayName",
    displayGroup: "Other",
    displaySubsection: "Study mode",
    onlyAdmin: false,
    allowUserOverride: false,
}];

/** @type {import('sequelize-cli').Migration} */
module.exports = {
    async up(queryInterface) {
        const now = new Date();
        await queryInterface.bulkInsert("setting", settings.map((setting) => {
            setting.createdAt = now;
            setting.updatedAt = now;
            return setting;
        }));
    },

    async down(queryInterface) {
        await queryInterface.bulkDelete("setting", {
            key: settings.map((setting) => setting.key),
        });
    },
};
