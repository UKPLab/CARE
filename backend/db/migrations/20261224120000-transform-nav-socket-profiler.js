'use strict';

/**
 * Move the Socket Profiler out of the sidebar. Admins open it from Admin Tools.
 * The sidebar does not list the "Admin" nav group. The page keeps its nav_element
 * row, because the dashboard finds each page through that row.
 */

async function moveToGroup(queryInterface, groupName) {
  const groupId = await queryInterface.rawSelect(
    'nav_group',
    { where: { name: groupName } },
    ['id']
  );

  await queryInterface.bulkUpdate(
    'nav_element',
    { groupId, updatedAt: new Date() },
    { name: 'Socket Profiler' }
  );
}

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await moveToGroup(queryInterface, 'Admin');
  },

  async down(queryInterface) {
    await moveToGroup(queryInterface, 'Manage');
  },
};