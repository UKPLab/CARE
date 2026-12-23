'use strict';

/**
 * API key setting for the REST API documentation: the Swagger UI page at /rest/docs and the OpenAPI
 * file at /rest/v1/openapi.json, both open without login. On by default; both answer 404 while it
 * is off or API keys are off. Visible to every user (not onlyAdmin), so the API keys page can show
 * its "API documentation" link only when the page exists.
 */
const settings = [
    {
        key: 'system.auth.apiTokens.docsEnabled',
        value: 'true',
        type: 'boolean',
        description: 'Publish the REST API documentation without login (Swagger UI at /rest/docs, OpenAPI file at /rest/v1/openapi.json) while API keys are enabled',
        displayName: 'Show API documentation',
        displayGroup: 'General',
        displaySubsection: 'API keys',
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
