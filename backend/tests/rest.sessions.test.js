const request = require('supertest');
const Server = require('../webserver/Server.js');
const {addResearcherUser, enableRestForTests, allTokenRights} = require('./utils.js');

const PORT = 3126;
const SETTING = 'system.auth.apiTokens.enabled';

describe('REST study sessions', () => {
    let server;
    let models;
    let cookie;
    let adminId;
    let full;
    let other;
    let workflow;
    let step;
    let study;

    beforeAll(async () => {
        server = new Server();
        server.start(PORT);
        await server.devAdminReady;
        models = server.db.models;
        await enableRestForTests(server.db.models);

        const login = await request(server.http)
            .post('/auth/login')
            .send({username: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PWD});
        expect(login.statusCode).toBe(200);
        cookie = login.headers['set-cookie'];
        adminId = login.body.user.id;
        const created = await request(server.http).post('/auth/api-tokens').set('Cookie', cookie).send({name: 'session tests', rights: await allTokenRights(server, cookie)});
        expect(created.statusCode).toBe(201);
        full = created.body;

        other = (await addResearcherUser(models)).user;
        workflow = await models['workflow'].add({name: 'REST session workflow', description: 'for sessions'});
        step = await models['workflow_step'].add({
            name: 'only step',
            workflowId: workflow.id,
            stepType: 1,
            workflowStepPrevious: null,
            allowBackward: false,
            configuration: {},
        });
        study = await models['study'].add({
            name: 'REST session study',
            workflowId: workflow.id,
            userId: adminId,
            template: false,
            multipleSubmit: true,
            enableEmailNotifications: false,
        }, {context: {stepDocuments: []}});
    });

    afterAll(async () => {
        const sessions = await models['study_session'].getAllByKey('studyId', study.id);
        for (const session of sessions) {
            await models['study_session'].deleteById(session.id);
        }
        await models['study'].deleteById(study.id);
        await models['workflow_step'].deleteById(step.id);
        await models['workflow'].deleteById(workflow.id);
        await models['user'].deleteById(other.id);
        await request(server.http).delete('/auth/api-tokens/' + full.token.id).set('Cookie', cookie);
        server.stop();
    });

    function call(method, path, body, token = full) {
        const req = request(server.http)[method](path).set('Authorization', 'Bearer ' + token.secret);
        return body === undefined ? req : req.send(body);
    }

    test('start a new session, list it, start it again by hash, then finish it once', async () => {
        const started = await call('post', `/rest/v1/studies/${study.id}/sessions`);
        expect(started.statusCode).toBe(201);
        const session = started.body.session;
        expect(session.userId).toBe(adminId);
        expect(session.studyId).toBe(study.id);
        expect(session.start).toBeTruthy();

        const inStudy = await call('get', `/rest/v1/studies/${study.hash}/sessions`);
        expect(inStudy.statusCode).toBe(200);
        expect(inStudy.body.sessions.map((row) => row.id)).toContain(session.id);
        const mine = await call('get', '/rest/v1/sessions');
        expect(mine.body.sessions.map((row) => row.id)).toContain(session.id);

        const restarted = await call('post', `/rest/v1/sessions/${session.hash}/start`);
        expect(restarted.statusCode).toBe(200);
        // Already started: the session comes back unchanged, its start time is kept.
        expect(restarted.body.session.start).toBe(session.start);

        const finished = await call('post', `/rest/v1/sessions/${session.id}/finish`);
        expect(finished.statusCode).toBe(200);
        expect(finished.body.session.end).toBeTruthy();
        const again = await call('post', `/rest/v1/sessions/${session.id}/finish`);
        expect(again.statusCode).toBe(400);
        expect(again.body.message).toBe('errors.studies.studySession.alreadyFinished');
    });

    test('GET one session by id or hash: own, or of a study the caller may see', async () => {
        const session = (await call('post', `/rest/v1/studies/${study.id}/sessions`)).body.session;
        const byId = await call('get', `/rest/v1/sessions/${session.id}`);
        expect(byId.statusCode).toBe(200);
        expect(byId.body.session.id).toBe(session.id);
        const byHash = await call('get', `/rest/v1/sessions/${session.hash}`);
        expect(byHash.body.session.id).toBe(session.id);
        expect((await call('get', '/rest/v1/sessions/99999999')).statusCode).toBe(404);

        // A narrow token of the study owner without studies.fullAccess still sees sessions of their own study.
        const theirs = await models['study_session'].add({studyId: study.id, userId: other.id});
        const narrow = (await request(server.http).post('/auth/api-tokens').set('Cookie', cookie)
            .send({name: 'session get narrow', rights: ['frontend.dashboard.my_sessions.view']})).body;
        try {
            const res = await call('get', `/rest/v1/sessions/${theirs.id}`, undefined, narrow);
            expect(res.statusCode).toBe(200);
        } finally {
            await request(server.http).delete('/auth/api-tokens/' + narrow.token.id).set('Cookie', cookie);
        }
    });

    test('another user session is listed for the study owner but cannot be started or finished', async () => {
        const theirs = await models['study_session'].add({studyId: study.id, userId: other.id});
        const listed = await call('get', `/rest/v1/studies/${study.id}/sessions`);
        expect(listed.body.sessions.map((row) => row.id)).toContain(theirs.id);
        for (const action of ['start', 'finish']) {
            const res = await call('post', `/rest/v1/sessions/${theirs.id}/${action}`);
            expect({action, status: res.statusCode, message: res.body.message})
                .toEqual({action, status: 403, message: 'errors.rest.sessionNoAccess'});
        }
    });

    test('copy gives another user a copy of a session', async () => {
        const source = (await call('post', `/rest/v1/studies/${study.id}/sessions`)).body.session;
        const res = await call('post', `/rest/v1/sessions/${source.id}/copy`, {userIds: [other.id]});
        expect(res.statusCode).toBe(201);
        expect(res.body.sessions.map((row) => row.userId)).toEqual([other.id]);
        expect(res.body.sessions[0].id).not.toBe(source.id);
    });

    test('copy validates its body and its targets', async () => {
        const source = (await call('post', `/rest/v1/studies/${study.id}/sessions`)).body.session;
        const bad = await call('post', `/rest/v1/sessions/${source.id}/copy`, {userIds: 'all'});
        expect(bad.statusCode).toBe(400);
        expect(bad.body.message).toBe('errors.rest.sessionUserIdsRequired');
        const unknownUser = await call('post', `/rest/v1/sessions/${source.id}/copy`, {userIds: [99999999]});
        expect(unknownUser.statusCode).toBe(404);
        expect(unknownUser.body.message).toBe('errors.rest.userNotFound');
        expect(unknownUser.body.params).toEqual({id: 99999999});
        for (const userIds of [[0], [-1], ['abc'], [1.5]]) {
            const res = await call('post', `/rest/v1/sessions/${source.id}/copy`, {userIds});
            expect({userIds, status: res.statusCode}).toEqual({userIds, status: 400});
        }
    });

    test('copy takes user ids as strings of digits too', async () => {
        const source = (await call('post', `/rest/v1/studies/${study.id}/sessions`)).body.session;
        const res = await call('post', `/rest/v1/sessions/${source.id}/copy`, {userIds: [String(other.id)]});
        expect(res.statusCode).toBe(201);
        expect(res.body.sessions.map((row) => row.userId)).toEqual([other.id]);
    });

    test('copy only reaches users the key may list, like the dashboard user table', async () => {
        const source = (await call('post', `/rest/v1/studies/${study.id}/sessions`)).body.session;
        // Mentors only: the plain user `other` is not on this key's user list.
        const mentorsOnly = (await request(server.http).post('/auth/api-tokens').set('Cookie', cookie).send({
            name: 'copy mentors only',
            rights: ['frontend.dashboard.studies.view', 'backend.socket.user.getUsers.mentor'],
        })).body;
        try {
            const before = (await models['study_session'].getAllByKey('studyId', study.id)).length;
            // A hidden user is named first whether or not the next id exists, so params.id does not tell
            // which hidden ids exist.
            for (const userIds of [[other.id], [other.id, 99999999], [other.id, other.id]]) {
                const res = await call('post', `/rest/v1/sessions/${source.id}/copy`, {userIds}, mentorsOnly);
                expect({userIds, status: res.statusCode, body: res.body})
                    .toEqual({userIds, status: 404, body: expect.objectContaining({message: 'errors.rest.userNotFound', params: {id: other.id}})});
            }
            // A missing id before the hidden one is named, in input order.
            const missingFirst = await call('post', `/rest/v1/sessions/${source.id}/copy`, {userIds: [99999999, other.id]}, mentorsOnly);
            expect(missingFirst.body).toMatchObject({message: 'errors.rest.userNotFound', params: {id: 99999999}});
            expect((await models['study_session'].getAllByKey('studyId', study.id)).length).toBe(before);
        } finally {
            await request(server.http).delete('/auth/api-tokens/' + mentorsOnly.token.id).set('Cookie', cookie);
        }
    });

    test('a session of a closed study cannot be copied', async () => {
        const closing = await models['study'].add({
            name: 'REST copy closed', workflowId: workflow.id, userId: adminId, template: false, enableEmailNotifications: false,
        }, {context: {stepDocuments: []}});
        try {
            const source = (await call('post', `/rest/v1/studies/${closing.id}/sessions`)).body.session;
            await models['study'].updateById(closing.id, {closed: new Date()}, {hooks: false});
            const res = await call('post', `/rest/v1/sessions/${source.id}/copy`, {userIds: [other.id]});
            expect(res.statusCode).toBe(400);
            expect(res.body.message).toBe('errors.studies.studyClosed');
        } finally {
            for (const session of await models['study_session'].getAllByKey('studyId', closing.id)) {
                await models['study_session'].deleteById(session.id);
            }
            await models['study'].deleteById(closing.id);
        }
    });

    test('a session that has not started cannot be finished', async () => {
        const waiting = await models['study_session'].add({studyId: study.id, userId: adminId});
        const res = await call('post', `/rest/v1/sessions/${waiting.id}/finish`);
        expect(res.statusCode).toBe(400);
        expect(res.body.message).toBe('errors.rest.sessionNotStarted');
        expect((await models['study_session'].getById(waiting.id)).end).toBeFalsy();
        expect((await call('post', `/rest/v1/sessions/${waiting.id}/start`)).statusCode).toBe(200);
        expect((await call('post', `/rest/v1/sessions/${waiting.id}/finish`)).statusCode).toBe(200);
    });

    test('copy raises only session limits above 0: 0 and null stay no limit', async () => {
        const limited = await models['study'].add({
            name: 'REST copy limits',
            workflowId: workflow.id,
            userId: adminId,
            template: false,
            multipleSubmit: true,
            limitSessions: 0,
            limitSessionsPerUser: 2,
            enableEmailNotifications: false,
        }, {context: {stepDocuments: []}});
        const limitsOf = async () => {
            const row = await models['study'].findOne({where: {id: limited.id}, raw: true});
            return {limitSessions: row.limitSessions, limitSessionsPerUser: row.limitSessionsPerUser};
        };
        try {
            const source = (await call('post', `/rest/v1/studies/${limited.id}/sessions`)).body.session;
            const first = await call('post', `/rest/v1/sessions/${source.id}/copy`, {userIds: [other.id]});
            expect(first.statusCode).toBe(201);
            expect(await limitsOf()).toEqual({limitSessions: 0, limitSessionsPerUser: 3});

            await models['study'].updateById(limited.id, {limitSessions: null, limitSessionsPerUser: 0});
            const second = await call('post', `/rest/v1/sessions/${source.id}/copy`, {userIds: [other.id]});
            expect(second.statusCode).toBe(201);
            expect(await limitsOf()).toEqual({limitSessions: null, limitSessionsPerUser: 0});
        } finally {
            for (const session of await models['study_session'].getAllByKey('studyId', limited.id)) {
                await models['study_session'].deleteById(session.id);
            }
            await models['study'].deleteById(limited.id);
        }
    });

    test('assessment returns the scores saved for each visible session', async () => {
        const graded = await models['study'].add({
            name: 'REST assessment study',
            workflowId: workflow.id,
            userId: adminId,
            template: false,
            enableEmailNotifications: false,
        }, {context: {stepDocuments: [{id: step.id, documentId: null, configuration: {configurationId: 4242}}]}});
        try {
            const session = (await call('post', `/rest/v1/studies/${graded.id}/sessions`)).body.session;
            const studyStep = (await models['study_step'].getAllByKey('studyId', graded.id))[0];
            const saved = await models['document_data'].add({
                userId: adminId,
                studySessionId: session.id,
                studyStepId: studyStep.id,
                key: 'assessment_result',
                value: [{name: 'clarity', score: 4}],
            });
            const res = await call('get', `/rest/v1/studies/${graded.id}/assessment?configurationId=4242`);
            expect(res.statusCode).toBe(200);
            expect(res.body.studyStepId).toBe(studyStep.id);
            expect(res.body.sessions).toHaveLength(1);
            expect(res.body.sessions[0].id).toBe(session.id);
            expect(res.body.sessions[0].scores).toEqual({clarity: 4});

            const other = await call('get', `/rest/v1/studies/${graded.id}/assessment?configurationId=1`);
            expect(other.statusCode).toBe(200);
            expect(other.body.studyStepId).toBeNull();
            expect(other.body.sessions[0].scores).toEqual({});

            const missing = await call('get', `/rest/v1/studies/${graded.id}/assessment`);
            expect(missing.statusCode).toBe(400);
            expect(missing.body.message).toBe('errors.rest.configurationIdRequired');
            await models['document_data'].deleteById(saved.id);
            await models['study_session'].deleteById(session.id);
        } finally {
            await models['study'].deleteById(graded.id);
        }
    });

    test('assessment scores, the fallback ones too, only come from rows the caller may read', async () => {
        const doc = await models['document'].add({name: 'REST assessment document', type: 1, userId: adminId});
        const graded = await models['study'].add({
            name: 'REST assessment read filter',
            workflowId: workflow.id,
            userId: adminId,
            template: false,
            enableEmailNotifications: false,
        }, {context: {stepDocuments: [{id: step.id, documentId: doc.id, configuration: {configurationId: 4243}}]}});
        // An admin's key without studies.fullAccess is narrowed: only the owner's own rows.
        const overview = (await request(server.http).post('/auth/api-tokens').set('Cookie', cookie)
            .send({name: 'assessment overview', rights: ['frontend.dashboard.session_overview.view']})).body;
        const rows = [];
        try {
            const studyStep = (await models['study_step'].getAllByKey('studyId', graded.id))[0];
            const scored = await models['study_session'].add({studyId: graded.id, userId: other.id});
            const unscored = await models['study_session'].add({studyId: graded.id, userId: other.id});
            rows.push(await models['document_data'].add({
                userId: other.id, studySessionId: scored.id, studyStepId: studyStep.id,
                key: 'assessment_result', value: [{name: 'clarity', score: 2}],
            }));
            // A document-level row of another user: the fallback for sessions without scores.
            const documentRow = await models['document_data'].add({
                userId: other.id, documentId: doc.id, studySessionId: null, studyStepId: null,
                key: 'assessment_result', value: [{name: 'clarity', score: 3}],
            });
            rows.push(documentRow);
            const scoresOf = async (token) => {
                const res = await call('get', `/rest/v1/studies/${graded.id}/assessment?configurationId=4243`, undefined, token);
                expect(res.statusCode).toBe(200);
                return Object.fromEntries(res.body.sessions.map((session) => [session.id, session.scores]));
            };

            expect(await scoresOf(full)).toEqual({[scored.id]: {clarity: 2}, [unscored.id]: {clarity: 3}});
            expect(await scoresOf(overview)).toEqual({[scored.id]: {}, [unscored.id]: {}});

            // Once the document row is the caller's own, it is the fallback for both sessions:
            // the other user's session row stays hidden.
            await models['document_data'].updateById(documentRow.id, {userId: adminId});
            expect(await scoresOf(overview)).toEqual({[scored.id]: {clarity: 3}, [unscored.id]: {clarity: 3}});
        } finally {
            for (const row of rows) {
                await models['document_data'].deleteById(row.id).catch(() => {});
            }
            for (const session of await models['study_session'].getAllByKey('studyId', graded.id)) {
                await models['study_session'].deleteById(session.id);
            }
            await models['study'].deleteById(graded.id);
            await models['document'].deleteById(doc.id);
            await request(server.http).delete('/auth/api-tokens/' + overview.token.id).set('Cookie', cookie);
        }
    });

    test('assessment: only an admin reads every user\'s scores; a teacher with studies.fullAccess gets own rows', async () => {
        const doc = await models['document'].add({name: 'REST assessment teacher document', type: 1, userId: adminId});
        const graded = await models['study'].add({
            name: 'REST assessment teacher',
            workflowId: workflow.id,
            userId: adminId,
            template: false,
            enableEmailNotifications: false,
        }, {context: {stepDocuments: [{id: step.id, documentId: doc.id, configuration: {configurationId: 4244}}]}});
        const teacher = await addResearcherUser(models);
        const teacherRole = await models['user_role'].findOne({where: {name: 'teacher'}, raw: true});
        const match = await models['user_role_matching'].create({userId: teacher.user.id, userRoleId: teacherRole.id, deleted: false});
        const teacherCookie = (await request(server.http).post('/auth/login')
            .send({username: teacher.user.email, password: teacher.password})).headers['set-cookie'];
        const teacherToken = (await request(server.http).post('/auth/api-tokens').set('Cookie', teacherCookie)
            .send({name: 'assessment teacher', rights: await allTokenRights(server, teacherCookie)})).body;
        const rows = [];
        try {
            expect(teacherToken.token.rights).toContain('frontend.dashboard.studies.fullAccess');
            const studyStep = (await models['study_step'].getAllByKey('studyId', graded.id))[0];
            const studentSession = await models['study_session'].add({studyId: graded.id, userId: other.id});
            const teacherSession = await models['study_session'].add({studyId: graded.id, userId: teacher.user.id});
            const unscored = await models['study_session'].add({studyId: graded.id, userId: other.id});
            rows.push(await models['document_data'].add({
                userId: other.id, studySessionId: studentSession.id, studyStepId: studyStep.id,
                key: 'assessment_result', value: [{name: 'clarity', score: 2}],
            }));
            rows.push(await models['document_data'].add({
                userId: teacher.user.id, studySessionId: teacherSession.id, studyStepId: studyStep.id,
                key: 'assessment_result', value: [{name: 'clarity', score: 5}],
            }));
            // Another user's document-level row: the fallback, but only for readers of every row.
            rows.push(await models['document_data'].add({
                userId: other.id, documentId: doc.id, studySessionId: null, studyStepId: null,
                key: 'assessment_result', value: [{name: 'clarity', score: 3}],
            }));
            const read = async (token) => {
                const res = await call('get', `/rest/v1/studies/${graded.id}/assessment?configurationId=4244`, undefined, token);
                expect(res.statusCode).toBe(200);
                return res.body.sessions;
            };
            const scoresOf = (sessions) => Object.fromEntries(sessions.map((session) => [session.id, session.scores]));

            expect(scoresOf(await read(full))).toEqual({
                [studentSession.id]: {clarity: 2}, [teacherSession.id]: {clarity: 5}, [unscored.id]: {clarity: 3},
            });
            // The teacher still sees every session of the study, but only their own scores.
            const teacherView = await read(teacherToken);
            expect(teacherView.map((session) => session.id).sort((a, b) => a - b))
                .toEqual([studentSession.id, teacherSession.id, unscored.id].sort((a, b) => a - b));
            expect(scoresOf(teacherView)).toEqual({
                [studentSession.id]: {}, [teacherSession.id]: {clarity: 5}, [unscored.id]: {},
            });
            // No other field carries a score: a session is its public fields plus scores.
            for (const session of teacherView) {
                expect(Object.keys(session).sort()).toEqual(['createdAt', 'end', 'hash', 'id', 'numberSteps', 'scores',
                    'start', 'studyId', 'studyStepId', 'userId']);
            }
        } finally {
            for (const row of rows) {
                await models['document_data'].deleteById(row.id).catch(() => {});
            }
            for (const session of await models['study_session'].getAllByKey('studyId', graded.id)) {
                await models['study_session'].deleteById(session.id);
            }
            await models['study'].deleteById(graded.id);
            await models['document'].deleteById(doc.id);
            await request(server.http).delete('/auth/api-tokens/' + teacherToken.token?.id).set('Cookie', teacherCookie);
            await models['user_role_matching'].destroy({where: {id: match.id}, force: true});
            await models['user'].deleteById(teacher.user.id);
        }
    });

    test('study sessions and assessment: a stranger is 403, a participant sees only their own, the owner all', async () => {
        const graded = await models['study'].add({
            name: 'REST assessment access',
            workflowId: workflow.id,
            userId: adminId,
            template: false,
            enableEmailNotifications: false,
        }, {context: {stepDocuments: [{id: step.id, documentId: null, configuration: {configurationId: 4245}}]}});
        const login = async (user) => (await request(server.http).post('/auth/login')
            .send({username: user.user.email, password: user.password})).headers['set-cookie'];
        const student = await addResearcherUser(models);
        const stranger = await addResearcherUser(models);
        const studentCookie = await login(student);
        const strangerCookie = await login(stranger);
        const studentToken = (await request(server.http).post('/auth/api-tokens').set('Cookie', studentCookie)
            .send({name: 'assessment student', rights: await allTokenRights(server, studentCookie)})).body;
        const strangerToken = (await request(server.http).post('/auth/api-tokens').set('Cookie', strangerCookie)
            .send({name: 'assessment stranger', rights: await allTokenRights(server, strangerCookie)})).body;
        const rows = [];
        try {
            expect(strangerToken.token.rights).not.toContain('frontend.dashboard.studies.fullAccess');
            const studyStep = (await models['study_step'].getAllByKey('studyId', graded.id))[0];
            const own = await models['study_session'].add({studyId: graded.id, userId: student.user.id});
            const theirs = await models['study_session'].add({studyId: graded.id, userId: other.id});
            rows.push(await models['document_data'].add({
                userId: student.user.id, studySessionId: own.id, studyStepId: studyStep.id,
                key: 'assessment_result', value: [{name: 'clarity', score: 4}],
            }));
            rows.push(await models['document_data'].add({
                userId: other.id, studySessionId: theirs.id, studyStepId: studyStep.id,
                key: 'assessment_result', value: [{name: 'clarity', score: 2}],
            }));
            const sessionsPath = `/rest/v1/studies/${graded.id}/sessions`;
            const assessmentPath = `/rest/v1/studies/${graded.id}/assessment?configurationId=4245`;

            // No relation to the study: refused like GET /studies/:idOrHash, by id and by hash.
            for (const path of [sessionsPath, assessmentPath, `/rest/v1/studies/${graded.hash}/sessions`]) {
                const res = await call('get', path, undefined, strangerToken);
                expect({path, status: res.statusCode, message: res.body.message})
                    .toEqual({path, status: 403, message: 'errors.rest.studyNoAccess'});
            }
            for (const path of ['/rest/v1/studies/99999999/sessions', '/rest/v1/studies/99999999/assessment?configurationId=4245']) {
                const res = await call('get', path, undefined, strangerToken);
                expect({path, status: res.statusCode}).toEqual({path, status: 404});
            }

            // A participant: their own session and their own scores only.
            const studentSessions = await call('get', sessionsPath, undefined, studentToken);
            expect(studentSessions.statusCode).toBe(200);
            expect(studentSessions.body.sessions.map((row) => row.id)).toEqual([own.id]);
            const studentScores = await call('get', assessmentPath, undefined, studentToken);
            expect(studentScores.statusCode).toBe(200);
            expect(studentScores.body.sessions.map((row) => [row.id, row.scores])).toEqual([[own.id, {clarity: 4}]]);

            // The admin owner with studies.fullAccess: every session and every score, unchanged.
            const ownerScores = await call('get', assessmentPath);
            expect(ownerScores.statusCode).toBe(200);
            expect(Object.fromEntries(ownerScores.body.sessions.map((row) => [row.id, row.scores])))
                .toEqual({[own.id]: {clarity: 4}, [theirs.id]: {clarity: 2}});

            // Once the participant's session is deleted they have no relation left to the study.
            await models['study_session'].deleteById(own.id);
            expect((await call('get', sessionsPath, undefined, studentToken)).statusCode).toBe(403);
        } finally {
            for (const row of rows) {
                await models['document_data'].deleteById(row.id).catch(() => {});
            }
            for (const session of await models['study_session'].getAllByKey('studyId', graded.id)) {
                await models['study_session'].deleteById(session.id);
            }
            await models['study'].deleteById(graded.id);
            await request(server.http).delete('/auth/api-tokens/' + studentToken.token?.id).set('Cookie', studentCookie);
            await request(server.http).delete('/auth/api-tokens/' + strangerToken.token?.id).set('Cookie', strangerCookie);
            await models['user'].deleteById(student.user.id);
            await models['user'].deleteById(stranger.user.id);
        }
    });

    test('a token with only the manager overview right can read sessions but not start one', async () => {
        const overview = (await request(server.http).post('/auth/api-tokens').set('Cookie', cookie)
            .send({name: 'overview only', rights: ['frontend.dashboard.session_overview.view']})).body;
        try {
            const session = (await call('post', `/rest/v1/studies/${study.id}/sessions`)).body.session;
            expect((await call('get', `/rest/v1/sessions/${session.id}`, undefined, overview)).statusCode).toBe(200);
            expect((await call('get', `/rest/v1/studies/${study.id}/sessions`, undefined, overview)).statusCode).toBe(200);
            expect((await call('get', '/rest/v1/sessions', undefined, overview)).statusCode).toBe(200);
            const start = await call('post', `/rest/v1/studies/${study.id}/sessions`, undefined, overview);
            expect(start.statusCode).toBe(403);
            expect(start.body.message).toBe('errors.rest.missingTokenRight');
        } finally {
            await request(server.http).delete('/auth/api-tokens/' + overview.token.id).set('Cookie', cookie);
        }
    });

    test('the study creator can delete a session of their study', async () => {
        const theirs = await models['study_session'].add({studyId: study.id, userId: other.id});
        const res = await call('delete', `/rest/v1/sessions/${theirs.id}`);
        expect(res.statusCode).toBe(200);
        expect((await call('get', `/rest/v1/sessions/${theirs.id}`)).statusCode).toBe(404);
        expect((await call('delete', '/rest/v1/sessions/99999999')).statusCode).toBe(404);
    });

    test('a new session is refused in a closed study and past the session limits', async () => {
        const limited = await models['study'].add({
            name: 'REST limited study',
            workflowId: workflow.id,
            userId: adminId,
            template: false,
            limitSessionsPerUser: 1,
            enableEmailNotifications: false,
        }, {context: {stepDocuments: []}});
        try {
            expect((await call('post', `/rest/v1/studies/${limited.id}/sessions`)).statusCode).toBe(201);
            const second = await call('post', `/rest/v1/studies/${limited.id}/sessions`);
            expect(second.statusCode).toBe(400);
            expect(second.body.message).toBe('errors.studies.sessionLimitPerUserExceeded');

            // Closed with an end date still in the future: the model's own check would let this through.
            await models['study'].updateById(limited.id, {limitSessionsPerUser: null, closed: true, end: new Date(Date.now() + 86400000)});
            const closed = await call('post', `/rest/v1/studies/${limited.id}/sessions`);
            expect(closed.statusCode).toBe(400);
            expect(closed.body.message).toBe('errors.studies.studyClosed');
        } finally {
            for (const session of await models['study_session'].getAllByKey('studyId', limited.id)) {
                await models['study_session'].deleteById(session.id);
            }
            await models['study'].deleteById(limited.id);
        }
    });

    test('an existing session gets the same study checks as a new one, but not the session limits', async () => {
        const later = await models['study'].add({
            name: 'REST existing session checks',
            workflowId: workflow.id,
            userId: adminId,
            template: false,
            limitSessionsPerUser: 1,
            enableEmailNotifications: false,
        }, {context: {stepDocuments: []}});
        // Sessions made the way the dashboard pre-creates them: no start time yet.
        const addSession = (studyId) => models['study_session'].create(
            {studyId, userId: adminId, hash: require('crypto').randomUUID(), deleted: false}, {hooks: false});
        try {
            // The limit is 1 per user and this session is that one: starting it is not refused.
            const waiting = await addSession(later.id);
            const started = await call('post', `/rest/v1/sessions/${waiting.id}/start`);
            expect(started.statusCode).toBe(200);
            expect(started.body.session.start).toBeTruthy();

            await call('post', `/rest/v1/sessions/${waiting.id}/finish`);
            const finished = await call('post', `/rest/v1/sessions/${waiting.id}/start`);
            expect(finished.statusCode).toBe(400);
            expect(finished.body.message).toBe('errors.studies.studySession.alreadyFinished');

            await models['study'].updateById(later.id, {limitSessionsPerUser: null, start: new Date(Date.now() + 86400000)});
            const early = await addSession(later.id);
            const notYet = await call('post', `/rest/v1/sessions/${early.id}/start`);
            expect(notYet.statusCode).toBe(400);
            expect(notYet.body.message).toBe('errors.studies.studyNotStarted');

            await models['study'].updateById(later.id, {start: new Date(Date.now() - 86400000), closed: true, end: new Date(Date.now() + 86400000)});
            const closed = await call('post', `/rest/v1/sessions/${early.id}/start`);
            expect(closed.statusCode).toBe(400);
            expect(closed.body.message).toBe('errors.studies.studyClosed');

            await models['study'].updateById(later.id, {closed: null, template: true});
            const onTemplate = await call('post', `/rest/v1/sessions/${early.id}/start`);
            expect(onTemplate.statusCode).toBe(400);
            expect(onTemplate.body.message).toBe('errors.rest.studyNotEditable');
            expect((await models['study_session'].getById(early.id)).start).toBe(null);
        } finally {
            for (const session of await models['study_session'].getAllByKey('studyId', later.id)) {
                await models['study_session'].deleteById(session.id);
            }
            await models['study'].deleteById(later.id);
        }
    });

    test('two starts of the same session at once set the start time once and send one email', async () => {
        const mailed = await models['study'].add({
            name: 'REST concurrent start',
            workflowId: workflow.id,
            userId: adminId,
            template: false,
            enableEmailNotifications: true,
        }, {context: {stepDocuments: []}});
        // A session made the way the dashboard pre-creates it: no start time yet.
        const waiting = await models['study_session'].create(
            {studyId: mailed.id, userId: adminId, hash: require('crypto').randomUUID(), deleted: false}, {hooks: false});
        const original = server.sendMail;
        const subjects = [];
        server.sendMail = async (to, subject) => {
            subjects.push(subject);
        };
        try {
            const answers = await Promise.all([1, 2].map(() => call('post', `/rest/v1/sessions/${waiting.id}/start`)));
            expect(answers.map((answer) => answer.statusCode)).toEqual([200, 200]);
            // The second waits for the first, then gets the session with the first one's start time.
            expect(answers[0].body.session.start).toBeTruthy();
            expect(answers[1].body.session.start).toBe(answers[0].body.session.start);
            const stored = await models['study_session'].findByPk(waiting.id, {raw: true});
            expect(new Date(stored.start).toISOString()).toBe(new Date(answers[0].body.session.start).toISOString());
            // The email goes out after commit, before the answer is sent.
            expect(subjects).toHaveLength(1);
        } finally {
            server.sendMail = original;
            await models['study_session'].deleteById(waiting.id);
            await models['study'].deleteById(mailed.id);
        }
    });

    test('two finishes of the same session at once: one finishes it, the other is told it is finished', async () => {
        const session = (await call('post', `/rest/v1/studies/${study.id}/sessions`)).body.session;
        const answers = await Promise.all([1, 2].map(() => call('post', `/rest/v1/sessions/${session.id}/finish`)));
        expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 400]);
        const refused = answers.find((answer) => answer.statusCode === 400);
        expect(refused.body.message).toBe('errors.studies.studySession.alreadyFinished');
    });

    test('the creator of an assignment study may copy its sessions without studies.fullAccess', async () => {
        // Like a review study: created by the token owner, userId is the assignment user.
        const assigned = await models['study'].add({
            name: 'REST copy by creator',
            workflowId: workflow.id,
            userId: other.id,
            createdByUserId: adminId,
            template: false,
            enableEmailNotifications: false,
        }, {context: {stepDocuments: []}});
        const narrow = (await request(server.http).post('/auth/api-tokens').set('Cookie', cookie)
            .send({name: 'copy by creator', rights: ['frontend.dashboard.studies.view', 'backend.socket.user.getUsers.all']})).body;
        try {
            const source = await models['study_session'].create(
                {studyId: assigned.id, userId: other.id, hash: require('crypto').randomUUID(), deleted: false}, {hooks: false});
            const copy = await call('post', `/rest/v1/sessions/${source.id}/copy`, {userIds: [adminId]}, narrow);
            expect(copy.statusCode).toBe(201);
        } finally {
            await request(server.http).delete('/auth/api-tokens/' + narrow.token.id).set('Cookie', cookie);
            for (const session of await models['study_session'].getAllByKey('studyId', assigned.id)) {
                await models['study_session'].deleteById(session.id);
            }
            await models['study'].deleteById(assigned.id);
        }
    });

    test('unknown study and session are 404', async () => {
        expect((await call('get', '/rest/v1/studies/99999999/sessions')).statusCode).toBe(404);
        expect((await call('post', '/rest/v1/studies/99999999/sessions')).statusCode).toBe(404);
        expect((await call('post', '/rest/v1/sessions/99999999/finish')).statusCode).toBe(404);
        expect((await call('post', '/rest/v1/sessions/99999999/copy', {userIds: [other.id]})).statusCode).toBe(404);
    });

    test('a token without the sessions right is 403, and copy needs the manage right', async () => {
        const mint = async (rights) => (await request(server.http)
            .post('/auth/api-tokens').set('Cookie', cookie).send({name: 'sessions scoped', rights})).body;
        const none = await mint(['frontend.dashboard.submissions.view']);
        const viewOnly = await mint(['frontend.dashboard.my_sessions.view']);
        try {
            const denied = await call('get', '/rest/v1/sessions', undefined, none);
            expect(denied.statusCode).toBe(403);
            expect(denied.body.message).toBe('errors.rest.missingTokenRight');
            const source = (await call('post', `/rest/v1/studies/${study.id}/sessions`, undefined, viewOnly)).body.session;
            const copy = await call('post', `/rest/v1/sessions/${source.id}/copy`, {userIds: [other.id]}, viewOnly);
            expect(copy.statusCode).toBe(403);
            expect(copy.body.message).toBe('errors.rest.missingTokenRight');
        } finally {
            for (const token of [none, viewOnly]) {
                await request(server.http).delete('/auth/api-tokens/' + token.token.id).set('Cookie', cookie);
            }
        }
    });
});
