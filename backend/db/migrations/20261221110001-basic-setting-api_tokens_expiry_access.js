'use strict';

/**
 * API key settings for expiry warnings.
 * - expiryWarningFirstDays / expiryWarningSecondDays: days before expiry the owner gets a warning
 *   mail (default 7 and 1); 0 turns that warning off. The order does not matter.
 * - email.template.apiTokenExpiry: an optional "Email - General" template for the warning mail;
 *   empty uses files/email-fallbacks/apiTokenExpiry.txt.
 */
const settings = [
    {
        key: 'system.auth.apiTokens.expiryWarningFirstDays',
        value: '7',
        type: 'integer',
        description: 'Days before an API key expires when its owner gets the first warning email. 0 turns this warning off',
        displayName: 'First expiry warning (days before)',
        displayGroup: 'General',
        displaySubsection: 'API keys',
        onlyAdmin: true,
    },
    {
        key: 'system.auth.apiTokens.expiryWarningSecondDays',
        value: '1',
        type: 'integer',
        description: 'Days before an API key expires when its owner gets the second warning email. 0 turns this warning off',
        displayName: 'Second expiry warning (days before)',
        displayGroup: 'General',
        displaySubsection: 'API keys',
        onlyAdmin: true,
    },
    {
        key: 'email.template.apiTokenExpiry',
        value: '',
        type: 'number',
        description: 'Template type for API key expiry warning emails (Email - General). Leave empty to use the fallback email from disk.',
        displayName: 'API key expiry warning email',
        displayGroup: 'Mail',
        displaySubsection: 'Email templates',
        onlyAdmin: false,
    },
];

/** @type {import('sequelize-cli').Migration} */
module.exports = {
    async up(queryInterface) {
        const now = new Date();
        await queryInterface.bulkInsert('setting', settings.map((setting) => ({
            ...setting,
            createdAt: now,
            updatedAt: now,
        })));
    },

    async down(queryInterface) {
        await queryInterface.bulkDelete('setting', {key: settings.map((setting) => setting.key)});
    },
};
