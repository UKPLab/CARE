'use strict';

const revisions = new WeakMap();

/**
 * Login pages have no authenticated socket. This public namespace exposes only
 * guest availability; application data stays on the authenticated namespace.
 * @param {Server} server
 * @returns {void}
 */
function registerLoginOptions(server) {
    const namespace = server.io.of('/login-options');
    namespace.on('connection', async (socket) => {
        const revision = revisions.get(namespace) || 0;
        try {
            const enabled = await server.db.models['setting'].get('app.login.guest');
            // A committed update may have reached this socket during the read.
            if (revision !== (revisions.get(namespace) || 0)) return;
            socket.emit('guestLogin', enabled === 'true');
        } catch (error) {
            server.logger.error('Failed to load login options: ' + error);
            socket.disconnect();
        }
    });
}

/**
 * Publish committed guest availability to open login pages.
 * @param {import('socket.io').Server} io
 * @param {boolean} enabled
 * @returns {void}
 */
function publishLoginOptions(io, enabled) {
    const namespace = io.of('/login-options');
    revisions.set(namespace, (revisions.get(namespace) || 0) + 1);
    namespace.emit('guestLogin', enabled);
}

module.exports = {registerLoginOptions, publishLoginOptions};
