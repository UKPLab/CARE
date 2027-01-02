const {randomUUID} = require("node:crypto");
const {once} = require("node:events");
const request = require("supertest");
const {io} = require("socket.io-client");

const PASSWORD = "integration-test-1";
const TIMEOUT_MS = 5000;

/**
 * Start the real CARE server on a free port, connected to the test database.
 * Call it in beforeAll() and call stop() in afterAll().
 *
 * @returns {Promise<{models: Object, createUser: Function, connect: Function, stop: Function}>}
 */
async function startCare() {
    if (process.env.NODE_ENV !== "test") {
        throw new Error("Integration tests write to the database. Run them with: make test-integration");
    }

    // The external services (NLP, RPC) do not run in this test, so do not try to connect to them.
    jest.spyOn(require("../../../webserver/services/nlp.js").prototype, "init").mockResolvedValue();
    jest.spyOn(require("../../../webserver/RPC.js").prototype, "init").mockResolvedValue();

    const Server = require("../../../webserver/Server.js");
    const server = new Server();
    const {models, sequelize} = server.db;
    const sockets = [];

    const http = server.start(0);
    await once(http, "listening");
    const url = `http://127.0.0.1:${http.address().port}`;

    return {
        models,
        /** The running server object, for tools that look at its memory (the state explorer). */
        server,

        /**
         * Create a user. Every user has the role "user"; add more with roles, e.g. "teacher,mentor".
         */
        async createUser(roles) {
            const name = `test-${randomUUID()}`;
            return models.user.add({
                firstName: "Test", lastName: "User", userName: name, email: `${name}@example.org`,
                password: PASSWORD, acceptTerms: true, emailVerified: true,
            }, {context: {userRoles: roles}});
        },

        /**
         * Log a user in and open a socket, like the browser does.
         *
         * @returns {Promise<{send: Function, record: Function, close: Function}>} send() emits an event and
         *   resolves with the reply of the server. It rejects if the server does not reply in time.
         *   record() collects the events the server pushes to this socket. close() closes the socket.
         */
        async connect(user) {
            const login = await request(url).post("/auth/login").send({username: user.userName, password: PASSWORD});
            if (login.status !== 200) {
                throw new Error(`Login failed (${login.status}): ${JSON.stringify(login.body)}`);
            }
            const socket = io(url, {
                extraHeaders: {Cookie: login.headers["set-cookie"].map((cookie) => cookie.split(";")[0]).join("; ")},
                transports: ["websocket"], reconnection: false, forceNew: true,
            });
            sockets.push(socket);
            await once(socket, "ready", {signal: AbortSignal.timeout(TIMEOUT_MS)});
            return {
                send: (event, data) => socket.timeout(TIMEOUT_MS).emitWithAck(event, data),
                /** The id the server knows this socket by (for inputs such as participantSocketIds). */
                id: () => socket.id,

                /**
                 * Start recording every event the server pushes to this socket.
                 *
                 * @returns {{events: Array<{event: string, data: *}>, stop: function(): void}} events fills up
                 *   until stop() is called.
                 */
                record() {
                    const events = [];
                    const listener = (event, ...args) => events.push({event, data: args.length === 1 ? args[0] : args});
                    socket.onAny(listener);
                    return {events, stop: () => socket.offAny(listener)};
                },

                /** Close this socket, like closing the browser tab. */
                close: () => socket.disconnect(),
            };
        },

        /**
         * Log a user in for HTTP requests, like the browser does (the state explorer sends routes with it).
         *
         * @returns {Promise<Object>} a supertest agent that keeps the login cookie
         */
        async http(user) {
            const agent = request.agent(url);
            const login = await agent.post("/auth/login").send({username: user.userName, password: PASSWORD});
            if (login.status !== 200) {
                throw new Error(`Login failed (${login.status}): ${JSON.stringify(login.body)}`);
            }
            return agent;
        },

        async stop() {
            sockets.forEach((socket) => socket.disconnect());
            await server.stop();
            await sequelize.close();
        },
    };
}

module.exports = {startCare};
