const request = require('supertest');
const Server = require('../webserver/Server.js');
const {enableRestForTests, allTokenRights, addResearcherUser} = require('./utils.js');

const PORT = 3132;

/**
 * Make one model method fail on its nth call, then call through again: a stand-in for a crash or
 * error halfway through a bulk write, after the first items are already written.
 *
 * @param {Object} model the model to spy on
 * @param {string} method the method name
 * @param {number} nth the call that throws
 * @returns {Object} the Jest spy
 */
function failOnCall(model, method, nth) {
    const original = model[method].bind(model);
    let calls = 0;
    return jest.spyOn(model, method).mockImplementation(async (...args) => {
        calls += 1;
        if (calls === nth) {
            throw new Error('simulated failure halfway');
        }
        return original(...args);
    });
}
// The smallest valid ZIP file: an empty archive.
const EMPTY_ZIP = Buffer.from([0x50, 0x4b, 0x05, 0x06, ...new Array(18).fill(0)]);

/** Assignments, submission upload, and template text over REST. */
describe('REST coursework', () => {
    let server;
    let models;
    let cookie;
    let full;
    let student;
    let studentCookie;
    let studentToken;
    let validation;
    let project;

    beforeAll(async () => {
        server = new Server();
        server.start(PORT);
        await server.devAdminReady;
        models = server.db.models;
        await enableRestForTests(models);
        const login = await request(server.http)
            .post('/auth/login')
            .send({username: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PWD});
        cookie = login.headers['set-cookie'];
        full = (await request(server.http).post('/auth/api-tokens').set('Cookie', cookie)
            .send({name: 'coursework tests', rights: await allTokenRights(server, cookie)})).body;
        student = await addResearcherUser(models);
        studentCookie = (await request(server.http).post('/auth/login')
            .send({username: student.user.email, password: student.password})).headers['set-cookie'];
        studentToken = (await request(server.http).post('/auth/api-tokens').set('Cookie', studentCookie)
            .send({name: 'student', rights: await allTokenRights(server, studentCookie)})).body;
        project = await models['project'].add({name: 'REST coursework project', userId: full.token.userId, public: true});
        validation = await models['configuration'].add({
            name: 'REST any zip', description: '', userId: full.token.userId, type: 1,
            content: {rules: {additionalFilesAreAllowed: true, requiredFiles: []}},
        });
    });

    afterAll(async () => {
        await models['configuration'].deleteById(validation.id);
        await models['project'].deleteById(project.id);
        await request(server.http).delete('/auth/api-tokens/' + full.token.id).set('Cookie', cookie);
        await request(server.http).delete('/auth/api-tokens/' + studentToken.token.id).set('Cookie', studentCookie);
        await models['user'].deleteById(student.user.id);
        server.stop();
    });

    function call(method, path, body, token = full) {
        const req = request(server.http)[method](path).set('Authorization', 'Bearer ' + token.secret);
        return body === undefined ? req : req.send(body);
    }

    describe('assignments', () => {
        test('create shared with a user, list for that user, edit, close, delete when empty', async () => {
            const created = await call('post', '/rest/v1/assignments', {
                name: 'REST essay', validationConfigurationId: validation.id, maxRevisions: 1,
                shareWith: {users: [student.user.id]},
            });
            expect(created.statusCode).toBe(201);
            const assignment = created.body.assignment;
            expect(assignment.userId).toBe(full.token.userId);
            expect(assignment.shareWith.users).toEqual([student.user.id]);

            const seen = await call('get', '/rest/v1/assignments', undefined, studentToken);
            expect(seen.body.assignments.map((row) => row.id)).toContain(assignment.id);
            expect((await call('patch', '/rest/v1/assignments/' + assignment.id, {name: 'x'}, studentToken)).statusCode).toBe(403);

            const edited = await call('patch', '/rest/v1/assignments/' + assignment.id, {name: 'REST essay 2', shareWith: {roles: ['user']}});
            expect(edited.body.assignment.name).toBe('REST essay 2');
            expect(edited.body.assignment.shareWith.users).toEqual([]);
            expect(edited.body.assignment.shareWith.roles).toHaveLength(1);

            const closed = await call('post', '/rest/v1/assignments/' + assignment.id + '/close');
            expect(closed.body.assignment.closed).toBeTruthy();
            expect((await call('post', '/rest/v1/assignments/' + assignment.id + '/close')).statusCode).toBe(400);
            expect((await call('delete', '/rest/v1/assignments/' + assignment.id)).statusCode).toBe(200);
        });

        test('shareWith only for the owner or with assignments.viewAll; a share recipient does not see it', async () => {
            const peer = await addResearcherUser(models);
            const created = [];
            try {
                expect(studentToken.token.rights).not.toContain('frontend.dashboard.assignments.viewAll');
                const shared = (await call('post', '/rest/v1/assignments', {
                    name: 'REST shared twice', shareWith: {users: [student.user.id, peer.user.id]},
                })).body.assignment;
                created.push([shared.id, full]);
                expect([...shared.shareWith.users].sort((a, b) => a - b))
                    .toEqual([student.user.id, peer.user.id].sort((a, b) => a - b));

                // The recipient sees the assignment, but not who else it is shared with.
                const listed = (await call('get', '/rest/v1/assignments', undefined, studentToken)).body.assignments
                    .find((row) => row.id === shared.id);
                expect(listed).toBeDefined();
                expect(listed).not.toHaveProperty('shareWith');
                const one = await call('get', '/rest/v1/assignments/' + shared.id, undefined, studentToken);
                expect(one.statusCode).toBe(200);
                expect(one.body.assignment).not.toHaveProperty('shareWith');

                // The student's own assignment: they see its list, and so does a viewAll key of another user.
                const own = await call('post', '/rest/v1/assignments', {
                    name: 'REST student own', shareWith: {users: [peer.user.id]},
                }, studentToken);
                expect(own.statusCode).toBe(201);
                created.push([own.body.assignment.id, studentToken]);
                expect(own.body.assignment.shareWith.users).toEqual([peer.user.id]);
                const ownListed = (await call('get', '/rest/v1/assignments', undefined, studentToken)).body.assignments
                    .find((row) => row.id === own.body.assignment.id);
                expect(ownListed.shareWith.users).toEqual([peer.user.id]);
                const byViewAll = await call('get', '/rest/v1/assignments/' + own.body.assignment.id);
                expect(byViewAll.body.assignment.shareWith.users).toEqual([peer.user.id]);
            } finally {
                for (const [id, token] of created) {
                    await call('delete', '/rest/v1/assignments/' + id, undefined, token);
                }
                await models['user'].deleteById(peer.user.id);
            }
        });

        test('without projectId an assignment goes into the default project', async () => {
            const systemDefault = parseInt(await models['setting'].get('projects.default'), 10);
            const res = await call('post', '/rest/v1/assignments', {name: 'REST default project assignment'});
            expect(res.statusCode).toBe(201);
            expect(res.body.assignment.projectId).toBe(systemDefault);
            await call('delete', '/rest/v1/assignments/' + res.body.assignment.id);
        });

        test('bad fields and unknown shares are refused', async () => {
            expect((await call('post', '/rest/v1/assignments', {name: ''})).statusCode).toBe(400);
            expect((await call('post', '/rest/v1/assignments', {name: 'x', maxRevisions: -2})).statusCode).toBe(400);
            expect((await call('post', '/rest/v1/assignments', {name: 'x', shareWith: {roles: ['nobody']}})).statusCode).toBe(404);
            expect((await call('post', '/rest/v1/assignments', {name: 'x', validationConfigurationId: 99999999})).statusCode).toBe(400);
        });

        test('ids may be strings of digits: they are stored as numbers and owner checks still work', async () => {
            const role = (await models['user_role'].getAll({attributes: ['id', 'name']})).find((row) => row.name === 'user');
            const res = await call('post', '/rest/v1/assignments', {
                name: 'REST string ids', projectId: String(project.id), validationConfigurationId: String(validation.id),
                maxRevisions: '2', shareWith: {users: [String(student.user.id)], roles: [String(role.id)]},
            });
            expect(res.statusCode).toBe(201);
            const assignment = res.body.assignment;
            try {
                expect(assignment).toMatchObject({projectId: project.id, validationConfigurationId: validation.id, maxRevisions: 2});
                expect(assignment.shareWith).toEqual({roles: [role.id], users: [student.user.id]});
                const row = await models['assignment'].getById(assignment.id);
                expect([row.projectId, row.validationConfigurationId, row.maxRevisions]).toEqual([project.id, validation.id, 2]);
                // The share by a string id works: the student sees it, but cannot change it.
                const seen = await call('get', '/rest/v1/assignments', undefined, studentToken);
                expect(seen.body.assignments.map((one) => one.id)).toContain(assignment.id);
                expect((await call('patch', '/rest/v1/assignments/' + assignment.id, {projectId: String(project.id)}, studentToken)).statusCode).toBe(403);
                const patched = await call('patch', '/rest/v1/assignments/' + assignment.id, {validationConfigurationId: null, projectId: '0' + project.id});
                expect(patched.statusCode).toBe(200);
                expect(patched.body.assignment).toMatchObject({projectId: project.id, validationConfigurationId: null});
            } finally {
                await call('delete', '/rest/v1/assignments/' + assignment.id);
            }
        });

        test('ids of 0, signed, decimal, blank, or too large are refused', async () => {
            const bad = [0, '0', -1, '-1', '', ' 5', '1.0', 1.5, true, '2147483648', 2147483648];
            for (const value of bad) {
                for (const body of [{projectId: value}, {validationConfigurationId: value}, {shareWith: {users: [value]}}]) {
                    const res = await call('post', '/rest/v1/assignments', {name: 'REST bad id', ...body});
                    expect({body, status: res.statusCode, message: res.body.message})
                        .toEqual({body, status: 400, message: 'errors.rest.invalidAssignmentField'});
                }
            }
            for (const role of [0, -1, '', true]) {
                const res = await call('post', '/rest/v1/assignments', {name: 'REST bad role', shareWith: {roles: [role]}});
                expect({role, status: res.statusCode}).toEqual({role, status: 400});
            }
            for (const maxRevisions of ['-2', '1.5', '', true, ' 2', '2 ']) {
                const res = await call('post', '/rest/v1/assignments', {name: 'REST bad revisions', maxRevisions});
                expect({maxRevisions, status: res.statusCode}).toEqual({maxRevisions, status: 400});
            }
        });
    });

    describe('submission upload', () => {
        let assignment;

        beforeAll(async () => {
            assignment = (await call('post', '/rest/v1/assignments', {
                name: 'REST upload assignment', validationConfigurationId: validation.id, maxRevisions: 0, projectId: project.id,
                notifyOnSubmissionUpload: false, shareWith: {users: [student.user.id]},
            })).body.assignment;
        });

        test('a student uploads their own submission; a second one goes past maxRevisions', async () => {
            const res = await request(server.http)
                .post('/rest/v1/submissions')
                .set('Authorization', 'Bearer ' + studentToken.secret)
                .field('assignmentId', String(assignment.id))
                .attach('files', EMPTY_ZIP, 'essay.zip');
            expect(res.statusCode).toBe(201);
            expect(res.body.submission.userId).toBe(student.user.id);
            expect(res.body.submission.documents).toHaveLength(1);

            const again = await request(server.http)
                .post('/rest/v1/submissions')
                .set('Authorization', 'Bearer ' + studentToken.secret)
                .field('assignmentId', String(assignment.id))
                .attach('files', EMPTY_ZIP, 'essay2.zip');
            expect(again.statusCode).toBe(400);
            expect(again.body.message).toBe('errors.assignment.maxRevisionsReached');

            const blocked = await call('delete', '/rest/v1/assignments/' + assignment.id);
            expect(blocked.statusCode).toBe(400);
            expect(blocked.body.message).toBe('errors.rest.assignmentHasSubmissions');
        });

        test('uploading for someone else needs uploadForOthers', async () => {
            const res = await request(server.http)
                .post('/rest/v1/submissions')
                .set('Authorization', 'Bearer ' + studentToken.secret)
                .field('assignmentId', String(assignment.id))
                .field('userId', String(full.token.userId))
                .attach('files', EMPTY_ZIP, 'not-mine.zip');
            expect(res.statusCode).toBe(403);
        });

        test('a projectId must be an own or public project', async () => {
            const privateProject = await models['project'].add({name: 'REST student private', userId: student.user.id, public: false});
            try {
                for (const projectId of [99999999, privateProject.id]) {
                    const res = await request(server.http)
                        .post('/rest/v1/submissions')
                        .set('Authorization', 'Bearer ' + full.secret)
                        .field('validationConfigurationId', String(validation.id))
                        .field('projectId', String(projectId))
                        .attach('files', EMPTY_ZIP, 'project.zip');
                    expect({projectId, status: res.statusCode, message: res.body.message})
                        .toEqual({projectId, status: 400, message: 'errors.rest.invalidProjectId'});
                }
            } finally {
                await models['project'].deleteById(privateProject.id);
            }
        });

        test('an unknown assignment is 404 even when the projectId is wrong too', async () => {
            const res = await request(server.http)
                .post('/rest/v1/submissions')
                .set('Authorization', 'Bearer ' + full.secret)
                .field('assignmentId', '99999999')
                .field('projectId', '99999999')
                .attach('files', EMPTY_ZIP, 'both-wrong.zip');
            expect(res.statusCode).toBe(404);
            expect(res.body.message).toBe('errors.rest.assignmentNotFound');
        });

        test('an assignmentId of 0 is refused, not read as "no assignment"', async () => {
            const before = await models['submission'].count();
            for (const field of ['assignmentId', 'userId', 'validationConfigurationId', 'projectId']) {
                for (const value of ['0', '00', '-1', '1.5', ' 5']) {
                    const fields = {validationConfigurationId: String(validation.id), [field]: value};
                    let req = request(server.http).post('/rest/v1/submissions').set('Authorization', 'Bearer ' + full.secret);
                    for (const [name, text] of Object.entries(fields)) {
                        req = req.field(name, text);
                    }
                    const res = await req.attach('files', EMPTY_ZIP, 'zero.zip');
                    expect({field, value, status: res.statusCode, message: res.body.message})
                        .toEqual({field, value, status: 400, message: 'errors.rest.invalidSubmissionField'});
                }
            }
            expect(await models['submission'].count()).toBe(before);
        });

        test('without an assignment or project, a second upload becomes the next version of the first', async () => {
            const upload = (name) => request(server.http)
                .post('/rest/v1/submissions')
                .set('Authorization', 'Bearer ' + studentToken.secret)
                .field('validationConfigurationId', String(validation.id))
                .attach('files', EMPTY_ZIP, name);
            const first = await upload('version-one.zip');
            expect(first.statusCode).toBe(201);
            const second = await upload('version-two.zip');
            expect(second.statusCode).toBe(201);
            try {
                expect(second.body.submission.projectId).toBe(first.body.submission.projectId);
                expect(second.body.submission.previousSubmissionId).toBe(first.body.submission.id);
            } finally {
                for (const res of [second, first]) {
                    await models['submission'].deleteById(res.body.submission.id);
                }
            }
        });

        test('a submission keeps at most 10 files; the rest are not read', async () => {
            let upload = request(server.http)
                .post('/rest/v1/submissions')
                .set('Authorization', 'Bearer ' + full.secret)
                .field('validationConfigurationId', String(validation.id));
            for (let i = 1; i <= 11; i++) {
                upload = upload.attach('files', EMPTY_ZIP, `part-${i}.zip`);
            }
            const res = await upload;
            expect(res.statusCode).toBe(201);
            expect(res.body.submission.documents).toHaveLength(10);
            await models['submission'].deleteById(res.body.submission.id);
        });

        test('a submission that fails after its first file keeps nothing, not even files on disk; a keyed retry then works', async () => {
            const fs = require('fs');
            const {UPLOAD_PATH} = require('../webserver/rest/documentUpload');
            const key = 'submission-halfway-' + Date.now();
            const send = () => request(server.http).post('/rest/v1/submissions')
                .set('Authorization', 'Bearer ' + full.secret).set('Idempotency-Key', key)
                .field('validationConfigurationId', String(validation.id))
                .attach('files', EMPTY_ZIP, 'halfway-one.zip')
                .attach('files', EMPTY_ZIP, 'halfway-two.zip');
            const docs = () => models['document'].count({where: {name: ['halfway-one', 'halfway-two'], deleted: false}});
            const filesBefore = fs.readdirSync(UPLOAD_PATH).length;
            const spy = failOnCall(models['document'], 'add', 2);
            try {
                const failed = await send();
                expect(failed.statusCode).toBe(500);
                expect(await docs()).toBe(0);
                // The first file was written before the failure and removed again on rollback.
                expect(fs.readdirSync(UPLOAD_PATH).length).toBe(filesBefore);
            } finally {
                spy.mockRestore();
            }
            const retry = await send();
            expect(retry.statusCode).toBe(201);
            expect(retry.body.submission.documents).toHaveLength(2);
            await models['submission'].deleteById(retry.body.submission.id);
        });

        test('no files, or a closed assignment, is refused', async () => {
            const noFiles = await request(server.http)
                .post('/rest/v1/submissions')
                .set('Authorization', 'Bearer ' + full.secret)
                .field('assignmentId', String(assignment.id));
            expect(noFiles.statusCode).toBe(400);
            expect(noFiles.body.message).toBe('errors.rest.filesRequired');

            await call('post', '/rest/v1/assignments/' + assignment.id + '/close');
            const closed = await request(server.http)
                .post('/rest/v1/submissions')
                .set('Authorization', 'Bearer ' + full.secret)
                .field('assignmentId', String(assignment.id))
                .attach('files', EMPTY_ZIP, 'late.zip');
            expect(closed.statusCode).toBe(400);
            expect(closed.body.message).toBe('errors.rest.assignmentClosed');
        });
    });

    describe('template text', () => {
        test('create a prompt template, set text in two languages, remove one, delete', async () => {
            const created = await call('post', '/rest/v1/templates', {name: 'REST prompt', description: 'd', type: 8, defaultLanguage: 'en'});
            expect(created.statusCode).toBe(201);
            const id = created.body.template.id;
            const en = await call('put', `/rest/v1/templates/${id}/content/en`, {ops: [{insert: 'Summarise.\n'}]});
            expect(en.statusCode).toBe(200);
            expect((await call('put', `/rest/v1/templates/${id}/content/de`, {ops: [{insert: 'Zusammenfassen.\n'}]})).statusCode).toBe(200);
            const exported = await call('get', '/rest/v1/templates/export?id=' + id);
            expect(exported.body.templates[0].template_content.map((row) => row.language).sort()).toEqual(['de', 'en']);

            expect((await call('delete', `/rest/v1/templates/${id}/content/en`)).statusCode).toBe(400);
            expect((await call('delete', `/rest/v1/templates/${id}/content/de`)).statusCode).toBe(200);
            expect((await call('put', `/rest/v1/templates/${id}/content/en`, {ops: 'x'})).statusCode).toBe(400);
            expect((await call('patch', '/rest/v1/templates/' + id, {name: 'x'}, studentToken)).statusCode).toBe(403);
            expect((await call('delete', '/rest/v1/templates/' + id)).statusCode).toBe(200);
        });

        test('email templates cannot be created', async () => {
            const res = await call('post', '/rest/v1/templates', {name: 'mail', description: 'd', type: 1});
            expect(res.statusCode).toBe(400);
        });

        test('type may be a string of digits; 0 and other forms are refused', async () => {
            const created = await call('post', '/rest/v1/templates', {name: 'REST typed by string', description: 'd', type: '8'});
            expect(created.statusCode).toBe(201);
            try {
                expect(created.body.template.type).toBe(8);
                expect((await models['template'].getById(created.body.template.id)).type).toBe(8);
            } finally {
                await call('delete', '/rest/v1/templates/' + created.body.template.id);
            }
            for (const type of [0, '0', '-8', '8.0', 8.5, '', true, null, '2147483648']) {
                const res = await call('post', '/rest/v1/templates', {name: 'REST bad type', description: 'd', type});
                expect({type, status: res.statusCode, message: res.body.message})
                    .toEqual({type, status: 400, message: 'errors.rest.invalidTemplateField'});
            }
        });

        test('export with id=0 is refused, not read as "all my templates"', async () => {
            for (const id of ['0', '00', '-1', '1.5', '']) {
                const res = await call('get', '/rest/v1/templates/export?id=' + id);
                expect({id, status: res.statusCode, message: res.body.message})
                    .toEqual({id, status: 400, message: 'errors.rest.invalidTemplateId'});
            }
        });
    });
});
