const request = require('supertest');
const {Op} = require('sequelize');
const Server = require('../webserver/Server.js');
const {enableRestForTests, allTokenRights, addResearcherUser} = require('./utils.js');

const PORT = 3131;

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

/** Projects, tag sets, workflows, and configurations over REST. */
describe('REST setup resources', () => {
    let server;
    let models;
    let cookie;
    let full;
    let other;
    let otherToken;
    let otherCookie;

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
            .send({name: 'setup tests', rights: await allTokenRights(server, cookie)})).body;
        other = await addResearcherUser(models);
        const otherLogin = await request(server.http).post('/auth/login')
            .send({username: other.user.email, password: other.password});
        otherCookie = otherLogin.headers['set-cookie'];
        otherToken = (await request(server.http).post('/auth/api-tokens').set('Cookie', otherCookie)
            .send({name: 'other user', rights: await allTokenRights(server, otherCookie)})).body;
    });

    afterAll(async () => {
        await request(server.http).delete('/auth/api-tokens/' + full.token.id).set('Cookie', cookie);
        await request(server.http).delete('/auth/api-tokens/' + otherToken.token.id).set('Cookie', otherCookie);
        await models['user'].deleteById(other.user.id);
        server.stop();
    });

    function call(method, path, body, token = full) {
        const req = request(server.http)[method](path).set('Authorization', 'Bearer ' + token.secret);
        return body === undefined ? req : req.send(body);
    }

    describe('projects', () => {
        test('create, rename, publish, close, delete an own project', async () => {
            const created = await call('post', '/rest/v1/projects', {name: 'REST project', description: 'd'});
            expect(created.statusCode).toBe(201);
            const id = created.body.project.id;
            expect(created.body.project.public).toBe(false);
            const renamed = await call('patch', '/rest/v1/projects/' + id, {name: 'REST project renamed', public: true, closed: true});
            expect(renamed.statusCode).toBe(200);
            expect(renamed.body.project.public).toBe(true);
            expect(renamed.body.project.closed).toBeTruthy();
            const unpublish = await call('patch', '/rest/v1/projects/' + id, {public: false});
            expect(unpublish.statusCode).toBe(400);
            expect((await call('get', '/rest/v1/projects/' + id)).body.project.name).toBe('REST project renamed');
            expect((await call('delete', '/rest/v1/projects/' + id)).statusCode).toBe(200);
            expect((await call('get', '/rest/v1/projects/' + id)).statusCode).toBe(404);
        });

        test('list and get return real createdAt and updatedAt', async () => {
            const id = (await call('post', '/rest/v1/projects', {name: 'REST dated project'})).body.project.id;
            try {
                const listed = (await call('get', '/rest/v1/projects')).body.projects.find((row) => row.id === id);
                expect(listed.createdAt).not.toBeNull();
                expect(listed.updatedAt).not.toBeNull();
                expect((await call('get', '/rest/v1/projects/' + id)).body.project.createdAt).not.toBeNull();
            } finally {
                await call('delete', '/rest/v1/projects/' + id);
            }
        });

        test('the current project can be read and changed, and new tag sets follow it', async () => {
            const systemDefault = parseInt(await models['setting'].get('projects.default'), 10);
            const userId = full.token.userId;
            const own = (await call('post', '/rest/v1/projects', {name: 'REST current project'})).body.project;
            const privateProject = await models['project'].add({name: 'REST not mine', userId: other.user.id, public: false});
            try {
                expect((await call('get', '/rest/v1/me/project')).body.project.id).toBe(systemDefault);

                const changed = await call('put', '/rest/v1/me/project', {projectId: own.id});
                expect(changed.statusCode).toBe(200);
                expect(changed.body.project.id).toBe(own.id);
                expect((await call('get', '/rest/v1/me/project')).body.project.id).toBe(own.id);
                const tagSet = (await call('post', '/rest/v1/tag-sets', {name: 'REST follows current', tags: []})).body.tagSet;
                expect(tagSet.projectId).toBe(own.id);
                await call('delete', '/rest/v1/tag-sets/' + tagSet.id);

                for (const projectId of [99999999, privateProject.id]) {
                    const refused = await call('put', '/rest/v1/me/project', {projectId});
                    expect({projectId, status: refused.statusCode, message: refused.body.message})
                        .toEqual({projectId, status: 400, message: 'errors.rest.invalidProjectId'});
                }
                const malformed = await call('put', '/rest/v1/me/project', {projectId: 'seven'});
                expect(malformed.statusCode).toBe(400);
                expect(malformed.body.message).toBe('errors.rest.invalidProjectField');
            } finally {
                // Back to no own choice, so later tests see the system default again.
                await models['user_setting'].destroy({where: {userId, key: 'projects.default'}, force: true});
                await models['project'].deleteById(privateProject.id);
                await call('delete', '/rest/v1/projects/' + own.id);
            }
        });

        test('another user cannot change or read a private project', async () => {
            const id = (await call('post', '/rest/v1/projects', {name: 'REST private project'})).body.project.id;
            try {
                expect((await call('patch', '/rest/v1/projects/' + id, {name: 'x'}, otherToken)).statusCode).toBe(403);
                expect((await call('delete', '/rest/v1/projects/' + id, undefined, otherToken)).statusCode).toBe(403);
                expect((await call('get', '/rest/v1/projects/' + id, undefined, otherToken)).statusCode).toBe(403);
            } finally {
                await call('delete', '/rest/v1/projects/' + id);
            }
        });

        test('bad bodies are 400', async () => {
            expect((await call('post', '/rest/v1/projects', {})).statusCode).toBe(400);
            expect((await call('post', '/rest/v1/projects', {name: 5})).statusCode).toBe(400);
        });

        test('the current project takes its id as a string of digits; 0 and other forms are refused', async () => {
            const userId = full.token.userId;
            const own = (await call('post', '/rest/v1/projects', {name: 'REST current project by string'})).body.project;
            try {
                const changed = await call('put', '/rest/v1/me/project', {projectId: String(own.id)});
                expect(changed.statusCode).toBe(200);
                expect(changed.body.project.id).toBe(own.id);
                expect((await call('get', '/rest/v1/me/project')).body.project.id).toBe(own.id);
                for (const projectId of [0, '0', -1, '-1', '', ' 5', '1.0', 1.5, true, [own.id], '2147483648', 2147483648]) {
                    const refused = await call('put', '/rest/v1/me/project', {projectId});
                    expect({projectId, status: refused.statusCode, message: refused.body.message})
                        .toEqual({projectId, status: 400, message: 'errors.rest.invalidProjectField'});
                }
            } finally {
                await models['user_setting'].destroy({where: {userId, key: 'projects.default'}, force: true});
                await call('delete', '/rest/v1/projects/' + own.id);
            }
        });
    });

    describe('tag sets', () => {
        test('create with tags, replace the tag list, publish, delete', async () => {
            const created = await call('post', '/rest/v1/tag-sets', {
                name: 'REST tags', tags: [{name: 'good', colorCode: 'success'}, {name: 'bad', colorCode: 'danger'}],
            });
            expect(created.statusCode).toBe(201);
            const tagSet = created.body.tagSet;
            expect(tagSet.tags.map((tag) => tag.name)).toEqual(['good', 'bad']);
            const keep = tagSet.tags[0];
            const updated = await call('patch', '/rest/v1/tag-sets/' + tagSet.id, {
                tags: [{id: keep.id, name: 'very good', colorCode: 'success'}, {name: 'new', colorCode: 'info'}],
            });
            expect(updated.statusCode).toBe(200);
            expect(updated.body.tagSet.tags.map((tag) => tag.name)).toEqual(['very good', 'new']);
            const published = await call('patch', '/rest/v1/tag-sets/' + tagSet.id, {public: true});
            expect(published.body.tagSet.public).toBe(true);
            expect((await call('get', '/rest/v1/tag-sets/' + tagSet.id, undefined, otherToken)).statusCode).toBe(200);
            expect((await call('patch', '/rest/v1/tag-sets/' + tagSet.id, {name: 'x'}, otherToken)).statusCode).toBe(403);
            expect((await call('delete', '/rest/v1/tag-sets/' + tagSet.id)).statusCode).toBe(200);
        });

        test('without projectId a tag set goes into the default project, so the Tags page shows it', async () => {
            const systemDefault = parseInt(await models['setting'].get('projects.default'), 10);
            const res = await call('post', '/rest/v1/tag-sets', {name: 'REST default project', tags: []});
            expect(res.statusCode).toBe(201);
            expect(res.body.tagSet.projectId).toBe(systemDefault);
            await call('delete', '/rest/v1/tag-sets/' + res.body.tagSet.id);
        });

        test('a tag set cannot choose its project, as in the dashboard', async () => {
            const res = await call('post', '/rest/v1/tag-sets', {name: 'REST chosen project', projectId: 1, tags: []});
            expect(res.statusCode).toBe(400);
            expect(res.body.message).toBe('errors.rest.tagSetProjectNotSupported');
        });

        test('a tag needs a known colour, and a foreign tag id is refused', async () => {
            expect((await call('post', '/rest/v1/tag-sets', {name: 'x', tags: [{name: 'a', colorCode: 'pink'}]})).statusCode).toBe(400);
            const tagSet = (await call('post', '/rest/v1/tag-sets', {name: 'REST tags two', tags: []})).body.tagSet;
            try {
                const res = await call('patch', '/rest/v1/tag-sets/' + tagSet.id, {tags: [{id: 99999999, name: 'a', colorCode: 'info'}]});
                expect(res.statusCode).toBe(400);
                expect(res.body.message).toBe('errors.rest.tagNotInSet');
            } finally {
                await call('delete', '/rest/v1/tag-sets/' + tagSet.id);
            }
        });

        test('colorCode takes exactly the colours the tag model allows', async () => {
            const allowed = models['tag'].getAttributes().colorCode.validate.isIn[0];
            expect(allowed).toEqual(['info', 'warning', 'success', 'danger']);
            // dark and secondary are annotator colours the tag model refuses; they used to give 500.
            for (const colorCode of ['dark', 'secondary', 'primary', '', null, 1]) {
                const res = await call('post', '/rest/v1/tag-sets', {name: 'REST bad colour', tags: [{name: 'a', colorCode}]});
                expect({colorCode, status: res.statusCode, message: res.body.message})
                    .toEqual({colorCode, status: 400, message: 'errors.rest.invalidTagSetField'});
            }
            const created = await call('post', '/rest/v1/tag-sets', {
                name: 'REST every colour', tags: allowed.map((colorCode) => ({name: colorCode, colorCode})),
            });
            try {
                expect(created.statusCode).toBe(201);
                expect(created.body.tagSet.tags.map((tag) => tag.colorCode)).toEqual(allowed);
                const tagSet = created.body.tagSet;
                const refused = await call('patch', '/rest/v1/tag-sets/' + tagSet.id, {tags: [{name: 'b', colorCode: 'dark'}]});
                expect(refused.statusCode).toBe(400);
                expect(refused.body.message).toBe('errors.rest.invalidTagSetField');
            } finally {
                await call('delete', '/rest/v1/tag-sets/' + created.body.tagSet.id);
            }
        });

        test('a tag id may be a string of digits; 0 and other forms are refused', async () => {
            const tagSet = (await call('post', '/rest/v1/tag-sets', {
                name: 'REST tag id strings', tags: [{name: 'keep', colorCode: 'info'}, {name: 'drop', colorCode: 'danger'}],
            })).body.tagSet;
            try {
                const keep = tagSet.tags[0];
                const updated = await call('patch', '/rest/v1/tag-sets/' + tagSet.id, {
                    tags: [{id: String(keep.id), name: 'kept', colorCode: 'success'}],
                });
                expect(updated.statusCode).toBe(200);
                // The same tag was changed (not a new one added), so the id was read as the number.
                expect(updated.body.tagSet.tags).toEqual([expect.objectContaining({id: keep.id, name: 'kept', colorCode: 'success'})]);
                for (const id of [0, '0', -1, '-1', '', '1.0', 1.5, true, '2147483648']) {
                    const res = await call('patch', '/rest/v1/tag-sets/' + tagSet.id, {tags: [{id, name: 'x', colorCode: 'info'}]});
                    expect({id, status: res.statusCode, message: res.body.message})
                        .toEqual({id, status: 400, message: 'errors.rest.invalidTagSetField'});
                }
            } finally {
                await call('delete', '/rest/v1/tag-sets/' + tagSet.id);
            }
        });
    });

    describe('workflows', () => {
        const steps = [
            {name: 'Read', stepType: 1, allowBackward: false, configuration: {}},
            {name: 'Write', stepType: 2, allowBackward: true, configuration: {}, documentFromStep: 1},
        ];

        test('an import that fails after the first workflow keeps nothing, and a keyed retry imports both once', async () => {
            const key = 'workflow-halfway-' + Date.now();
            const items = [{name: 'REST halfway first', workflow_step: steps}, {name: 'REST halfway second', workflow_step: steps}];
            const send = () => request(server.http).post('/rest/v1/workflows/import')
                .set('Authorization', 'Bearer ' + full.secret).set('Idempotency-Key', key).send(items);
            const count = () => models['workflow'].count({where: {name: ['REST halfway first', 'REST halfway second'], deleted: false}});
            const spy = failOnCall(models['workflow'], 'add', 2);
            try {
                const failed = await send();
                expect(failed.statusCode).toBe(500);
                expect(await count()).toBe(0);
            } finally {
                spy.mockRestore();
            }
            const retry = await send();
            expect(retry.statusCode).toBe(201);
            expect(retry.body.workflows).toHaveLength(2);
            expect(await count()).toBe(2);
            for (const workflow of retry.body.workflows) {
                await call('delete', '/rest/v1/workflows/' + workflow.id);
            }
        });

        test('import, copy, rename, replace steps while unused, delete', async () => {
            const imported = await call('post', '/rest/v1/workflows/import', [{name: 'REST workflow', workflow_step: steps}]);
            expect(imported.statusCode).toBe(201);
            const id = imported.body.workflows[0].id;
            const got = await call('get', '/rest/v1/workflows/' + id);
            expect(got.body.workflow.steps.map((step) => step.name)).toEqual(['Read', 'Write']);
            expect(got.body.workflow.steps[1].workflowStepDocument).toBe(got.body.workflow.steps[0].id);

            const copy = await call('post', '/rest/v1/workflows/' + id + '/copy', {name: 'REST workflow copy'});
            expect(copy.statusCode).toBe(201);
            const copied = await call('get', '/rest/v1/workflows/' + copy.body.workflow.id);
            expect(copied.body.workflow.steps).toHaveLength(2);

            const renamed = await call('patch', '/rest/v1/workflows/' + id, {name: 'REST workflow renamed'});
            expect(renamed.body.workflow.name).toBe('REST workflow renamed');
            const replaced = await call('put', '/rest/v1/workflows/' + id + '/steps', {steps: [steps[0]]});
            expect(replaced.statusCode).toBe(200);
            expect((await call('get', '/rest/v1/workflows/' + id)).body.workflow.steps).toHaveLength(1);

            expect((await call('patch', '/rest/v1/workflows/' + id, {name: 'x'}, otherToken)).statusCode).toBe(403);
            for (const workflowId of [id, copy.body.workflow.id]) {
                expect((await call('delete', '/rest/v1/workflows/' + workflowId)).statusCode).toBe(200);
            }
        });

        test('a workflow used by a study cannot change steps or be deleted', async () => {
            const id = (await call('post', '/rest/v1/workflows/import', {name: 'REST used workflow', steps})).body.workflows[0].id;
            const study = await models['study'].add({name: 'uses workflow', workflowId: id, userId: full.token.userId, template: true},
                {context: {stepDocuments: []}});
            try {
                const res = await call('put', '/rest/v1/workflows/' + id + '/steps', {steps});
                expect(res.statusCode).toBe(400);
                expect(res.body.message).toBe('errors.rest.workflowInUse');
                expect((await call('delete', '/rest/v1/workflows/' + id)).statusCode).toBe(400);
            } finally {
                await models['study'].deleteById(study.id);
                await call('delete', '/rest/v1/workflows/' + id);
            }
        });

        test('POST /workflows creates an own workflow with its steps, in the GET /workflows/:id shape', async () => {
            const created = await call('post', '/rest/v1/workflows', {
                name: ' REST created workflow ', description: 'made from scratch', userId: 999999,
                steps: [{name: 'Read', stepType: '1', configuration: {}}, {name: 'Write', stepType: 2, allowBackward: true, documentFromStep: '1'}],
            });
            expect(created.statusCode).toBe(201);
            const workflow = created.body.workflow;
            try {
                expect(workflow.name).toBe('REST created workflow');
                expect(workflow.userId).toBe(full.token.userId);
                expect(workflow.hideInFrontend).toBe(false);
                expect(workflow.parentWorkflowId).toBeNull();
                const got = await call('get', '/rest/v1/workflows/' + workflow.id);
                expect(got.statusCode).toBe(200);
                expect(workflow).toEqual(got.body.workflow);
                expect(workflow.steps.map((step) => [step.name, step.stepType, step.allowBackward])).toEqual([['Read', 1, false], ['Write', 2, true]]);
                expect(workflow.steps[1].workflowStepDocument).toBe(workflow.steps[0].id);
                // The creator owns it: they can rename it, another user cannot.
                expect((await call('patch', '/rest/v1/workflows/' + workflow.id, {name: 'x'}, otherToken)).statusCode).toBe(403);
                expect((await call('patch', '/rest/v1/workflows/' + workflow.id, {hideInFrontend: true})).statusCode).toBe(200);
            } finally {
                await call('delete', '/rest/v1/workflows/' + workflow.id);
            }
        });

        test('POST /workflows with a bad body is 400 and creates nothing', async () => {
            const count = () => models['workflow'].count({where: {name: 'REST bad create', deleted: false}});
            const cases = [
                [{description: 'd', steps}, 'errors.rest.invalidWorkflowField'],
                [{name: '  ', description: 'd', steps}, 'errors.rest.invalidWorkflowField'],
                [{name: 'REST bad create', steps}, 'errors.rest.invalidWorkflowField'],
                [{name: 'REST bad create', description: 5, steps}, 'errors.rest.invalidWorkflowField'],
                [{name: 'REST bad create', description: 'd', hideInFrontend: 'yes', steps}, 'errors.rest.invalidWorkflowField'],
                [{name: 'REST bad create', description: 'd'}, 'errors.rest.invalidWorkflowSteps'],
                [{name: 'REST bad create', description: 'd', steps: []}, 'errors.rest.invalidWorkflowSteps'],
                [{name: 'REST bad create', description: 'd', steps: [{name: 'x', stepType: 9}]}, 'errors.rest.invalidWorkflowSteps'],
                [{name: 'REST bad create', description: 'd', steps: [{name: 'x', stepType: 'one'}]}, 'errors.rest.invalidWorkflowSteps'],
                // A padded number is refused like any other non-number string (rest_api.rst).
                [{name: 'REST bad create', description: 'd', steps: [{name: 'x', stepType: ' 1'}]}, 'errors.rest.invalidWorkflowSteps'],
                [{name: 'REST bad create', description: 'd', steps: [steps[0], {name: 'y', stepType: 2, documentFromStep: '1 '}]}, 'errors.rest.invalidWorkflowSteps'],
                [{name: 'REST bad create', description: 'd', steps: [{name: 'x', stepType: 1, documentFromStep: 1}]}, 'errors.rest.invalidWorkflowSteps'],
                [{name: 'REST bad create', description: 'd', steps: [steps[0], {name: 'y', stepType: 2, documentFromStep: 3}]}, 'errors.rest.invalidWorkflowSteps'],
                [{name: 'REST bad create', description: 'd', steps: [{name: 'x', stepType: 1, configuration: []}]}, 'errors.rest.invalidWorkflowSteps'],
                [[], 'errors.rest.invalidWorkflowField'],
            ];
            for (const [body, message] of cases) {
                const res = await call('post', '/rest/v1/workflows', body);
                expect({body, status: res.statusCode, message: res.body.message}).toEqual({body, status: 400, message});
            }
            const long = await call('post', '/rest/v1/workflows', {name: 'n'.repeat(256), description: 'd', steps});
            expect(long.statusCode).toBe(400);
            expect(long.body.message).toBe('errors.rest.valueTooLong');
            expect(await count()).toBe(0);
        });

        test('POST /workflows needs workflows.view before the body is read, and a failed step write keeps nothing', async () => {
            const readOnly = (await request(server.http).post('/auth/api-tokens').set('Cookie', cookie)
                .send({name: 'no workflows', rights: ['frontend.dashboard.submissions.view']})).body;
            try {
                for (const body of [{name: 'REST no right', description: 'd', steps}, {}]) {
                    const res = await call('post', '/rest/v1/workflows', body, readOnly);
                    expect(res.statusCode).toBe(403);
                    expect(res.body.message).toBe('errors.rest.missingTokenRight');
                }
            } finally {
                await request(server.http).delete('/auth/api-tokens/' + readOnly.token.id).set('Cookie', cookie);
            }
            const count = () => models['workflow'].count({where: {name: 'REST half created', deleted: false}});
            const spy = failOnCall(models['workflow_step'], 'add', 2);
            try {
                const failed = await call('post', '/rest/v1/workflows', {name: 'REST half created', description: 'd', steps});
                expect(failed.statusCode).toBe(500);
                expect(await count()).toBe(0);
            } finally {
                spy.mockRestore();
            }
        });

        test('POST /workflows with an Idempotency-Key creates the workflow once', async () => {
            const key = 'workflow-create-' + Date.now();
            const send = () => request(server.http).post('/rest/v1/workflows')
                .set('Authorization', 'Bearer ' + full.secret).set('Idempotency-Key', key)
                .send({name: 'REST keyed create', description: 'd', steps});
            const first = await send();
            expect(first.statusCode).toBe(201);
            try {
                const retry = await send();
                expect(retry.statusCode).toBe(201);
                expect(retry.body).toEqual(first.body);
                expect(await models['workflow'].count({where: {name: 'REST keyed create', deleted: false}})).toBe(1);
            } finally {
                await call('delete', '/rest/v1/workflows/' + first.body.workflow.id);
            }
        });

        test('a NUL character anywhere in a JSON body is 400 and writes nothing, after the right check', async () => {
            const nulCount = () => models['workflow'].count({where: {name: {[Op.like]: 'REST nul%'}}});
            const nested = [{...steps[0], configuration: {notes: ['fine', {deep: 'a\u0000b'}]}}, steps[1]];
            const bodies = [
                {name: 'REST nul \u0000 name', description: 'd', steps},
                {name: 'REST nul nested', description: 'd', steps: nested},
                // An unknown key is ignored by the route, but a NUL in it is still refused.
                {name: 'REST nul key', description: 'd', steps, ['ke\u0000y']: 1},
            ];
            for (const body of bodies) {
                const res = await call('post', '/rest/v1/workflows', body);
                expect({name: body.name, status: res.statusCode, message: res.body.message})
                    .toEqual({name: body.name, status: 400, message: 'errors.rest.invalidCharacter'});
            }
            const tagSet = await call('post', '/rest/v1/tag-sets', {name: 'REST nul \u0000 tags', tags: []});
            expect(tagSet.statusCode).toBe(400);
            expect(tagSet.body.message).toBe('errors.rest.invalidCharacter');
            expect(await models['tag_set'].count({where: {name: {[Op.like]: 'REST nul%'}}})).toBe(0);
            expect(await nulCount()).toBe(0);

            const created = await call('post', '/rest/v1/workflows', {name: 'REST patch nul target', description: 'clean', steps});
            expect(created.statusCode).toBe(201);
            const readOnly = (await request(server.http).post('/auth/api-tokens').set('Cookie', cookie)
                .send({name: 'nul no workflows', rights: ['frontend.dashboard.submissions.view']})).body;
            try {
                const id = created.body.workflow.id;
                const patched = await call('patch', '/rest/v1/workflows/' + id, {description: 'bad \u0000 text'});
                expect(patched.statusCode).toBe(400);
                expect(patched.body.message).toBe('errors.rest.invalidCharacter');
                expect((await models['workflow'].getById(id)).description).toBe('clean');
                // A key without the route's right is told so, not about the body.
                for (const [method, path] of [['post', '/rest/v1/workflows'], ['patch', '/rest/v1/workflows/' + id]]) {
                    const res = await call(method, path, {name: 'REST nul \u0000 narrow', description: 'd', steps}, readOnly);
                    expect({path, status: res.statusCode, message: res.body.message})
                        .toEqual({path, status: 403, message: 'errors.rest.missingTokenRight'});
                }
            } finally {
                await request(server.http).delete('/auth/api-tokens/' + readOnly.token.id).set('Cookie', cookie);
                await call('delete', '/rest/v1/workflows/' + created.body.workflow.id);
            }
        });

        test('a keyed request refused for a NUL stores no answer: the same key with a clean body then creates', async () => {
            const key = 'workflow-nul-' + Date.now();
            const send = (name) => request(server.http).post('/rest/v1/workflows')
                .set('Authorization', 'Bearer ' + full.secret).set('Idempotency-Key', key)
                .send({name, description: 'd', steps});
            const refused = await send('REST nul keyed \u0000');
            expect(refused.statusCode).toBe(400);
            expect(refused.body.message).toBe('errors.rest.invalidCharacter');
            expect(await models['api_idempotency_key'].count({where: {idempotencyKey: key}})).toBe(0);
            const created = await send('REST keyed after nul');
            expect(created.statusCode).toBe(201);
            await call('delete', '/rest/v1/workflows/' + created.body.workflow.id);
        });

        test('bad steps are 400', async () => {
            const bad = [[], [{name: 'x', stepType: 9}], [{name: 'x', stepType: 1, documentFromStep: 1}]];
            for (const stepsList of bad) {
                const res = await call('post', '/rest/v1/workflows/import', {name: 'bad', steps: stepsList});
                expect(res.statusCode).toBe(400);
            }
        });
    });

    describe('configurations', () => {
        const rubric = {rubrics: [{name: 'Clarity', criteria: [{name: 'Structure', minPoints: 0, maxPoints: 2}]}]};

        test('create, read, update, delete an own assessment configuration', async () => {
            const created = await call('post', '/rest/v1/configurations', {name: 'REST rubric', type: 'assessment', content: rubric});
            expect(created.statusCode).toBe(201);
            const id = created.body.configuration.id;
            expect(created.body.configuration.type).toBe(0);
            expect((await call('get', '/rest/v1/configurations/' + id)).body.configuration.content).toEqual(rubric);
            const changed = {rubrics: [{name: 'Clarity', criteria: [{name: 'Structure', minPoints: 0, maxPoints: 4}]}]};
            expect((await call('patch', '/rest/v1/configurations/' + id, {content: changed})).statusCode).toBe(200);
            expect((await call('delete', '/rest/v1/configurations/' + id)).statusCode).toBe(200);
        });

        test('content must fit the type', async () => {
            const cases = [
                {type: 'assessment', content: {}},
                {type: 'assessment', content: {rubrics: [{name: 'x', criteria: [{name: 'y', minPoints: 3, maxPoints: 1}]}]}},
                {type: 'validation', content: {}},
            ];
            for (const body of cases) {
                const res = await call('post', '/rest/v1/configurations', {name: 'bad', ...body});
                expect(res.statusCode).toBe(400);
                expect(res.body.message).toBe('errors.rest.invalidConfigurationContent');
            }
        });

        test('type may be a name, a number, or a string of digits', async () => {
            const created = [];
            try {
                for (const type of ['0', 0, 'assessment']) {
                    const res = await call('post', '/rest/v1/configurations', {name: 'REST typed rubric', type, content: rubric});
                    expect({type, status: res.statusCode}).toEqual({type, status: 201});
                    created.push(res.body.configuration.id);
                    expect(res.body.configuration.type).toBe(0);
                }
                for (const type of ['3', 3, '-1', '', ' 0', '0.0', 0.5, true, null, 'Assessment']) {
                    const res = await call('post', '/rest/v1/configurations', {name: 'REST bad type', type, content: rubric});
                    expect({type, status: res.statusCode, message: res.body.message})
                        .toEqual({type, status: 400, message: 'errors.rest.invalidConfigurationField'});
                }
            } finally {
                for (const id of created) {
                    await call('delete', '/rest/v1/configurations/' + id);
                }
            }
        });

        test('a configuration a study step runs as its dialogue plan cannot be deleted', async () => {
            const id = (await call('post', '/rest/v1/configurations', {name: 'REST plan in use', type: 'dialoguePlan', content: {}})).body.configuration.id;
            const steps = [{name: 'Talk', stepType: 1, allowBackward: false, configuration: {}}];
            const workflowId = (await call('post', '/rest/v1/workflows/import', {name: 'REST dialogue plan workflow', steps})).body.workflows[0].id;
            const [first] = await models['workflow_step'].getSortedWorkflowSteps(workflowId);
            const study = await models['study'].add({name: 'uses dialogue plan', workflowId, userId: full.token.userId, template: true},
                {context: {stepDocuments: [{id: first.id, configuration: {settings: {dialoguePlanConfigurationId: id}}}]}});
            try {
                const res = await call('delete', '/rest/v1/configurations/' + id);
                expect(res.statusCode).toBe(400);
                expect(res.body.message).toBe('errors.rest.configurationInUse');
            } finally {
                await models['study'].deleteById(study.id);
            }
            // Once the study and its steps are deleted, nothing uses the plan any more.
            expect((await call('delete', '/rest/v1/configurations/' + id)).statusCode).toBe(200);
            await call('delete', '/rest/v1/workflows/' + workflowId);
        });

        test('writes need the manage right; another user cannot change mine', async () => {
            const id = (await call('post', '/rest/v1/configurations', {name: 'REST mine', type: 'dialoguePlan', content: {}})).body.configuration.id;
            const readOnly = (await request(server.http).post('/auth/api-tokens').set('Cookie', cookie)
                .send({name: 'no manage', rights: ['frontend.dashboard.submissions.view']})).body;
            try {
                expect((await call('post', '/rest/v1/configurations', {name: 'x', type: 'dialoguePlan', content: {}}, readOnly)).statusCode).toBe(403);
                expect((await call('get', '/rest/v1/configurations/' + id, undefined, readOnly)).statusCode).toBe(200);
                expect((await call('patch', '/rest/v1/configurations/' + id, {name: 'x'}, otherToken)).statusCode).toBe(403);
            } finally {
                await request(server.http).delete('/auth/api-tokens/' + readOnly.token.id).set('Cookie', cookie);
                await call('delete', '/rest/v1/configurations/' + id);
            }
        });
    });
});
