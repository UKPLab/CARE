'use strict';

/**
 * Activity log of the REST API (issue #346): one row per answered request made with a known API key. Only the
 * route pattern, status, timing, and a truncated IP are kept, never ids from the URL, query strings,
 * or bodies. Append-only (no updatedAt); like the other logs (log, ai_log) rows are kept, with the
 * usual soft-delete columns. Read by the admin "API logs" dashboard page through queryTable, like
 * the `log` table.
 */

/** @type {import('sequelize-cli').Migration} */
module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.createTable('api_request_log', {
            id: {allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.BIGINT},
            apiTokenId: {
                allowNull: true,
                type: Sequelize.INTEGER,
                references: {model: 'api_token', key: 'id'},
                onDelete: 'CASCADE',
            },
            userId: {
                allowNull: true,
                type: Sequelize.INTEGER,
                references: {model: 'user', key: 'id'},
                onDelete: 'CASCADE',
            },
            method: {allowNull: false, type: Sequelize.STRING(7)},
            route: {allowNull: true, type: Sequelize.STRING(255)},
            status: {allowNull: false, type: Sequelize.SMALLINT},
            durationMs: {allowNull: false, type: Sequelize.INTEGER},
            replayed: {allowNull: false, type: Sequelize.BOOLEAN, defaultValue: false},
            errorKey: {allowNull: true, type: Sequelize.STRING(128)},
            ip: {allowNull: true, type: Sequelize.STRING(45)},
            deleted: {allowNull: false, type: Sequelize.BOOLEAN, defaultValue: false},
            deletedAt: {allowNull: true, type: Sequelize.DATE},
            createdAt: {allowNull: false, type: Sequelize.DATE},
        });
        await queryInterface.addIndex('api_request_log', ['apiTokenId', 'createdAt']);
        await queryInterface.addIndex('api_request_log', ['userId', 'createdAt']);
        await queryInterface.addIndex('api_request_log', ['createdAt']);
    },

    async down(queryInterface) {
        await queryInterface.dropTable('api_request_log');
    },
};
