// State explorer: runs every socket event on every state of a table against the real server.
// Run with "make test-states", which recreates the test database first.
const integration = require("./jest.integration.config.cjs");

module.exports = {
    ...integration,
    testMatch: ["<rootDir>/tests/integration/states/**/*.test.js"],
    testPathIgnorePatterns: ["/node_modules/"],
    testTimeout: 2700000,
};
