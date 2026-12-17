'use strict';

/**
 * Add the template setting for password setup emails that admins send to users
 * from the import dialog or the Users dashboard ("Share credentials").
 *
 * @type {import('sequelize-cli').Migration}
 */
module.exports = {
    async up(queryInterface) {
        const now = new Date();
        await queryInterface.bulkInsert('setting', [{
            key: 'email.template.accountSetup',
            value: '',
            type: 'number',
            description: 'Template type for password setup emails sent by admins (Email - General). Leave empty to use the fallback email from disk.',
            displayName: 'Password setup email',
            displayGroup: 'Mail',
            displaySubsection: 'Email templates',
            createdAt: now,
            updatedAt: now,
        }]);
    },

    async down(queryInterface) {
        await queryInterface.bulkDelete('setting', { key: 'email.template.accountSetup' });
    },
};
