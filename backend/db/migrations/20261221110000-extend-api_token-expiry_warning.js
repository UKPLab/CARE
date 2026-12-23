'use strict';

/**
 * Remembers which expiry warning a key's owner already got: the smallest threshold (in days, from
 * system.auth.apiTokens.expiryWarningFirstDays / expiryWarningSecondDays) a warning mail went out
 * for. NULL means none yet. With 7 and 1 a key gets one mail when 7 days or less are left (value 7)
 * and one more at 1 day (value 1).
 */
/** @type {import('sequelize-cli').Migration} */
module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.addColumn('api_token', 'expiryWarnedDays', {
            type: Sequelize.INTEGER,
            allowNull: true,
        });
    },

    async down(queryInterface) {
        await queryInterface.removeColumn('api_token', 'expiryWarnedDays');
    },
};
