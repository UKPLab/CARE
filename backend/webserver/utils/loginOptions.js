'use strict';

/**
 * Login pages have no authenticated socket. This public namespace exposes only
 * guest availability; application data stays on the authenticated namespace.
 * @param {Server} server
 */
function registerLoginOptions(server) {
    server.io.of('/login-options').on('connection', async (socket) => {
        try {
            const enabled = await server.db.models['setting'].get('app.login.guest');
            socket.emit('guestLogin', enabled === 'true');
        } catch (error) {
            server.logger.error('Failed to load login options: ' + error);
            socket.disconnect();
        }
    });
}

module.exports = {registerLoginOptions};
