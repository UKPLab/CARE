'use strict';

/**
 * The Logs dashboard pages the log table with queryTable, newest first.
 * (timestamp, id) is its sort key plus the keyset tie-breaker.
 */
module.exports = {
    async up(queryInterface) {
        await queryInterface.addIndex('log', ['timestamp', 'id'], {
            name: 'log_timestamp_id',
        });
    },

    async down(queryInterface) {
        await queryInterface.removeIndex('log', 'log_timestamp_id');
    },
};
