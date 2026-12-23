const request = require('supertest');
const Server = require('../webserver/Server.js');
const {addResearcherUser, enableRestForTests, allTokenRights} = require('./utils.js');

const PORT = 3187;
const ADD_SINGLE = 'frontend.dashboard.studies.addSingleAssignments';
const ADD_BULK = 'frontend.dashboard.studies.addBulkAssignments';
const FULL_ACCESS = 'frontend.dashboard.studies.fullAccess';

/**
 * Who may add reviewers with POST /rest/v1/review-assignments: adding to an existing study needs
 * the study manage rule (its creator, or studies.canManageStudies, which admins hold), and every
 * named reviewer must be a user the key may list.
 */
describe('REST review assignments: study and reviewer access', () => {
    let server;
    let models;
    let cookie;
    let adminId;
    let adminToken;
    let mentorsOnlyToken;
    let teacher;
    let teacherToken;
    let teacherRoleMatch;
    let mentorRoleMatch;
    const addedRoleRights = [];
    let plainUser;
    let mentorUser;
    let workflow;
    let workflowStep;
    let template;
    let adminDoc;
    let adminStudy;
    let teacherStudy;

    const login = async (email, password) => (await request(server.http).post('/auth/login')
        .send({username: email, password})).headers['set-cookie'];

    const newToken = async (ownerCookie, name, rights) => {
        const res = await request(server.http).post('/auth/api-tokens').set('Cookie', ownerCookie).send({name, rights});
        expect(res.statusCode).toBe(201);
        return {secret: res.body.secret, id: res.body.token.id, rights: res.body.token.rights};
    };

    const addStudy = (name, userId, extra = {}) => models['study'].add({
        name,
        workflowId: workflow.id,
        userId,
        template: false,
        enableEmailNotifications: false,
        ...extra,
    }, {context: {stepDocuments: []}});

    function post(body, token) {
        return request(server.http)
            .post('/rest/v1/review-assignments')
            .set('Authorization', 'Bearer ' + token.secret)
            .send(body);
    }

    const sessionCount = async (studyId) => (await models['study_session'].getAllByKey('studyId', studyId)).length;
    const assignmentStudyCount = () => models['study'].count({
        where: {workflowId: workflow.id, template: false, deleted: false},
    });

    beforeAll(async () => {
        server = new Server();
        server.start(PORT);
        await server.devAdminReady;
        models = server.db.models;
        await enableRestForTests(models);

        const adminLogin = await request(server.http)
            .post('/auth/login')
            .send({username: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PWD});
        expect(adminLogin.statusCode).toBe(200);
        cookie = adminLogin.headers['set-cookie'];
        adminId = adminLogin.body.user.id;
        adminToken = await newToken(cookie, 'review access admin', await allTokenRights(server, cookie));
        // An admin key that may list mentors only: the plain `user` role is not on its user list.
        mentorsOnlyToken = await newToken(cookie, 'review access mentors only', [
            ADD_SINGLE, ADD_BULK, 'backend.socket.user.getUsers.mentor',
        ]);

        // A teacher (studies.fullAccess, may list students and mentors) who also gets the add rights,
        // in the test database only.
        const teacherRole = await models['user_role'].findOne({where: {name: 'teacher'}, raw: true});
        const mentorRole = await models['user_role'].findOne({where: {name: 'mentor'}, raw: true});
        for (const right of [ADD_SINGLE, ADD_BULK]) {
            const has = await models['role_right_matching'].findOne({
                where: {userRoleId: teacherRole.id, userRightName: right}, raw: true,
            });
            if (!has) {
                await models['role_right_matching'].create({userRoleId: teacherRole.id, userRightName: right, deleted: false});
                addedRoleRights.push({userRoleId: teacherRole.id, userRightName: right});
            }
        }
        const teacherUser = await addResearcherUser(models);
        teacher = teacherUser.user;
        teacherRoleMatch = await models['user_role_matching'].create({userId: teacher.id, userRoleId: teacherRole.id, deleted: false});
        const teacherCookie = await login(teacher.email, teacherUser.password);
        teacherToken = await newToken(teacherCookie, 'review access teacher', await allTokenRights(server, teacherCookie));
        teacherToken.cookie = teacherCookie;
        expect(teacherToken.rights).toEqual(expect.arrayContaining([FULL_ACCESS, ADD_SINGLE, ADD_BULK]));
        expect(teacherToken.rights).not.toContain('frontend.dashboard.studies.canManageStudies');

        plainUser = (await addResearcherUser(models)).user;
        mentorUser = (await addResearcherUser(models)).user;
        mentorRoleMatch = await models['user_role_matching'].create({userId: mentorUser.id, userRoleId: mentorRole.id, deleted: false});

        workflow = await models['workflow'].add({
            name: 'REST review access workflow',
            description: 'workflow for rest review access',
            userId: adminId,
        });
        workflowStep = await models['workflow_step'].add({
            name: 'review',
            workflowId: workflow.id,
            stepType: 1,
            workflowStepPrevious: null,
            allowBackward: false,
            configuration: {},
        });
        template = await models['study'].add({
            name: 'REST review access template',
            description: 'template description',
            workflowId: workflow.id,
            userId: adminId,
            template: true,
            collab: false,
            resumable: false,
            multipleSubmit: false,
            enableEmailNotifications: false,
        }, {context: {stepDocuments: []}});
        adminDoc = await models['document'].add({name: 'review access essay', type: 1, userId: adminId});
        adminStudy = await addStudy('REST review access admin study', adminId, {limitSessions: 1});
        teacherStudy = await addStudy('REST review access teacher study', teacher.id);
    });

    afterAll(async () => {
        const studies = await models['study'].findAll({where: {workflowId: workflow.id, deleted: false}, raw: true});
        for (const study of studies) {
            for (const session of await models['study_session'].getAllByKey('studyId', study.id)) {
                await models['study_session'].deleteById(session.id);
            }
            await models['study'].deleteById(study.id);
        }
        await models['document'].deleteById(adminDoc.id);
        await models['workflow_step'].deleteById(workflowStep.id);
        await models['workflow'].deleteById(workflow.id);
        for (const token of [adminToken, mentorsOnlyToken]) {
            await request(server.http).delete('/auth/api-tokens/' + token.id).set('Cookie', cookie);
        }
        await request(server.http).delete('/auth/api-tokens/' + teacherToken.id).set('Cookie', teacherToken.cookie);
        for (const match of [teacherRoleMatch, mentorRoleMatch]) {
            await models['user_role_matching'].destroy({where: {id: match.id}, force: true});
        }
        for (const row of addedRoleRights) {
            await models['role_right_matching'].destroy({where: row, force: true});
        }
        for (const user of [teacher, plainUser, mentorUser]) {
            await models['user'].deleteById(user.id);
        }
        server.stop();
    });

    describe('adding reviewers to an existing study', () => {
        test('the study owner adds a reviewer', async () => {
            const before = await sessionCount(teacherStudy.id);
            const res = await post({studyId: teacherStudy.id, reviewers: [mentorUser.id]}, teacherToken);
            expect(res.statusCode).toBe(201);
            expect(res.body.studies[0].sessions.map((session) => session.userId)).toEqual([mentorUser.id]);
            expect(await sessionCount(teacherStudy.id)).toBe(before + 1);
        });

        test('studies.fullAccess alone does not let another user add reviewers: 403, nothing written', async () => {
            const before = await sessionCount(adminStudy.id);
            for (const dryRun of [false, true]) {
                const res = await post({studyId: adminStudy.id, reviewers: [mentorUser.id], dryRun}, teacherToken);
                expect(res.statusCode).toBe(403);
                expect(res.body.message).toBe('errors.rest.studyNoAccess');
            }
            expect(await sessionCount(adminStudy.id)).toBe(before);
            expect((await models['study'].getById(adminStudy.id)).limitSessions).toBe(1);
        });

        test('the rights are checked before the reviewers, so an unknown study still answers 404 first', async () => {
            const res = await post({studyId: 99999999, reviewers: [plainUser.id]}, teacherToken);
            expect(res.statusCode).toBe(404);
            expect(res.body.message).toBe('errors.rest.studyNotFound');
            // Someone else's study with a reviewer the key cannot list: the 403 comes first.
            const other = await post({studyId: adminStudy.id, reviewers: [plainUser.id]}, teacherToken);
            expect(other.statusCode).toBe(403);
            expect(other.body.message).toBe('errors.rest.studyNoAccess');
        });

        test('an admin adds reviewers to another user\'s study', async () => {
            const before = await sessionCount(teacherStudy.id);
            const res = await post({studyId: teacherStudy.id, reviewers: [plainUser.id]}, adminToken);
            expect(res.statusCode).toBe(201);
            expect(res.body.studies[0].sessions.map((session) => session.userId)).toEqual([plainUser.id]);
            expect(await sessionCount(teacherStudy.id)).toBe(before + 1);
        });

        test('a reviewer the key may not list is answered like an unknown user, also in a dry run', async () => {
            const before = await sessionCount(teacherStudy.id);
            for (const dryRun of [false, true]) {
                for (const reviewers of [[plainUser.id], [mentorUser.id, plainUser.id]]) {
                    const res = await post({studyId: teacherStudy.id, reviewers, dryRun}, teacherToken);
                    expect(res.statusCode).toBe(404);
                    expect(res.body).toMatchObject({message: 'errors.rest.reviewerNotFound', params: {id: plainUser.id}});
                }
            }
            const unknown = await post({studyId: teacherStudy.id, reviewers: [99999999]}, teacherToken);
            expect(unknown.statusCode).toBe(404);
            expect(unknown.body).toMatchObject({message: 'errors.rest.reviewerNotFound', params: {id: 99999999}});
            expect(await sessionCount(teacherStudy.id)).toBe(before);
        });

        test('the first unknown or hidden reviewer in input order is named, so params.id does not tell which hidden ids exist', async () => {
            const before = await sessionCount(teacherStudy.id);
            for (const dryRun of [false, true]) {
                for (const [reviewers, named] of [
                    [[plainUser.id, 99999999], plainUser.id],
                    [[plainUser.id, mentorUser.id], plainUser.id],
                    [[99999999, plainUser.id], 99999999],
                ]) {
                    const res = await post({studyId: teacherStudy.id, reviewers, dryRun}, teacherToken);
                    expect({reviewers, dryRun, status: res.statusCode, body: res.body}).toEqual({
                        reviewers, dryRun, status: 404,
                        body: expect.objectContaining({message: 'errors.rest.reviewerNotFound', params: {id: named}}),
                    });
                }
            }
            expect(await sessionCount(teacherStudy.id)).toBe(before);
        });
    });

    describe('creating review assignments from a template', () => {
        test('everyReviewer: a reviewer the key may not list is 404, nothing written, also in a dry run', async () => {
            const before = await assignmentStudyCount();
            for (const dryRun of [false, true]) {
                const res = await post({
                    templateId: template.id, items: [adminDoc.id], reviewers: [mentorUser.id, plainUser.id], dryRun,
                }, mentorsOnlyToken);
                expect(res.statusCode).toBe(404);
                expect(res.body).toMatchObject({message: 'errors.rest.reviewerNotFound', params: {id: plainUser.id}});
            }
            expect(await assignmentStudyCount()).toBe(before);
        });

        test('byCount: a reviewer the key may not list is 404, nothing written, also in a dry run', async () => {
            const before = await assignmentStudyCount();
            for (const dryRun of [false, true]) {
                const res = await post({
                    templateId: template.id, items: [adminDoc.id], mode: 'byCount',
                    counts: [{userId: plainUser.id, items: 1}], dryRun,
                }, mentorsOnlyToken);
                expect(res.statusCode).toBe(404);
                expect(res.body).toMatchObject({message: 'errors.rest.reviewerNotFound', params: {id: plainUser.id}});
            }
            expect(await assignmentStudyCount()).toBe(before);
        });

        test('everyReviewer and byCount name the hidden reviewer also when the next id does not exist', async () => {
            const before = await assignmentStudyCount();
            for (const dryRun of [false, true]) {
                const every = await post({
                    templateId: template.id, items: [adminDoc.id], reviewers: [plainUser.id, 99999999], dryRun,
                }, mentorsOnlyToken);
                expect(every.statusCode).toBe(404);
                expect(every.body).toMatchObject({message: 'errors.rest.reviewerNotFound', params: {id: plainUser.id}});
                const byCount = await post({
                    templateId: template.id, items: [adminDoc.id], mode: 'byCount',
                    counts: [{userId: plainUser.id, items: 1}, {userId: 99999999, items: 1}], dryRun,
                }, mentorsOnlyToken);
                expect(byCount.statusCode).toBe(404);
                expect(byCount.body).toMatchObject({message: 'errors.rest.reviewerNotFound', params: {id: plainUser.id}});
            }
            expect(await assignmentStudyCount()).toBe(before);
        });

        test('a key with the add right but no user list right may name no reviewer; getUsers.all is enough', async () => {
            const body = {templateId: template.id, items: [adminDoc.id], reviewers: [plainUser.id], dryRun: true};
            const addOnly = await newToken(cookie, 'review access add only', [ADD_SINGLE]);
            const addAndList = await newToken(cookie, 'review access add and list', [ADD_SINGLE, 'backend.socket.user.getUsers.all']);
            try {
                const refused = await post(body, addOnly);
                expect(refused.statusCode).toBe(404);
                expect(refused.body).toMatchObject({message: 'errors.rest.reviewerNotFound', params: {id: plainUser.id}});
                const allowed = await post(body, addAndList);
                expect(allowed.statusCode).toBe(200);
                expect(allowed.body.plan).toEqual([{itemId: adminDoc.id, reviewerIds: [plainUser.id]}]);
            } finally {
                for (const token of [addOnly, addAndList]) {
                    await request(server.http).delete('/auth/api-tokens/' + token.id).set('Cookie', cookie);
                }
            }
        });

        test('a reviewer the key may list works in everyReviewer and byCount', async () => {
            const dry = await post({templateId: template.id, items: [adminDoc.id], reviewers: [mentorUser.id], dryRun: true},
                mentorsOnlyToken);
            expect(dry.statusCode).toBe(200);
            expect(dry.body.plan).toEqual([{itemId: adminDoc.id, reviewerIds: [mentorUser.id]}]);

            const before = await assignmentStudyCount();
            const single = await post({templateId: template.id, items: [adminDoc.id], reviewers: [mentorUser.id]},
                mentorsOnlyToken);
            expect(single.statusCode).toBe(201);
            expect(single.body.studies[0].sessions.map((session) => session.userId)).toEqual([mentorUser.id]);

            const byCount = await post({
                templateId: template.id, items: [adminDoc.id], mode: 'byCount', counts: [{userId: mentorUser.id, items: 1}],
            }, mentorsOnlyToken);
            expect(byCount.statusCode).toBe(201);
            expect(byCount.body.studies[0].sessions.map((session) => session.userId)).toEqual([mentorUser.id]);
            expect(await assignmentStudyCount()).toBe(before + 2);
        });
    });
});
