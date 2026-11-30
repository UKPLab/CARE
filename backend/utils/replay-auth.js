'use strict';

const crypto = require('crypto');
const { io: SocketIOClient } = require('socket.io-client');


/**
 * Sign a session ID using the express-session HMAC-SHA256 scheme.
 * @param {string} sid - Raw session identifier
 * @param {string} secret - The express-session secret (SESSION_SECRET)
 * @returns {string} Signed session ID in format s:<sid>.<signature>
 */
function signSessionId(sid, secret) {
    const signature = crypto
        .createHmac('sha256', secret)
        .update(sid)
        .digest('base64')
        .replace(/=+$/, '');
    return `s:${sid}.${signature}`;
}

// Replay clients are given the same connect timeout for the handshake and for
// the server's ready signal.
const CONNECT_TIMEOUT_MS = 10000;

// Handshake attempts per replay client (1 try + 2 retries), and the backoff
// between them (socket.io-client's browser defaults: 1 s start, 5 s cap).
const CONNECT_ATTEMPTS = 3;
const RETRY_DELAY_MS = 1000;
const RETRY_MAX_DELAY_MS = 5000;

/**
 * Delete one session row from the store.
 * @param {Object} server - CARE server instance
 * @param {string} sid - Raw session identifier
 * @returns {Promise<void>}
 */
async function deleteSession(server, sid) {
    await server.db.sequelize.query(
        `DELETE FROM "Sessions" WHERE "sid" = :sid`,
        { replacements: { sid } }
    );
}

/**
 * Create an authenticated socket.io-client by writing a Passport
 * session directly to the session store.
 * @param {Object} server - CARE server instance
 * @param {Object} user - User row from DB
 * @param {string} serverUrl - Target server URL
 * @returns {Promise<import("socket.io-client").Socket>} Connected client; client.connectRetries says how many handshake retries it needed. On failure the error carries connectAttempts
 * @throws {Error} If the client fails to connect
 */
async function createAuthenticatedClient(server, user, serverUrl) {
    const sid = crypto.randomBytes(18).toString('hex');

    const sessionData = JSON.stringify({
        cookie: {
            originalMaxAge: null,
            expires: null,
            httpOnly: true,
            path: '/',
        },
        passport: {
            user: {
                id: user.id,
                firstName: user.firstName,
                lastName: user.lastName,
                userName: user.userName,
                email: user.email,
                rolesUpdatedAt: user.rolesUpdatedAt || null,
            },
        },
    });

    // Replay clients mint their own session cookies, so this must be the same
    // secret express-session verifies with in Server.js (#initSessionManagement)
    // — otherwise the middleware rejects them and replay can't authenticate.
    const secret = process.env.SESSION_SECRET;
    if (!secret) {
        throw new Error('SESSION_SECRET is not set — replay cannot mint session cookies');
    }

    const expires = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await server.db.sequelize.query(
        `INSERT INTO "Sessions" ("sid", "expires", "data", "createdAt", "updatedAt")
         VALUES (:sid, :expires, :data, :now, :now)`,
        {
            replacements: {
                sid,
                expires: expires.toISOString(),
                data: sessionData,
                now: new Date().toISOString(),
            },
            type: server.db.sequelize.QueryTypes.INSERT,
        }
    );
    
    const signedSid = signSessionId(sid, secret);
    const cookie = `connect.sid=${encodeURIComponent(signedSid)}`;

    // A browser retries a failed handshake (socket.io's default reconnection),
    // so a replay client does too, a few times with the same backoff. Otherwise
    // one dropped connect fails a whole session and the report shows worse
    // connection problems than students would feel. Only the handshake is
    // retried: reconnecting mid-replay would drop the socket's rooms and change
    // what is being replayed. Retries are kept on the client (connectRetries)
    // so the report can show them separately.
    let lastErr;
    let attempt = 0;
    while (attempt < CONNECT_ATTEMPTS) {
        attempt++;
        const client = SocketIOClient(serverUrl, {
            extraHeaders: { cookie },
            reconnection: false,
            timeout: CONNECT_TIMEOUT_MS,
        });
        try {
            await waitForReady(client, user);
            client.connectRetries = attempt - 1;
            return client;
        } catch (err) {
            client.disconnect();
            lastErr = err;
            // Connected but no ready signal: the server is up but slow. A
            // browser would keep waiting, not reconnect, so don't retry that.
            if (!err.retryable) {
                break;
            }
            if (attempt < CONNECT_ATTEMPTS) {
                await new Promise(resolve => setTimeout(resolve, retryDelay(attempt)));
            }
        }
    }

    // The session row is written before connecting, so a failed connect
    // would leave it behind for its full lifetime. Clean up our own mess.
    await deleteSession(server, sid).catch(() => { /* best effort */ });
    lastErr.connectAttempts = attempt;
    lastErr.message += ` (after ${attempt} connect attempt${attempt === 1 ? '' : 's'})`;
    throw lastErr;
}

/**
 * Wait until a new replay client is connected and the server's per-socket
 * handlers are ready.
 * @param {import("socket.io-client").Socket} client - The client that is connecting
 * @param {Object} user - User row from DB, for the error message
 * @returns {Promise<void>} Resolves on "ready"; rejects on connect_error (err.retryable = true) or when no ready signal arrives in time
 */
function waitForReady(client, user) {
    return new Promise((resolve, reject) => {
        // Wait for the server's "ready" signal rather than a fixed delay. The
        // server emits this once all per-socket handlers are initialized and
        // listening, so the first replayed trace can't race handler setup.
        const timer = setTimeout(() => {
            reject(new Error(`Replay client for user ${user.id} connected but got no ready signal within ${CONNECT_TIMEOUT_MS}ms`));
        }, CONNECT_TIMEOUT_MS);
        client.on('ready', () => {
            clearTimeout(timer);
            resolve();
        });
        client.on('connect_error', (err) => {
            clearTimeout(timer);
            const error = new Error(`Replay auth failed for user ${user.id}: ${err.message}`);
            error.retryable = true;
            reject(error);
        });
    });
}

/**
 * Delay before the next connect attempt, the way socket.io-client's browser
 * default backs off: 1 s, doubling each time, at most 5 s, +/-50% jitter so
 * many clients don't retry in lockstep.
 * @param {number} attempt - The attempt that just failed, starting at 1
 * @returns {number} Delay in ms
 */
function retryDelay(attempt) {
    const base = Math.min(RETRY_MAX_DELAY_MS, RETRY_DELAY_MS * 2 ** (attempt - 1));
    return Math.round(base * (0.5 + Math.random()));
}

/**
 * Disconnect a replay client and remove its session from the store.
 * @param {Object} server - CARE server instance
 * @param {import("socket.io-client").Socket} client - The replay client to clean up
 * @returns {Promise<void>}
 */
async function cleanupSession(server, client) {
    if (!client) {
        return;
    }
    try {
        const cookie = client.io.opts.extraHeaders?.cookie || '';
        const match = cookie.match(/connect\.sid=s%3A([^.]+)\./);
        if (match) {
            await deleteSession(server, match[1]);
        }
        client.disconnect();
    } catch (err) {
        // Best-effort: a failure here won't corrupt replay results, but a failed
        // DELETE leaves an orphaned row in "Sessions", so surface it.
        server.logger.warn("Replay session cleanup failed: " + err.message);
    }
}

module.exports = {
    createAuthenticatedClient,
    cleanupSession,
};