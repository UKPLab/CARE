// Integration tests: real server, real socket.io clients, real test database.
// Run with "make test-integration", which recreates the test database first.
module.exports = {
    testEnvironment: "node",
    testMatch: ["<rootDir>/tests/integration/**/*.test.js"],
    // The state explorer has its own command (make test-states), see jest.states.config.cjs.
    testPathIgnorePatterns: ["/node_modules/", "<rootDir>/tests/integration/states/"],
    testTimeout: 15000,
    coverageDirectory: "coverage/integration",
    collectCoverageFrom: ["webserver/sockets/**/*.js"],
    // Some dependencies (sequelize's uuid, @faker-js/faker, ...) only ship as ES modules, which Jest
    // cannot require() on Node 22. Jest supports this itself from Node 24.9 on: remove both options then.
    transform: {
        "/node_modules/.+\\.js$": ["babel-jest", {
            babelrc: false,
            configFile: false,
            sourceType: "unambiguous",
            compact: false,
            plugins: ["@babel/plugin-transform-modules-commonjs"],
        }],
    },
    transformIgnorePatterns: [],
};
