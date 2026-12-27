"use strict";
/**
 * Shared test data for behaviour checks: a running CARE server on the TEST database,
 * three people, and small functions that create a study or a session.
 * Every map in ../maps uses this file, so test data is written only once.
 */
const {once} = require("node:events");
const {randomUUID} = require("node:crypto");

const PORT = Number(process.env.BEHAVIOUR_PORT || 3190);
const DAY = 24 * 60 * 60 * 1000;
const PEOPLE = {
    anna: {role: "student"},
    ben: {role: "student"},
    tom: {role: "teacher"}, // owns every study that createStudy makes
};

/** Date that is `days` away from now (negative = in the past). */
const day = (days) => new Date(Date.now() + days * DAY);

/** Stop if this could touch real data. */
function assertTestDatabase() {
    const name = process.env.POSTGRES_TESTDB || "";
    if (process.env.NODE_ENV !== "test" || !/test/i.test(name)) {
        throw new Error(`Behaviour checks change data. They only run with NODE_ENV=test and a test database (found "${name}").`);
    }
}

async function startWorld() {
    assertTestDatabase();
    process.env.DEV_SKIP_WIZARD = "true";
    const Server = require("../../../webserver/Server.js");
    const {getSocketClient} = require("../../utils.js");
    const server = new Server();
    server.start(PORT);
    const {models, sequelize} = server.db;

    const run = randomUUID().slice(0, 8);
    const people = {};
    for (const [name, {role}] of Object.entries(PEOPLE)) {
        const password = randomUUID();
        const userName = `${name}-${run}`;
        const transaction = await sequelize.transaction();
        const user = await models.user.add({
            userName, email: `${userName}@example.org`, password, firstName: name, lastName: "Test",
            acceptTerms: true, acceptStats: false, emailVerified: true,
        }, {transaction, context: {userRoles: role}});
        await transaction.commit();
        const socket = await getSocketClient(server, PORT, userName, password);
        await once(socket, "ready", {signal: AbortSignal.timeout(10000)});
        people[name] = {id: user.id, socket};
    }

    const workflow = await models.workflow.create({name: `behaviour-${run}`}, {hooks: false});
    const workflowStep = await models.workflow_step.create({workflowId: workflow.id, stepType: 1}, {hooks: false});

    return {
        models, people,

        /** Study owned by tom, with one step. Written directly, so no CARE rule can block the setup. */
        async createStudy(fields = {}) {
            const study = await models.study.create({
                hash: randomUUID(), name: "Behaviour check", userId: people.tom.id,
                workflowId: workflow.id, projectId: 1, ...fields,
            }, {hooks: false});
            const step = await models.study_step.create({
                studyId: study.id, stepType: 1, workflowStepId: workflowStep.id, stepNumber: 1,
            }, {hooks: false});
            return {id: study.id, stepId: step.id};
        },

        /** Session of one person in a study. */
        async createSession(study, who, fields = {}) {
            const session = await models.study_session.create({
                hash: randomUUID(), studyId: study.id, userId: people[who].id,
                studyStepId: study.stepId, studyStepIdMax: study.stepId, numberSteps: 1, ...fields,
            }, {hooks: false});
            return session.id;
        },

        /** Send a socket message as one person and wait for the reply. */
        async send(who, event, data) {
            try {
                const reply = await people[who].socket.timeout(5000).emitWithAck(event, data);
                return {ok: reply?.success === true, message: reply?.message};
            } catch {
                return {ok: null, message: "no reply within 5 s"};
            }
        },

        /** Send a message and return what `replyEvent` delivers, or null if nothing arrives. */
        async sendAndListen(who, event, data, replyEvent, ms = 300) {
            const {socket} = people[who];
            const waiting = once(socket, replyEvent, {signal: AbortSignal.timeout(ms)});
            socket.emit(event, data);
            try {
                return (await waiting)[0];
            } catch {
                return null;
            }
        },

        async stop() {
            Object.values(people).forEach((p) => p.socket.disconnect());
            await server.stop();
            await sequelize.close();
        },
    };
}

module.exports = {startWorld, day};
