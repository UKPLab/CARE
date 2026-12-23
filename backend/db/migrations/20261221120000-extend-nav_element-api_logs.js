'use strict';

/**
 * Add the admin-only API Logs page to the Settings nav group, next to Logs: every request made
 * with an API key (api_request_log), with statistics. Admin only like Logs, so no right.
 */

const navElements = [
    {
        name: 'API Logs',
        groupId: 'Settings',
        icon: 'journal-code',
        order: 6,
        admin: true,
        path: 'api_logs',
        component: 'ApiLogs',
    },
];

/** @type {import('sequelize-cli').Migration} */
module.exports = {
    async up(queryInterface) {
        await queryInterface.bulkInsert(
            'nav_element',
            await Promise.all(
                navElements.map(async (element) => {
                    const groupId = await queryInterface.rawSelect(
                        'nav_group',
                        {where: {name: element.groupId}},
                        ['id']
                    );

                    return {
                        ...element,
                        groupId,
                        createdAt: new Date(),
                        updatedAt: new Date(),
                    };
                })
            ),
            {}
        );
    },

    async down(queryInterface) {
        await queryInterface.bulkDelete(
            'nav_element',
            {name: navElements.map((element) => element.name)},
            {}
        );
    },
};
