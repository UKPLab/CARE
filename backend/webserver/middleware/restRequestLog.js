'use strict';

const net = require('net');

// Rows wait in memory and are written with one bulkCreate this often, or sooner at FLUSH_AT_ROWS.
const FLUSH_EVERY_MS = 5 * 1000;
const FLUSH_AT_ROWS = 500;
// Rows held while the database is slow or down. Further rows are dropped and counted.
const MAX_BUFFERED_ROWS = 5000;
const MAX_INT = 2147483647;
// Stored when the client closed the connection before the answer was sent (as nginx logs it).
const CLIENT_CLOSED_STATUS = 499;

/**
 * An IPv6 address as its eight groups (handles "::" and a trailing IPv4 part).
 *
 * @param {string} addr a valid IPv6 address without zone
 * @returns {string[]} eight hex groups
 */
function ipv6Groups(addr) {
    let text = addr;
    const v4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
    if (v4) {
        const p = v4.slice(1).map(Number);
        text = text.slice(0, -v4[0].length) + ((p[0] << 8) | p[1]).toString(16) + ':' + ((p[2] << 8) | p[3]).toString(16);
    }
    const parts = text.split('::');
    const head = parts[0] ? parts[0].split(':') : [];
    if (parts.length === 1) {
        return head;
    }
    const tail = parts[1] ? parts[1].split(':') : [];
    return [...head, ...new Array(8 - head.length - tail.length).fill('0'), ...tail];
}

/**
 * The client IP with its last part removed: IPv4 keeps the first three octets (a.b.c.0), IPv6 the
 * first 48 bits (x:y:z::). Enough to tell networks apart, not to point at one machine.
 *
 * @param {string} ip the request IP (req.ip)
 * @returns {string|null} the truncated IP, or null when it cannot be read
 */
function truncateIp(ip) {
    if (typeof ip !== 'string' || !ip) {
        return null;
    }
    let addr = ip.trim();
    const zone = addr.indexOf('%');
    if (zone >= 0) {
        addr = addr.slice(0, zone);
    }
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(addr);
    if (mapped) {
        addr = mapped[1];
    }
    const kind = net.isIP(addr);
    if (kind === 4) {
        const octets = addr.split('.');
        return `${octets[0]}.${octets[1]}.${octets[2]}.0`;
    }
    if (kind === 6) {
        const groups = ipv6Groups(addr).slice(0, 3).map((group) => parseInt(group, 16).toString(16));
        // Shortest form: trailing zero groups fold into the "::" (e.g. 2001:db8:0:: -> 2001:db8::).
        while (groups.length > 0 && groups[groups.length - 1] === '0') {
            groups.pop();
        }
        return groups.join(':') + '::';
    }
    return null;
}

/**
 * A route path as a regular expression: ":name" stands for one path segment. Express also allows
 * an optional trailing slash and ignores case, so this does too.
 *
 * @param {string} path the route path, e.g. /rest/v1/documents/:idOrHash/file
 * @returns {RegExp}
 */
function routeRegExp(path) {
    const body = path.split('/').map((part) => (part.startsWith(':')
        ? '[^/]+'
        : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('/');
    return new RegExp('^' + body + '/?$', 'i');
}

/**
 * The REST routes of the app as [{path, methods, regexp}], in registration order (the order Express
 * tries them). Only plain string paths under /rest/v1.
 *
 * @param {Object} app the express app
 * @returns {Object[]} the routes
 */
function restRoutesOf(app) {
    const stack = (app && ((app.router && app.router.stack) || (app._router && app._router.stack))) || [];
    const routes = [];
    for (const layer of stack) {
        const route = layer && layer.route;
        if (route && typeof route.path === 'string' && route.path.startsWith('/rest/v1')) {
            routes.push({path: route.path, methods: route.methods || {}, regexp: routeRegExp(route.path)});
        }
    }
    return routes;
}

/**
 * The route pattern of a request (e.g. /rest/v1/documents/:idOrHash/file), never the real URL with
 * its ids or query string. Uses the matched route; when a middleware answered before any route
 * ran (401 expired key, 403 guest, 415, 429, 400 bad Idempotency-Key), the pattern of the route
 * the path would have reached. Null when no route fits (the JSON 404).
 *
 * @param {Object} req express request
 * @param {Object[]} [routes] the REST routes from restRoutesOf, for the fallback
 * @returns {string|null} the pattern
 */
function routePattern(req, routes = []) {
    const path = req.route && req.route.path;
    if (typeof path === 'string') {
        const full = path.startsWith('/rest/v1') ? path : (req.baseUrl || '') + path;
        return full.slice(0, 255);
    }
    const url = typeof req.originalUrl === 'string' ? req.originalUrl.split('?')[0] : '';
    const method = String(req.method).toLowerCase() === 'head' ? 'get' : String(req.method).toLowerCase();
    for (const route of routes) {
        if ((route.methods[method] || route.methods._all) && route.regexp.test(url)) {
            return route.path.slice(0, 255);
        }
    }
    return null;
}

/**
 * The i18n key of an error answer, when it looks like one (letters, digits, dots, dashes,
 * underscores). Anything else is not stored, so no free text from a body can reach the log.
 *
 * @param {*} key res.locals.restErrorKey
 * @returns {string|null}
 */
function safeErrorKey(key) {
    return typeof key === 'string' && /^[A-Za-z][A-Za-z0-9_.-]{0,127}$/.test(key) ? key : null;
}

/**
 * Activity log for /rest/v1. Records each request whose Bearer token was found (bearerAuth sets
 * req.apiTokenAttempt, also for an expired key, a deleted owner, or a guest key), once: when the
 * answer is sent, or when the client closes the connection first. Such an aborted request is stored
 * with status 499, as its handler may still have written data. Unknown tokens are not recorded. Stored per request: token, user, method, route pattern, status,
 * duration, Idempotency replay flag, error key, truncated IP, time. Never the URL, query string,
 * headers, or bodies. Rows are buffered and written in batches; the request never waits, and a
 * failing log never changes an answer. Mount right after restErrorText, so the 401, 403, 415,
 * and 429 answers of the later middleware are seen with their error key.
 *
 * Rows are kept like the other logs (log, ai_log): there is no retention or cleanup.
 *
 * Also sets server.restRequestLog = {flush, stop}; stop() writes what is still buffered.
 *
 * @param {Server} server main server instance
 * @returns {Function} express middleware
 */
function createRestRequestLog(server) {
    const models = server.db.models;
    let buffer = [];
    let dropped = 0;
    let writes = Promise.resolve();

    /**
     * Write everything buffered with one bulkCreate. A failed write is logged once and its rows
     * are dropped.
     *
     * @returns {Promise<void>}
     */
    async function writeBuffered() {
        if (dropped > 0) {
            server.logger.warn(`REST activity log buffer full: dropped ${dropped} rows`);
            dropped = 0;
        }
        if (buffer.length > 0) {
            const batch = buffer;
            buffer = [];
            try {
                await models['api_request_log'].bulkCreate(batch, {hooks: false, validate: false});
            } catch (err) {
                server.logger.error(`REST activity log write failed, dropped ${batch.length} rows: ` + err);
            }
        }
    }

    /**
     * Write everything answered so far. Writes run one after another, so the returned promise
     * resolves only once every row of a request answered before the call is stored (or dropped).
     *
     * @returns {Promise<void>}
     */
    function flush() {
        const run = writes.then(() => writeBuffered());
        writes = run.catch(() => {});
        return run;
    }

    /**
     * Hold one row for the next write, or count it as dropped when the buffer is full.
     *
     * @param {Object} row the api_request_log row
     */
    function enqueue(row) {
        if (buffer.length >= MAX_BUFFERED_ROWS) {
            dropped++;
            return;
        }
        buffer.push(row);
        if (buffer.length === FLUSH_AT_ROWS) {
            flush().catch(() => {});
        }
    }

    const timer = setInterval(() => {
        flush().catch(() => {});
    }, FLUSH_EVERY_MS);
    timer.unref();

    server.restRequestLog = {
        flush,
        async stop() {
            clearInterval(timer);
            await flush();
        },
    };

    // The REST routes, read on the first logged answer (every route is registered by then).
    let routes = null;

    /**
     * Build and queue the row of one request. Never throws.
     *
     * @param {Object} req express request
     * @param {Object} res express response
     * @param {bigint} startedAt process.hrtime.bigint() when the request arrived
     * @param {boolean} answered true when the whole answer was sent ('finish'), false when the
     *   connection closed before that (the client went away)
     */
    function record(req, res, startedAt, answered) {
        try {
            if (req.apiTokenAttempt === undefined || req.apiTokenAttempt === null) {
                return;
            }
            const elapsed = Number((process.hrtime.bigint() - startedAt) / 1000000n);
            if (!routes) {
                routes = restRoutesOf(server.app);
            }
            const status = answered ? res.statusCode : CLIENT_CLOSED_STATUS;
            const row = {
                apiTokenId: req.apiTokenAttempt,
                userId: req.apiTokenAttemptUserId ?? null,
                method: String(req.method).slice(0, 7),
                route: routePattern(req, routes),
                status,
                durationMs: Math.min(Math.max(elapsed, 0), MAX_INT),
                replayed: String(res.getHeader('Idempotent-Replayed')) === 'true',
                errorKey: answered && status >= 400 ? safeErrorKey(res.locals && res.locals.restErrorKey) : null,
                ip: truncateIp(req.ip),
                createdAt: new Date(),
            };
            enqueue(row);
        } catch (err) {
            server.logger.error('REST activity log: recording a request failed: ' + err);
        }
    }

    return function restRequestLog(req, res, next) {
        try {
            const startedAt = process.hrtime.bigint();
            // 'close' also follows a normal 'finish', so only the first of the two records. When the
            // client aborts, only 'close' comes, and the handler may still write after that.
            let recorded = false;
            const once = (answered) => {
                if (!recorded) {
                    recorded = true;
                    record(req, res, startedAt, answered);
                }
            };
            res.on('finish', () => once(true));
            res.on('close', () => once(res.writableFinished));
        } catch (err) {
            server.logger.error('REST activity log: could not watch a request: ' + err);
        }
        next();
    };
}

module.exports = {
    createRestRequestLog,
    truncateIp,
    routePattern,
    restRoutesOf,
    safeErrorKey,
    CLIENT_CLOSED_STATUS,
    FLUSH_EVERY_MS,
    FLUSH_AT_ROWS,
    MAX_BUFFERED_ROWS,
};
