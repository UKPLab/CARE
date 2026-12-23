// No database and no server here: the route files are only registered on a bare express app.
// The Swagger UI page is not under test here; a stand-in keeps this suite free of that package.
jest.mock('swagger-ui-express', () => ({serveFiles: () => [], setup: () => (req, res, next) => next()}), {virtual: true});
// sequelize and uuid are ESM-only under jest on Node 22 (CI); the route files need them only at load time.
jest.mock('uuid', () => ({v4: () => '00000000-0000-4000-8000-000000000000'}));
jest.mock('sequelize', () => ({Op: {}, Model: class {}}));
// The right and heavy-limit middleware come back tagged with what they check, so the rights test
// below can read them off each route's stack. They still behave as before when called.
jest.mock('../../webserver/middleware/bearerAuth', () => {
    const actual = jest.requireActual('../../webserver/middleware/bearerAuth');
    const tag = (middleware, mode, rights) => Object.assign(middleware, {careRights: {mode, rights: [...rights]}});
    return {
        ...actual,
        requireTokenRight: (server, right) => tag(actual.requireTokenRight(server, right), 'all', [right]),
        requireAllTokenRights: (server, rights) => tag(actual.requireAllTokenRights(server, rights), 'all', rights),
        requireAnyTokenRight: (server, rights) => tag(actual.requireAnyTokenRight(server, rights), 'any', rights),
    };
});
jest.mock('../../webserver/middleware/restRateLimit', () => {
    const actual = jest.requireActual('../../webserver/middleware/restRateLimit');
    // A wrapper, not the shared limiter itself, so the tag stays on this route's middleware only.
    const heavyRateLimit = (server) => {
        const limiter = actual.heavyRateLimit(server);
        return Object.assign((req, res, next) => limiter(req, res, next), {careHeavy: true});
    };
    return {...actual, heavyRateLimit};
});

const fs = require('fs');
const path = require('path');
const express = require('express');
const registerRestRoutes = require('../../webserver/routes/rest');
const {restRoutesOf} = require('../../webserver/middleware/restRequestLog');
const {bundleOpenApiSpec, readOpenApiParts} = require('../../webserver/rest/openapi');
const {bundleText, TARGET} = require('../../scripts/openapi-bundle');

const BACKEND = path.join(__dirname, '../..');
const ROUTES_DIR = path.join(BACKEND, 'webserver/routes/rest');
const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

// Route files whose paths file is not written yet: their routes may still be missing from the spec.
// Whoever writes webserver/rest/openapi/paths/<area>.yaml removes the area here in the same change.
// The list must only shrink; the test fails when a listed area is already fully documented.
const PENDING_AREAS = [];

/**
 * A server object with just enough for the route files to register their routes: no database,
 * no HTTP listener.
 *
 * @returns {Object} {app, db, logger}
 */
function stubServer() {
    const noop = () => {};
    return {
        app: express(),
        db: {models: new Proxy({}, {get: () => ({})})},
        logger: {info: noop, warn: noop, error: noop, debug: noop},
    };
}

/**
 * The /rest/v1 routes an express app has, as "METHOD /rest/v1/path/{param}".
 *
 * @param {Object} app the express app
 * @returns {string[]} the operations, sorted
 */
function operationsOf(app) {
    const operations = [];
    for (const route of restRoutesOf(app)) {
        for (const method of Object.keys(route.methods).filter((name) => name !== '_all')) {
            operations.push(`${method.toUpperCase()} ${route.path.replace(/:(\w+)/g, '{$1}')}`);
        }
    }
    return operations.sort();
}

/**
 * What the middleware of each /rest/v1 route checks, read from the tags the mocked
 * requireTokenRight / requireAllTokenRights / requireAnyTokenRight / heavyRateLimit leave on it.
 *
 * @param {Object} app the express app
 * @returns {Map<string, Object>} "METHOD /rest/v1/path/{param}" to {checks: [{mode, rights}], heavy}
 */
function routeMiddlewareOf(app) {
    const stack = (app.router && app.router.stack) || (app._router && app._router.stack) || [];
    const found = new Map();
    for (const {route} of stack.filter((layer) => layer.route && layer.route.path.startsWith('/rest/v1'))) {
        for (const method of Object.keys(route.methods).filter((name) => name !== '_all')) {
            // A layer without a method belongs to every method of the route (route.all).
            const handles = route.stack.filter((layer) => !layer.method || layer.method === method).map((layer) => layer.handle);
            found.set(`${method.toUpperCase()} ${route.path.replace(/:(\w+)/g, '{$1}')}`, {
                checks: handles.filter((handle) => handle.careRights).map((handle) => handle.careRights),
                heavy: handles.some((handle) => handle.careHeavy),
            });
        }
    }
    return found;
}

/**
 * Register each route file on its own app, to know which file (area) a route comes from.
 *
 * @returns {Map<string, string>} operation to area (the route file name without .js)
 */
function operationAreas() {
    const areas = new Map();
    const files = fs.readdirSync(ROUTES_DIR).filter((name) => name.endsWith('.js') && name !== 'index.js');
    for (const file of files) {
        const area = file.replace(/\.js$/, '');
        const registers = Object.values(require(path.join(ROUTES_DIR, file)))
            .filter((value) => typeof value === 'function' && /^registerRest\w*Routes$/.test(value.name));
        for (const register of registers) {
            const server = stubServer();
            register(server);
            for (const operation of operationsOf(server.app)) {
                areas.set(operation, areas.has(operation) ? `${areas.get(operation)}+${area}` : area);
            }
        }
    }
    return areas;
}

/**
 * The operations of an OpenAPI paths object, as "METHOD /path".
 *
 * @param {Object} paths the paths object
 * @returns {string[]} the operations
 */
function specOperations(paths) {
    const operations = [];
    for (const [route, item] of Object.entries(paths || {})) {
        for (const method of METHODS.filter((name) => item[name])) {
            operations.push(`${method.toUpperCase()} ${route}`);
        }
    }
    return operations.sort();
}

/**
 * Every operation of the bundle with its path, method, path item, and operation object.
 *
 * @param {Object} spec the bundled document
 * @returns {Array<Object>} {key, route, method, item, op}
 */
function eachOperation(spec) {
    const list = [];
    for (const [route, item] of Object.entries(spec.paths)) {
        for (const method of METHODS.filter((name) => item[name])) {
            list.push({key: `${method.toUpperCase()} ${route}`, route, method, item, op: item[method]});
        }
    }
    return list;
}

/**
 * Follow a local $ref ("#/components/...") in the bundle.
 *
 * @param {Object} spec the bundled document
 * @param {string} ref the reference
 * @returns {*} the target, or undefined when it does not exist
 */
function resolveRef(spec, ref) {
    if (typeof ref !== 'string' || !ref.startsWith('#/')) {
        return undefined;
    }
    return ref.slice(2).split('/').map((part) => part.replace(/~1/g, '/').replace(/~0/g, '~'))
        .reduce((node, part) => (node && typeof node === 'object' ? node[part] : undefined), spec);
}

/**
 * Every $ref value in a document, with where it sits.
 *
 * @param {*} node the document or a part of it
 * @param {string} where the location so far
 * @param {Array<Object>} found collects {where, ref}
 * @returns {Array<Object>} found
 */
function collectRefs(node, where = '#', found = []) {
    if (Array.isArray(node)) {
        node.forEach((child, index) => collectRefs(child, `${where}/${index}`, found));
    } else if (node && typeof node === 'object') {
        for (const [key, value] of Object.entries(node)) {
            if (key === '$ref') {
                found.push({where, ref: value});
            } else {
                collectRefs(value, `${where}/${key}`, found);
            }
        }
    }
    return found;
}

/**
 * Every quoted dotted name in the route and REST function files and the rights migrations: the
 * right names that exist.
 *
 * @returns {Set<string>} the names
 */
function knownRightNames() {
    const sources = [
        ...['webserver/routes/rest', 'webserver/rest', 'webserver/middleware'].flatMap((dir) =>
            fs.readdirSync(path.join(BACKEND, dir)).filter((name) => name.endsWith('.js')).map((name) => path.join(BACKEND, dir, name))),
        ...fs.readdirSync(path.join(BACKEND, 'db/migrations')).filter((name) => name.includes('rights'))
            .map((name) => path.join(BACKEND, 'db/migrations', name)),
    ];
    const names = new Set();
    for (const file of sources) {
        for (const match of fs.readFileSync(file, 'utf8').matchAll(/["'`]([a-z][\w-]*(?:\.[\w-]+)+)["'`]/g)) {
            names.add(match[1]);
        }
    }
    return names;
}

describe('REST OpenAPI description', () => {
    const fullServer = stubServer();
    registerRestRoutes(fullServer);
    const routes = operationsOf(fullServer.app);
    const areas = operationAreas();
    const spec = bundleOpenApiSpec();
    const documented = specOperations(spec.paths);
    const parts = readOpenApiParts();

    test('finds the REST routes and their route files', () => {
        expect(routes.length).toBeGreaterThan(80);
        expect(areas.size).toBeGreaterThan(80);
    });

    test('every route comes from exactly one route file', () => {
        expect(routes.filter((operation) => !areas.has(operation))).toEqual([]);
        expect([...areas].filter(([, area]) => area.includes('+'))).toEqual([]);
    });

    test('every route of a documented area is in the spec', () => {
        const missing = routes.filter((operation) => !documented.includes(operation)
            && !PENDING_AREAS.includes(areas.get(operation)));
        expect(missing).toEqual([]);
    });

    test('every operation in the spec is a registered route', () => {
        expect(documented.filter((operation) => !routes.includes(operation))).toEqual([]);
    });

    test('each operation sits in the paths file of its route file', () => {
        const misplaced = [];
        for (const part of parts.paths) {
            for (const operation of specOperations(part.data.paths)) {
                const area = areas.get(operation);
                if (area && area !== part.area) {
                    misplaced.push(`${operation}: in paths/${part.area}.yaml, belongs in paths/${area}.yaml`);
                }
            }
        }
        expect(misplaced).toEqual([]);
    });

    test('PENDING_AREAS lists only route files that are not fully documented yet', () => {
        const allAreas = new Set(areas.values());
        expect(PENDING_AREAS.filter((area) => !allAreas.has(area))).toEqual([]);
        const done = PENDING_AREAS.filter((area) => routes
            .filter((operation) => areas.get(operation) === area)
            .every((operation) => documented.includes(operation)));
        // A listed area whose routes are all documented: remove it from PENDING_AREAS.
        expect(done).toEqual([]);
    });

    test('is OpenAPI 3.0 with info, servers, and the bearer scheme', () => {
        expect(spec.openapi).toMatch(/^3\.0\.\d+$/);
        expect(spec.info.title).toBe('CARE REST API');
        expect(spec.servers).toEqual([expect.objectContaining({url: '/'})]);
        expect(spec.security).toEqual([{bearerAuth: []}]);
        expect(spec.components.securitySchemes.bearerAuth).toMatchObject({type: 'http', scheme: 'bearer'});
    });

    test('every $ref resolves inside the bundle', () => {
        const broken = collectRefs(spec).filter(({ref}) => resolveRef(spec, ref) === undefined)
            .map(({where, ref}) => `${where}: ${ref}`);
        expect(broken).toEqual([]);
    });

    test('every operation has a unique operationId, a summary, known tags, and responses', () => {
        const tagNames = new Set((spec.tags || []).map((tag) => tag.name));
        const problems = [];
        const ids = new Map();
        for (const {key, op} of eachOperation(spec)) {
            if (typeof op.operationId !== 'string' || !/^[a-z][A-Za-z0-9]*$/.test(op.operationId)) {
                problems.push(`${key}: operationId missing or not camelCase`);
            } else if (ids.has(op.operationId)) {
                problems.push(`${key}: operationId ${op.operationId} also used by ${ids.get(op.operationId)}`);
            } else {
                ids.set(op.operationId, key);
            }
            if (typeof op.summary !== 'string' || !op.summary.trim()) {
                problems.push(`${key}: no summary`);
            }
            if (!Array.isArray(op.tags) || op.tags.length === 0 || op.tags.some((tag) => !tagNames.has(tag))) {
                problems.push(`${key}: tags missing or not listed in index.yaml`);
            }
            const statuses = Object.keys(op.responses || {});
            if (!statuses.some((status) => /^2\d\d$/.test(status))) {
                problems.push(`${key}: no 2xx response`);
            }
        }
        expect(problems).toEqual([]);
    });

    test('every operation with a key documents 401, 403, and 429 and lists its rights', () => {
        const rights = knownRightNames();
        const problems = [];
        for (const {key, op} of eachOperation(spec)) {
            const open = Array.isArray(op.security) && op.security.length === 0;
            if (!Array.isArray(op['x-care-rights'])) {
                problems.push(`${key}: no x-care-rights (use [] when any valid key may call it)`);
                continue;
            }
            for (const right of op['x-care-rights']) {
                if (!rights.has(right)) {
                    problems.push(`${key}: unknown right ${right}`);
                }
            }
            if (open && op['x-care-rights'].length > 0) {
                problems.push(`${key}: security: [] but x-care-rights is not empty`);
            }
            if (!open) {
                for (const status of ['401', '403', '429']) {
                    if (!op.responses?.[status]) {
                        problems.push(`${key}: ${status} not documented`);
                    }
                }
            }
        }
        expect(problems).toEqual([]);
    });

    test('x-care-rights, x-care-rights-mode and x-care-heavy match the middleware each route uses', () => {
        const middleware = routeMiddlewareOf(fullServer.app);
        const sorted = (list) => [...list].sort();
        const problems = [];
        for (const {key, op} of eachOperation(spec)) {
            const used = middleware.get(key);
            if (!used) {
                continue; // not a registered route: the test above reports it
            }
            if (used.checks.length > 1) {
                // bearerAuth.js: one right middleware per route, since the body is checked right after it.
                problems.push(`${key}: ${used.checks.length} right middlewares, use one`);
                continue;
            }
            const check = used.checks[0] || {mode: 'all', rights: []};
            // "Any of one right" is the same as "all of it"; only several rights make the mode matter.
            const anyOf = check.mode === 'any' && check.rights.length > 1;
            const documentedRights = Array.isArray(op['x-care-rights']) ? op['x-care-rights'] : [];
            if (JSON.stringify(sorted(documentedRights)) !== JSON.stringify(sorted(check.rights))) {
                problems.push(`${key}: x-care-rights [${documentedRights}] but the route checks [${check.rights}]`);
            }
            if ((op['x-care-rights-mode'] === 'any') !== anyOf) {
                problems.push(`${key}: x-care-rights-mode ${op['x-care-rights-mode'] || '(none)'} but the route needs ${anyOf ? 'any' : 'all'}`);
            }
            if ((op['x-care-heavy'] === true) !== used.heavy) {
                problems.push(`${key}: x-care-heavy ${op['x-care-heavy'] || '(none)'} but heavyRateLimit is ${used.heavy ? '' : 'not '}on the route`);
            }
        }
        expect(middleware.size).toBe(routes.length);
        expect(problems).toEqual([]);
    });

    test('every operation ends with one generated "Key rights" line, and no paths file writes one by hand', () => {
        const problems = [];
        for (const {key, op} of eachOperation(spec)) {
            const lines = (op.description || '').split('\n').filter((line) => line.includes('**Key rights:**'));
            if (lines.length !== 1 || !op.description.trimEnd().endsWith(lines[0])) {
                problems.push(`${key}: expected one Key rights line at the end, found ${lines.length}`);
            }
            // A right without a form label would show its raw name before the brackets.
            if (lines[0] && /\*\*Key rights:\*\* [^(]*\b(frontend|backend)\./.test(lines[0])) {
                problems.push(`${key}: a right has no label: ${lines[0]}`);
            }
        }
        for (const {file} of parts.paths) {
            if (fs.readFileSync(file, 'utf8').includes('Key rights')) {
                problems.push(`${path.basename(file)}: writes "Key rights" by hand; it is generated`);
            }
        }
        expect(problems).toEqual([]);
    });

    test('the Key rights line uses the API key form\'s feature names', () => {
        const line = (route, method) => spec.paths[route][method].description.split('\n').pop();
        expect(line('/rest/v1/documents/upload', 'post'))
            .toBe('**Key rights:** Documents + Upload files (`documents.view`, `documents.upload`)');
        expect(line('/rest/v1/documents/{idOrHash}/file', 'put'))
            .toBe('**Key rights:** Documents + Replace a document\'s file (`documents.view`, `assignments.replaceDeleteSubmissions`)');
        expect(line('/rest/v1/projects', 'get'))
            .toBe('**Key rights:** one of Projects, Documents (`projects.view`, `documents.view`)');
        expect(line('/rest/v1/me', 'get')).toBe('**Key rights:** none, any valid key works.');
        expect(line('/rest/v1/openapi.json', 'get')).toBe('**Key rights:** none, no key needed.');
    });

    test('every path parameter is declared, and every declared one is in the path', () => {
        const problems = [];
        for (const {key, route, item, op} of eachOperation(spec)) {
            const declared = [...(item.parameters || []), ...(op.parameters || [])]
                .map((param) => (param.$ref ? resolveRef(spec, param.$ref) : param))
                .filter((param) => param && param.in === 'path')
                .map((param) => param.name);
            const inPath = [...route.matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
            for (const name of inPath.filter((param) => !declared.includes(param))) {
                problems.push(`${key}: path parameter ${name} not declared`);
            }
            for (const name of declared.filter((param) => !inPath.includes(param))) {
                problems.push(`${key}: parameter ${name} is not in the path`);
            }
        }
        expect(problems).toEqual([]);
    });

    test('the Sphinx copy (docs/source/_static/openapi.json) is up to date', () => {
        const current = fs.existsSync(TARGET) ? fs.readFileSync(TARGET, 'utf8') : '';
        // When this fails: cd backend && npm run openapi:bundle
        expect(current === bundleText(spec)).toBe(true);
    });
});
