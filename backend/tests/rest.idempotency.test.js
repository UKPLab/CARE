const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const Server = require('../webserver/Server.js');
const {enableRestForTests, allTokenRights, addResearcherUser} = require('./utils.js');

const PORT = 3130;

describe('REST Idempotency-Key', () => {
    let server;
    let models;
    let cookie;
    let token;
    const createdDocs = [];

    beforeAll(async () => {
        server = new Server();
        server.start(PORT);
        await server.devAdminReady;
        models = server.db.models;
        await enableRestForTests(server.db.models);
        const login = await request(server.http)
            .post('/auth/login')
            .send({username: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PWD});
        cookie = login.headers['set-cookie'];
        token = (await request(server.http).post('/auth/api-tokens').set('Cookie', cookie)
            .send({name: 'idempotency tests', rights: await allTokenRights(server, cookie)})).body;
    });

    afterAll(async () => {
        for (const id of createdDocs) {
            await models['document'].deleteById(id).catch(() => {});
        }
        await request(server.http).delete('/auth/api-tokens/' + token.token.id).set('Cookie', cookie);
        server.stop();
    });

    function create(body, key) {
        const req = request(server.http)
            .post('/rest/v1/documents')
            .set('Authorization', 'Bearer ' + token.secret);
        return (key ? req.set('Idempotency-Key', key) : req).send(body);
    }

    async function countNamed(name) {
        return models['document'].count({where: {name, deleted: false}});
    }

    test('a retry with the same key returns the first answer and creates nothing more', async () => {
        const key = 'retry-' + Date.now();
        const first = await create({name: 'REST idempotent doc'}, key);
        expect(first.statusCode).toBe(201);
        createdDocs.push(first.body.document.id);
        const again = await create({name: 'REST idempotent doc'}, key);
        expect(again.statusCode).toBe(201);
        expect(again.headers['idempotent-replayed']).toBe('true');
        expect(again.body.document.id).toBe(first.body.document.id);
        expect(await countNamed('REST idempotent doc')).toBe(1);
    });

    test('the same key with another body is 422', async () => {
        const key = 'reuse-' + Date.now();
        const first = await create({name: 'REST key body one'}, key);
        createdDocs.push(first.body.document.id);
        const other = await create({name: 'REST key body two'}, key);
        expect(other.statusCode).toBe(422);
        expect(other.body.message).toBe('errors.rest.idempotencyKeyReused');
        expect(await countNamed('REST key body two')).toBe(0);
    });

    test('the order of keys in the body does not matter for a retry', async () => {
        const key = 'order-' + Date.now();
        const first = await create({name: 'REST key order', templateId: null}, key);
        expect(first.statusCode).toBe(201);
        createdDocs.push(first.body.document.id);
        const reordered = await create({templateId: null, name: 'REST key order'}, key);
        expect(reordered.statusCode).toBe(201);
        expect(reordered.headers['idempotent-replayed']).toBe('true');
        expect(await countNamed('REST key order')).toBe(1);
    });

    test('without a key every call creates', async () => {
        const one = await create({name: 'REST no key doc'});
        const two = await create({name: 'REST no key doc'});
        createdDocs.push(one.body.document.id, two.body.document.id);
        expect(one.body.document.id).not.toBe(two.body.document.id);
    });

    test('a failed first request stores nothing, so the same key works after fixing the body', async () => {
        const key = 'fix-' + Date.now();
        const bad = await create({name: ''}, key);
        expect(bad.statusCode).toBe(400);
        const fixed = await create({name: 'REST fixed after 400'}, key);
        expect(fixed.statusCode).toBe(201);
        expect(fixed.headers['idempotent-replayed']).toBeUndefined();
        createdDocs.push(fixed.body.document.id);
        expect(await countNamed('REST fixed after 400')).toBe(1);
    });

    test('a slow bulk request whose lease was taken over leaves the new lease alone', async () => {
        const {reserveKeyWithLease, finishLease, LEASE_MS} = require('../webserver/middleware/restIdempotency');
        const key = 'lease-owner-' + Date.now();
        const req = {
            apiUserId: token.token.userId, apiToken: {id: token.token.id}, idempotencyKey: key,
            method: 'POST', baseUrl: '', path: '/rest/v1/studies/close', body: {ids: [1]},
        };
        const first = await reserveKeyWithLease(server, req);
        expect(first.lease).toBeDefined();
        try {
            // The first request is still running after the lease ran out. A whole millisecond value,
            // as Sequelize writes it, so the first lease still matches the row until the takeover.
            const expiredAt = new Date(Date.now() - LEASE_MS - 60 * 1000);
            await server.db.sequelize.query('UPDATE "api_idempotency_key" SET "updatedAt" = :at WHERE id = :id',
                {replacements: {at: expiredAt, id: first.lease.rowId}});
            const slow = {rowId: first.lease.rowId, leasedAt: expiredAt};
            const retry = await reserveKeyWithLease(server, req);
            expect(retry.lease).toBeDefined();
            expect(retry.lease.rowId).toBe(slow.rowId);

            // The slow request fails, then succeeds: neither erases nor overwrites the retry's row.
            await finishLease(server, slow, null);
            expect(await models['api_idempotency_key'].count({where: {id: slow.rowId}})).toBe(1);
            await finishLease(server, slow, 200, {from: 'slow'});
            expect((await models['api_idempotency_key'].findByPk(slow.rowId, {raw: true})).statusCode).toBeNull();

            // The retry still owns its lease and stores its answer.
            await finishLease(server, retry.lease, 200, {from: 'retry'});
            const stored = await models['api_idempotency_key'].findByPk(slow.rowId, {raw: true});
            expect(stored.statusCode).toBe(200);
            expect(stored.responseBody).toEqual({from: 'retry'});
        } finally {
            await models['api_idempotency_key'].destroy({where: {id: first.lease.rowId}});
        }
    });

    test('a lease that is still held is ended by its own request: a failure removes the key', async () => {
        const {reserveKeyWithLease, finishLease} = require('../webserver/middleware/restIdempotency');
        const req = {
            apiUserId: token.token.userId, apiToken: {id: token.token.id}, idempotencyKey: 'lease-fail-' + Date.now(),
            method: 'POST', baseUrl: '', path: '/rest/v1/studies/close', body: {ids: [1]},
        };
        const reserved = await reserveKeyWithLease(server, req);
        expect(reserved.lease).toBeDefined();
        await finishLease(server, reserved.lease, null);
        expect(await models['api_idempotency_key'].count({where: {id: reserved.lease.rowId}})).toBe(0);
    });

    test('two requests with the same key at the same moment create one document', async () => {
        const key = 'race-' + Date.now();
        const answers = await Promise.all([
            create({name: 'REST idempotent race'}, key),
            create({name: 'REST idempotent race'}, key),
        ]);
        for (const answer of answers) {
            if (answer.statusCode === 201) {
                createdDocs.push(answer.body.document.id);
            }
        }
        const fresh = answers.filter((a) => a.statusCode === 201 && a.headers['idempotent-replayed'] === undefined);
        expect(fresh).toHaveLength(1);
        const other = answers.find((a) => a !== fresh[0]);
        // The second either arrived while the first ran (409) or after it finished (stored answer).
        if (other.statusCode === 409) {
            expect(other.body.message).toBe('errors.rest.idempotencyKeyInProgress');
        } else {
            expect(other.statusCode).toBe(201);
            expect(other.headers['idempotent-replayed']).toBe('true');
            expect(other.body.document.id).toBe(fresh[0].body.document.id);
        }
        expect(await countNamed('REST idempotent race')).toBe(1);
    });

    test('a retried multipart upload with the same key returns the first answer', async () => {
        const zipPath = path.join(os.tmpdir(), 'care-rest-idempotent-upload.zip');
        fs.writeFileSync(zipPath, Buffer.from('PK\x05\x06' + '\x00'.repeat(18)));
        const key = 'upload-' + Date.now();
        const upload = () => request(server.http)
            .post('/rest/v1/documents/upload')
            .set('Authorization', 'Bearer ' + token.secret)
            .set('Idempotency-Key', key)
            .attach('file', zipPath, 'idempotent-upload.zip');
        const first = await upload();
        expect(first.statusCode).toBe(201);
        createdDocs.push(first.body.document.id);
        const again = await upload();
        expect(again.statusCode).toBe(201);
        expect(again.headers['idempotent-replayed']).toBe('true');
        expect(again.body.document.id).toBe(first.body.document.id);
        expect(await countNamed(first.body.document.name)).toBe(1);
    });

    test('another token of the same user reusing a key gets 422, not the stored answer', async () => {
        const second = (await request(server.http).post('/auth/api-tokens').set('Cookie', cookie)
            .send({name: 'idempotency second', rights: await allTokenRights(server, cookie)})).body;
        try {
            const key = 'two-tokens-' + Date.now();
            const first = await create({name: 'REST two tokens'}, key);
            expect(first.statusCode).toBe(201);
            createdDocs.push(first.body.document.id);
            const other = await request(server.http)
                .post('/rest/v1/documents')
                .set('Authorization', 'Bearer ' + second.secret)
                .set('Idempotency-Key', key)
                .send({name: 'REST two tokens'});
            expect(other.statusCode).toBe(422);
            expect(other.body.message).toBe('errors.rest.idempotencyKeyReused');
        } finally {
            await request(server.http).delete('/auth/api-tokens/' + second.token.id).set('Cookie', cookie);
        }
    });

    test('expired keys of every user are removed, not only the caller\'s', async () => {
        const otherUser = await addResearcherUser(models);
        const old = await models['api_idempotency_key'].create({
            userId: otherUser.user.id, idempotencyKey: 'old-' + Date.now(), method: 'POST', path: '/rest/v1/documents',
            requestHash: 'x', statusCode: 201, responseBody: {}, deleted: false,
        });
        // Backdate with SQL: Sequelize does not let update() change createdAt.
        await server.db.sequelize.query(
            'UPDATE "api_idempotency_key" SET "createdAt" = NOW() - INTERVAL \'2 days\' WHERE id = :id',
            {replacements: {id: old.id}});
        // Cleanup runs at most once a minute; make this request the one that runs it.
        server.restIdempotencyCleanedAt = 0;
        const res = await create({name: 'REST cleanup trigger'}, 'cleanup-' + Date.now());
        createdDocs.push(res.body.document.id);
        expect(await models['api_idempotency_key'].count({where: {id: old.id}})).toBe(0);
        await models['user'].deleteById(otherUser.user.id);
    });

    test('the same key with a different upload file is 422, and the new file is not stored', async () => {
        const key = 'upload-other-' + Date.now();
        const write = (name, content) => {
            const file = path.join(os.tmpdir(), name);
            fs.writeFileSync(file, content);
            return file;
        };
        const upload = (file) => request(server.http)
            .post('/rest/v1/documents/upload')
            .set('Authorization', 'Bearer ' + token.secret)
            .set('Idempotency-Key', key)
            .attach('file', file, 'same-name.zip');
        const first = await upload(write('care-rest-idem-a.zip', Buffer.from('PK\x05\x06' + '\x00'.repeat(18))));
        expect(first.statusCode).toBe(201);
        createdDocs.push(first.body.document.id);
        const other = await upload(write('care-rest-idem-b.zip', Buffer.from('PK\x05\x06' + '\x01'.repeat(18))));
        expect(other.statusCode).toBe(422);
        expect(other.body.message).toBe('errors.rest.idempotencyKeyReused');
        expect(await countNamed('same-name')).toBe(1);
    });

    test('a client that hangs up mid-request can retry with the same key, and only one document exists', async () => {
        const http = require('http');
        const key = 'hangup-' + Date.now();
        await new Promise((resolve) => {
            const hangUp = http.request({
                host: '127.0.0.1', port: PORT, path: '/rest/v1/documents', method: 'POST',
                headers: {'Authorization': 'Bearer ' + token.secret, 'Content-Type': 'application/json', 'Idempotency-Key': key},
            });
            hangUp.on('error', () => resolve());
            hangUp.end(JSON.stringify({name: 'REST hang up'}), () => {
                hangUp.destroy();
                resolve();
            });
        });
        // The first request may still be finishing; a retry waits for it and then answers from the key.
        const again = await create({name: 'REST hang up'}, key);
        expect(again.statusCode).toBe(201);
        createdDocs.push(again.body.document.id);
        expect(await countNamed('REST hang up')).toBe(1);
    });

    test('a request that dies while holding a key leaves nothing behind; a waiting retry then runs', async () => {
        const {reserveKeyInTransaction} = require('../webserver/middleware/restIdempotency');
        const key = 'crash-' + Date.now();
        const body = {name: 'REST crash retry'};
        // Stand-in for an in-flight request: it holds the key in its own, uncommitted transaction.
        const inFlight = await server.db.sequelize.transaction();
        await reserveKeyInTransaction(server, {
            apiUserId: token.token.userId, apiToken: {id: token.token.id}, idempotencyKey: key,
            method: 'POST', baseUrl: '', path: '/rest/v1/documents', body,
        }, inFlight);
        const retry = create(body, key);
        await new Promise((resolve) => setTimeout(resolve, 300));
        await inFlight.rollback(); // the "crash": the database drops the reservation with the transaction
        const res = await retry;
        expect(res.statusCode).toBe(201);
        expect(res.headers['idempotent-replayed']).toBeUndefined();
        createdDocs.push(res.body.document.id);
        expect(await countNamed('REST crash retry')).toBe(1);
    });

    test('a token that lost the route right gets 403, not the stored answer', async () => {
        const narrow = (await request(server.http).post('/auth/api-tokens').set('Cookie', cookie)
            .send({name: 'idempotency narrow', rights: ['frontend.dashboard.documents.view']})).body;
        try {
            const key = 'lost-right-' + Date.now();
            const send = () => request(server.http).post('/rest/v1/documents')
                .set('Authorization', 'Bearer ' + narrow.secret).set('Idempotency-Key', key).send({name: 'REST lost right'});
            const first = await send();
            expect(first.statusCode).toBe(201);
            createdDocs.push(first.body.document.id);
            await models['api_token_right'].update({deleted: true}, {where: {apiTokenId: narrow.token.id}});
            const replay = await send();
            expect(replay.statusCode).toBe(403);
            expect(replay.body.message).toBe('errors.rest.missingTokenRight');
        } finally {
            await request(server.http).delete('/auth/api-tokens/' + narrow.token.id).set('Cookie', cookie);
        }
    });

    test('a key that is too long or not plain ASCII is 400', async () => {
        const res = await create({name: 'REST bad key'}, 'x'.repeat(256));
        expect(res.statusCode).toBe(400);
        expect(res.body.message).toBe('errors.rest.invalidIdempotencyKey');
    });
});
