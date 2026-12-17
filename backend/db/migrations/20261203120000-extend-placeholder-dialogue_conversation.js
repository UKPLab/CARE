"use strict";

const placeholders = [
    {
        placeholderKey: "dialogueConversation",
        placeholderLabel: "templates.placeholders.labels.prompt.dialogueConversation",
        placeholderDescription: "templates.placeholders.descriptions.prompt.dialogueConversation",
        placeholderExample: '[{"questionId":"criteria_1","question":"What made this point important to you?","answer":"The method section misses the sample size.","skipped":false}]',
    },
];

module.exports = {
    async up(queryInterface) {
        const now = new Date();
        await queryInterface.bulkInsert("placeholder", placeholders.map((placeholder) => ({
            ...placeholder,
            type: 8,
            placeholderType: "text",
            required: false,
            deleted: false,
            deletedAt: null,
            createdAt: now,
            updatedAt: now,
        })), {});
    },

    async down(queryInterface, Sequelize) {
        await queryInterface.bulkDelete("placeholder", {
            type: 8,
            placeholderKey: {[Sequelize.Op.in]: placeholders.map(({placeholderKey}) => placeholderKey)},
        }, {});
    },
};
