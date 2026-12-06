const Socket = require("../Socket.js");

/**
 * Live presence: who else has the same document open in the annotator or editor
 * ("John is viewing this document").
 *
 * The client announces itself with `documentPresenceJoin` and leaves with `documentPresenceLeave`
 * (or by disconnecting). Everyone in the same presence scope gets the current list as
 * `documentPresence`.
 *
 * Scope, so nobody sees people they are not working with:
 * - outside a study: everyone with access to the document
 * - in a collaborative study (`study.collab`): every participant of that study on this document
 * - in any other study: only the same study session (other participants stay hidden)
 *
 * Anonymity: in a study with `anonymize` the user is never listed (no name, no id is sent).
 *
 * @author Andrii Nikitin
 * @type {PresenceSocket}
 * @class PresenceSocket
 */
class PresenceSocket extends Socket {

    /**
     * Presence entries of this socket, kept on `socket.data` so `fetchSockets()` returns them.
     * @returns {Object<string, {room: string, documentId: number, userId: number, anonymous: boolean, mode: string}>}
     */
    get presence() {
        if (!this.socket.data.presence) {
            this.socket.data.presence = {};
        }
        return this.socket.data.presence;
    }

    /**
     * Finds the presence room of a document view and whether the user stays hidden in it.
     *
     * @param {Object} data
     * @param {number} data.documentId
     * @param {number} [data.studySessionId]
     * @returns {Promise<{room: string, anonymous: boolean}|null>} null when the user may not see this view
     */
    async resolveScope(data) {
        const documentSocket = this.getSocket("DocumentSocket");
        if (!documentSocket || !(await documentSocket.checkDocumentAccess(data.documentId))) {
            return null;
        }

        if (!data.studySessionId) {
            return {room: `presence:doc:${data.documentId}`, anonymous: false};
        }

        const session = await this.models["study_session"].getById(data.studySessionId);
        if (!session) {
            return null;
        }
        const study = await this.models["study"].getById(session.studyId);
        if (!study) {
            return null;
        }

        const isOwnSession = session.userId === this.userId;
        const isStudyOwner = study.userId === this.userId;
        if (!isOwnSession && !isStudyOwner && !study.collab) {
            return null;
        }

        const room = study.collab
            ? `presence:study:${study.id}:doc:${data.documentId}`
            : `presence:session:${session.id}:doc:${data.documentId}`;
        return {room, anonymous: !!study.anonymize};
    }

    /**
     * User name from the server-wide cache (same cache as UserSocket.resolveUserName).
     * Not via getSocket("UserSocket"): on disconnect that socket may already be gone.
     *
     * @param {number} userId
     * @returns {Promise<string>}
     */
    async userName(userId) {
        const cache = this.server.cache["userName"];
        if (!(userId in cache)) {
            cache[userId] = await this.models["user"].getUserName(userId);
        }
        return cache[userId];
    }

    /**
     * Sends the current list of visible users to everyone in the room.
     * Several tabs of one user count once; "edit" wins over "view".
     *
     * @param {string} room
     * @param {number} documentId
     * @returns {Promise<void>}
     */
    async broadcastPresence(room, documentId) {
        const sockets = await this.io.in(room).fetchSockets();
        const byUser = new Map();
        for (const s of sockets) {
            const entry = Object.values(s.data?.presence || {}).find((p) => p.room === room);
            if (!entry || entry.anonymous) {
                continue;
            }
            const known = byUser.get(entry.userId);
            if (!known || entry.mode === "edit") {
                byUser.set(entry.userId, {userId: entry.userId, mode: entry.mode});
            }
        }

        const users = await Promise.all([...byUser.values()].map(async (u) => ({
            id: u.userId,
            name: await this.userName(u.userId),
            mode: u.mode,
        })));

        this.io.to(room).emit("documentPresence", {documentId, users});
    }

    /**
     * Announce that this user has the document open.
     *
     * @socketEvent documentPresenceJoin
     * @param {Object} data
     * @param {number} data.documentId The document that is open
     * @param {number} [data.studySessionId] The study session, if opened in a study
     * @param {string} [data.mode] "view" (annotator) or "edit" (editor)
     * @returns {Promise<void>}
     */
    async joinPresence(data) {
        const documentId = Number(data?.documentId);
        if (!documentId) {
            return;
        }
        const scope = await this.resolveScope({...data, documentId});
        if (!scope) {
            return;
        }

        const previous = this.presence[documentId];
        if (previous && previous.room !== scope.room) {
            await this.leavePresence({documentId});
        }

        this.presence[documentId] = {
            room: scope.room,
            documentId,
            userId: this.userId,
            anonymous: scope.anonymous,
            mode: data.mode === "edit" ? "edit" : "view",
        };
        this.socket.join(scope.room);
        await this.broadcastPresence(scope.room, documentId);
    }

    /**
     * Announce that this user closed the document.
     *
     * @socketEvent documentPresenceLeave
     * @param {Object} data
     * @param {number} data.documentId
     * @returns {Promise<void>}
     */
    async leavePresence(data) {
        const documentId = Number(data?.documentId);
        const entry = this.presence[documentId];
        if (!entry) {
            return;
        }
        delete this.presence[documentId];
        this.socket.leave(entry.room);
        await this.broadcastPresence(entry.room, documentId);
    }

    init() {
        this.createSocket("documentPresenceJoin", this.joinPresence, {}, false);
        this.createSocket("documentPresenceLeave", this.leavePresence, {}, false);

        // The socket has already left its rooms here, so the others get the list without it
        this.socket.on("disconnect", async () => {
            const entries = Object.values(this.socket.data?.presence || {});
            for (const entry of entries) {
                try {
                    await this.broadcastPresence(entry.room, entry.documentId);
                } catch (err) {
                    this.logger.warn("Failed to update document presence on disconnect: " + err);
                }
            }
        });
    }
}

module.exports = PresenceSocket;
