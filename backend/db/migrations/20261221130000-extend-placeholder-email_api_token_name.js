"use strict";

/**
 * ~tokenName~ placeholder for "Email - General" templates (type 1): the name of the API key in the
 * API key expiry warning email (email.template.apiTokenExpiry). Labels are i18n keys, like the other
 * email placeholders (see 20260525220113-transform-placeholder-i18n-keys.js).
 */
const placeholders = [
  {
    type: 1,
    placeholderKey: "tokenName",
    placeholderLabel: "templates.placeholders.labels.emailGeneral.tokenName",
    placeholderDescription: "templates.placeholders.descriptions.emailGeneral.tokenName",
    placeholderExample: "Grading script",
    placeholderType: "text",
  },
];

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    const now = new Date();
    await queryInterface.bulkInsert(
      "placeholder",
      placeholders.map((placeholder) => ({
        ...placeholder,
        required: false,
        deleted: false,
        deletedAt: null,
        createdAt: now,
        updatedAt: now,
      })),
      {},
    );
  },

  async down(queryInterface) {
    await queryInterface.bulkDelete(
      "placeholder",
      {
        type: 1,
        placeholderKey: placeholders.map((placeholder) => placeholder.placeholderKey),
      },
      {},
    );
  },
};
