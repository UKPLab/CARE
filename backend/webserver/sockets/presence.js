const crypto = require("crypto");
const Socket = require("../Socket.js");

/**
 * Pseudonyms of anonymous users: an adjective and a research role ("Curious physicist").
 * The client translates both; 24 × 30 = 720 combinations.
 */
const ANONYMOUS_ADJECTIVES = [
    "curious", "patient", "meticulous", "bold", "thoughtful", "inventive", "careful", "keen",
    "diligent", "rigorous", "skeptical", "creative", "focused", "observant", "methodical", "insightful",
    "quiet", "tireless", "brilliant", "precise", "daring", "wise", "swift", "calm",
];
/** Released pseudonyms kept back per scope, so someone who comes back does not get the same one */
const RECENTLY_RELEASED = 100;
const ANONYMOUS_ROLES = [
    "physicist", "chemist", "astronomer", "botanist", "geologist", "biologist", "mathematician",
    "linguist", "historian", "archaeologist", "geneticist", "neuroscientist", "oceanographer",
    "meteorologist", "ecologist", "statistician", "cartographer", "cryptographer", "epidemiologist",
    "philosopher", "engineer", "computerScientist", "economist", "anthropologist", "ornithologist",
    "volcanologist", "glaciologist", "seismologist", "microbiologist", "archivist",
];

/**
 * Live presence: who else has the same link open right now ("John is viewing").
 *
 * One presence room per study session or document, so only people working on the same one see each other:
 * - `session`  a session of a collaborative study, opened by the study link (/study/<hash>) or by a
 *              session or review link: everyone in that session. People in other sessions of the same
 *              study are not shown. Non-collaborative studies have no presence at all.
 * - `document` /document/<hash>: everyone who opened the document (also a published one)
 *
 * The client joins with `presenceJoin` and leaves with `presenceLeave` or by disconnecting.
 * Every socket in the room gets its own `presence` list without its own user.
 * Only "is here" is shared: not which step or view someone has open, so nobody can follow
 * another person's way through a study.
 *
 * Privacy: a payload never contains user ids. Users of an anonymized study are sent as a
 * pseudonym only ("Curious physicist" and a random key); their name is not read at all.
 * The pseudonym is random and unique within the study. It stays while the user has the study
 * open in any tab and is given up when they leave, so coming back gives a new, unrelated one:
 * nobody can tell that the same person returned.
 *
 * Study owner and admins, collaborative studies only:
 * - dashboard cards: `presenceWatchStudies` sends `studyPresence` with the people currently
 *   working in each given study (the card shows the count and the first five);
 * - Inspect Sessions modal: `presenceWatchSessions` sends `sessionPresence` with everyone in each
 *   session of one study (all of them, not only five).
 * Both stay up to date.
 *
 * @author Andrii Nikitin
 * @type {PresenceSocket}
 * @class PresenceSocket
 */
class PresenceSocket extends Socket {

    /**
     * Presence entries of this socket, kept on `socket.data` so `fetchSockets()` returns them.
     * @returns {Object<string, {room: string, kind: string, id: number, studyId: (number|null),
     *   userId: number, anonymous: boolean}>} by room
     */
    get presence() {
        if (!this.socket.data.presence) {
            this.socket.data.presence = {};
        }
        return this.socket.data.presence;
    }

    /**
     * May the user read this row (same rules as the tables the dashboard shows)?
     *
     * @param {string} table
     * @param {number} id
     * @returns {Promise<boolean>}
     */
    async canReadRow(table, id) {
        const {filter, accessAllowed} = await this.getReadFilter(
            this.userId, {id, deleted: false}, {}, table, this.rolesUpdatedAt
        );
        if (!accessAllowed) {
            return false;
        }
        return !!(await this.models[table].findOne({where: filter, attributes: ["id"], raw: true}));
    }

    /**
     * Room of a link and whether the user stays anonymous in it.
     *
     * @param {string} kind "session" or "document"
     * @param {number} id id of the study session or document
     * @returns {Promise<{room: string, studyId: (number|null), sessionId: (number|null), anonymous: boolean}|null>}
     *   null when there is no presence for this link or the user may not open it
     */
    async resolveScope(kind, id) {
        if (kind === "document") {
            const documentSocket = this.getSocket("DocumentSocket");
            if (!documentSocket || !(await documentSocket.checkDocumentAccess(id))) {
                return null;
            }
            return {room: `presence:document:${id}`, studyId: null, sessionId: null, anonymous: false};
        }

        // One room per study session, whatever link it was opened by (study, session or review link):
        // people see each other only when they work in the same session
        if (kind === "session") {
            const session = await this.models["study_session"].getById(id);
            if (!session || !(await this.canReadRow("study_session", id))) {
                return null;
            }
            const study = await this.models["study"].getById(session.studyId);
            // Non-collaborative studies have no presence at all, also on session and review links
            if (!study || !study.collab) {
                return null;
            }
            return {room: `presence:session:${id}`, studyId: study.id, sessionId: session.id, anonymous: !!study.anonymize};
        }

        return null;
    }

    /**
     * May the user see who works in a study (dashboard card, Inspect Sessions modal)?
     * Only the study owner and admins, the same people who can inspect its sessions,
     * and only for collaborative studies (others have no presence).
     *
     * @param {number} studyId
     * @returns {Promise<boolean>}
     */
    async canWatchStudy(studyId) {
        const study = await this.models["study"].getById(studyId);
        if (!study || study.deleted || !study.collab) {
            return false;
        }
        return study.userId === this.userId || (await this.isAdmin());
    }

    /**
     * Key of a named person (colour and list key on the client): stable, but does not reveal the user id.
     *
     * @param {string} scope
     * @param {number} userId
     * @returns {string}
     */
    personKey(scope, userId) {
        const secret = process.env.SESSION_SECRET || "care-presence";
        return crypto.createHmac("sha256", secret).update(`${scope}:${userId}`).digest("hex").slice(0, 16);
    }

    /**
     * Pseudonyms in use, per scope (`study:<id>` or a room) and user. Server-wide, in memory.
     * @returns {Map<string, Map<number, {key: string, adjective: string, role: string}>>}
     */
    get pseudonyms() {
        if (!this.server.presencePseudonyms) {
            this.server.presencePseudonyms = new Map();
        }
        return this.server.presencePseudonyms;
    }

    /**
     * The user's pseudonym in a scope. A new one is random and differs from every other one in use there;
     * with all combinations taken (more than 720 people) a number is added.
     *
     * @param {string} scope
     * @param {number} userId
     * @returns {{key: string, adjective: string, role: string, number?: number}}
     */
    pseudonymFor(scope, userId) {
        if (!this.pseudonyms.has(scope)) {
            this.pseudonyms.set(scope, new Map());
        }
        const inScope = this.pseudonyms.get(scope);
        if (inScope.has(userId)) {
            return inScope.get(userId);
        }

        // Same form as the check below: the round the pseudonym came from (shown number - 1, or 0)
        const inUse = [...inScope.values()].map((p) => `${p.adjective}:${p.role}:${p.number ? p.number - 1 : 0}`);
        // Recently released ones are avoided too (not linked to any user), as long as enough are free
        const recent = this.server.presenceRecent?.get(scope) || [];
        const total = ANONYMOUS_ADJECTIVES.length * ANONYMOUS_ROLES.length;
        const taken = new Set(inUse.length + recent.length < total ? [...inUse, ...recent] : inUse);
        let pseudonym = null;
        for (let number = 0; !pseudonym; number++) {
            // Random start, then the next free combination
            const start = crypto.randomInt(total);
            for (let step = 0; step < total; step++) {
                const index = (start + step) % total;
                const adjective = ANONYMOUS_ADJECTIVES[index % ANONYMOUS_ADJECTIVES.length];
                const role = ANONYMOUS_ROLES[Math.floor(index / ANONYMOUS_ADJECTIVES.length)];
                if (!taken.has(`${adjective}:${role}:${number}`)) {
                    pseudonym = {key: crypto.randomBytes(8).toString("hex"), adjective, role};
                    if (number > 0) {
                        pseudonym.number = number + 1;
                    }
                    break;
                }
            }
        }
        inScope.set(userId, pseudonym);
        return pseudonym;
    }

    /**
     * Gives up the user's pseudonym once they have no presence left in the scope (no tab open),
     * so the next visit gets a new one.
     *
     * @param {string} scope `study:<id>` or a room
     * @param {number} userId
     * @param {Array<Object>} remaining presence entries still open in that scope
     * @returns {void}
     */
    releasePseudonym(scope, userId, remaining) {
        if (remaining.some((entry) => entry.userId === userId)) {
            return;
        }
        const inScope = this.pseudonyms.get(scope);
        const released = inScope?.get(userId);
        if (!released) {
            return;
        }
        inScope.delete(userId);
        if (inScope.size === 0) {
            this.pseudonyms.delete(scope);
        }
        if (!this.server.presenceRecent) {
            this.server.presenceRecent = new Map();
        }
        const recent = this.server.presenceRecent.get(scope) || [];
        recent.push(`${released.adjective}:${released.role}:${released.number ? released.number - 1 : 0}`);
        this.server.presenceRecent.set(scope, recent.slice(-RECENTLY_RELEASED));
    }

    /**
     * Scope of the pseudonyms of an entry: the whole study (every link and the dashboard card), else the room.
     *
     * @param {Object} entry presence entry
     * @returns {string}
     */
    scopeOf(entry) {
        return entry.studyId ? `study:${entry.studyId}` : entry.room;
    }

    /**
     * Presence entries still open in a scope (all sockets).
     *
     * @param {Object} entry the presence entry that was closed
     * @returns {Promise<Array<Object>>}
     */
    async remainingInScope(entry) {
        const room = entry.studyId ? `presence-study:${entry.studyId}` : entry.room;
        const sockets = await this.io.in(room).fetchSockets();
        return sockets.flatMap((s) => Object.values(s.data?.presence || {}))
            .filter((e) => this.scopeOf(e) === this.scopeOf(entry));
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
     * People of a set of presence entries, one per user (several tabs count once), as sent to clients.
     *
     * @param {Array<Object>} entries presence entries
     * @param {string} pseudonymScope room (or study scope) the pseudonyms are stable in
     * @returns {Promise<Array<{userId: number, person: Object}>>} userId stays on the server
     */
    async peopleOf(entries, pseudonymScope) {
        const byUser = new Map();
        for (const entry of entries) {
            if (!byUser.has(entry.userId)) {
                byUser.set(entry.userId, entry);
            }
        }
        return Promise.all([...byUser.values()].map(async (entry) => {
            if (entry.anonymous) {
                const {key, adjective, role, number} = this.pseudonymFor(pseudonymScope, entry.userId);
                const person = {key, anonymous: true, adjective, role};
                if (number) {
                    person.number = number;
                }
                return {userId: entry.userId, person};
            }
            return {
                userId: entry.userId,
                person: {
                    key: this.personKey(pseudonymScope, entry.userId),
                    anonymous: false,
                    name: await this.userName(entry.userId),
                },
            };
        }));
    }

    /**
     * Sends every socket in the room the people in it, without the socket's own user.
     *
     * @param {string} room
     * @returns {Promise<void>}
     */
    async broadcastRoom(room) {
        const sockets = await this.io.in(room).fetchSockets();
        const entries = sockets.map((s) => s.data?.presence?.[room]).filter(Boolean);
        // In a study the pseudonym is the same on every link and on the dashboard card
        const studyId = entries.find((entry) => entry.studyId)?.studyId;
        const people = await this.peopleOf(entries, studyId ? `study:${studyId}` : room);
        for (const s of sockets) {
            const own = s.data?.presence?.[room];
            s.emit("presence", {
                room,
                users: people.filter((p) => p.userId !== own?.userId).map((p) => p.person),
            });
        }
    }

    /**
     * People currently working in a study, over all its links (study and session rooms).
     *
     * @param {number} studyId
     * @returns {Promise<Array<{userId: number, person: Object}>>}
     */
    async studyPeople(studyId) {
        const sockets = await this.io.in(`presence-study:${studyId}`).fetchSockets();
        const entries = sockets.flatMap((s) => Object.values(s.data?.presence || {}))
            .filter((entry) => entry.studyId === studyId);
        return this.peopleOf(entries, `study:${studyId}`);
    }

    /**
     * Updates the dashboard cards that watch a study.
     *
     * @param {number} studyId
     * @returns {Promise<void>}
     */
    async broadcastStudy(studyId) {
        const watchers = await this.io.in(`presence-watch:${studyId}`).fetchSockets();
        if (watchers.length) {
            const people = await this.studyPeople(studyId);
            for (const s of watchers) {
                const viewerId = s.data?.userId;
                s.emit("studyPresence", {
                    studies: {[studyId]: people.filter((p) => p.userId !== viewerId).map((p) => p.person)},
                });
            }
        }

        const sessionWatchers = await this.io.in(`presence-sessions:${studyId}`).fetchSockets();
        if (sessionWatchers.length) {
            const sessions = await this.sessionPeople(studyId);
            for (const s of sessionWatchers) {
                s.emit("sessionPresence", {studyId, sessions: this.sessionsFor(sessions, s.data?.userId)});
            }
        }
    }

    /**
     * People currently in each session of a study (study link with its session, session and review links).
     *
     * @param {number} studyId
     * @returns {Promise<Object<number, Array<{userId: number, person: Object}>>>} by session id
     */
    async sessionPeople(studyId) {
        const sockets = await this.io.in(`presence-study:${studyId}`).fetchSockets();
        const bySession = new Map();
        for (const entry of sockets.flatMap((s) => Object.values(s.data?.presence || {}))) {
            if (entry.studyId !== studyId || !entry.sessionId) {
                continue;
            }
            if (!bySession.has(entry.sessionId)) {
                bySession.set(entry.sessionId, []);
            }
            bySession.get(entry.sessionId).push(entry);
        }
        const result = {};
        for (const [sessionId, entries] of bySession) {
            result[sessionId] = await this.peopleOf(entries, `study:${studyId}`);
        }
        return result;
    }

    /**
     * The people of each session as one viewer gets them (without the viewer, empty sessions left out).
     *
     * @param {Object<number, Array<{userId: number, person: Object}>>} sessions from sessionPeople()
     * @param {number} viewerId
     * @returns {Object<number, Array<Object>>}
     */
    sessionsFor(sessions, viewerId) {
        const result = {};
        for (const [sessionId, people] of Object.entries(sessions)) {
            const others = people.filter((p) => p.userId !== viewerId).map((p) => p.person);
            if (others.length) {
                result[sessionId] = others;
            }
        }
        return result;
    }

    /**
     * Join the presence of a link.
     *
     * @socketEvent presenceJoin
     * @param {Object} data
     * @param {string} data.kind "session" or "document"
     * @param {number} data.id id of the study session or document
     * @returns {Promise<string|null>} the room (the client matches incoming lists with it), null without presence
     */
    async joinPresence(data) {
        const id = Number(data?.id);
        const kind = String(data?.kind || "");
        if (!id) {
            return null;
        }
        const scope = await this.resolveScope(kind, id);
        if (!scope) {
            return null;
        }

        this.socket.data.userId = this.userId;
        this.presence[scope.room] = {
            room: scope.room,
            kind,
            id,
            studyId: scope.studyId,
            sessionId: scope.sessionId,
            userId: this.userId,
            anonymous: scope.anonymous,
        };
        this.socket.join(scope.room);
        if (scope.studyId) {
            this.socket.join(`presence-study:${scope.studyId}`);
        }
        await this.broadcastRoom(scope.room);
        if (scope.studyId) {
            await this.broadcastStudy(scope.studyId);
        }
        return scope.room;
    }

    /**
     * Leave the presence of a link.
     *
     * @socketEvent presenceLeave
     * @param {Object} data
     * @param {string} data.room the room `presenceJoin` returned
     * @returns {Promise<void>}
     */
    async leavePresence(data) {
        const entry = this.presence[data?.room];
        if (!entry) {
            return;
        }
        delete this.presence[entry.room];
        this.socket.leave(entry.room);
        if (entry.studyId && !Object.values(this.presence).some((e) => e.studyId === entry.studyId)) {
            this.socket.leave(`presence-study:${entry.studyId}`);
        }
        this.releasePseudonym(this.scopeOf(entry), entry.userId, await this.remainingInScope(entry));
        await this.broadcastRoom(entry.room);
        if (entry.studyId) {
            await this.broadcastStudy(entry.studyId);
        }
    }

    /**
     * Dashboard cards: who is working in these studies now. Only collaborative studies the user
     * owns (or any, for admins) are answered; the list stays up to date until the next call or a disconnect.
     *
     * @socketEvent presenceWatchStudies
     * @param {Object} data
     * @param {number[]} data.studyIds the studies on the cards (at most 200)
     * @returns {Promise<void>}
     */
    async watchStudies(data) {
        const ids = [...new Set((Array.isArray(data?.studyIds) ? data.studyIds : []).map(Number).filter(Boolean))]
            .slice(0, 200);

        for (const room of this.socket.rooms) {
            if (room.startsWith("presence-watch:")) {
                this.socket.leave(room);
            }
        }
        this.socket.data.userId = this.userId;

        const studies = {};
        for (const studyId of ids) {
            if (!(await this.canWatchStudy(studyId))) {
                continue;
            }
            this.socket.join(`presence-watch:${studyId}`);
            studies[studyId] = (await this.studyPeople(studyId))
                .filter((p) => p.userId !== this.userId)
                .map((p) => p.person);
        }
        this.socket.emit("studyPresence", {studies, replace: true});
    }

    /**
     * Inspect Sessions modal: who works in each session of one study now, kept up to date until the
     * next call (studyId 0 stops it) or a disconnect. Separate from `presenceWatchStudies`, so the cards
     * keep theirs. Same rule as the cards: study owner and admins, collaborative studies only.
     *
     * @socketEvent presenceWatchSessions
     * @param {Object} data
     * @param {number} data.studyId
     * @returns {Promise<void>}
     */
    async watchSessions(data) {
        const studyId = Number(data?.studyId) || 0;
        for (const room of this.socket.rooms) {
            if (room.startsWith("presence-sessions:")) {
                this.socket.leave(room);
            }
        }
        if (!studyId || !(await this.canWatchStudy(studyId))) {
            return;
        }
        this.socket.data.userId = this.userId;
        this.socket.join(`presence-sessions:${studyId}`);
        this.socket.emit("sessionPresence", {
            studyId,
            sessions: this.sessionsFor(await this.sessionPeople(studyId), this.userId),
        });
    }

    init() {
        this.createSocket("presenceJoin", this.joinPresence, {}, false);
        this.createSocket("presenceWatchSessions", this.watchSessions, {}, false);
        this.createSocket("presenceLeave", this.leavePresence, {}, false);
        this.createSocket("presenceWatchStudies", this.watchStudies, {}, false);

        // The socket has already left its rooms here, so the others get the lists without it
        this.socket.on("disconnect", async () => {
            const entries = Object.values(this.socket.data?.presence || {});
            const studyIds = new Set();
            for (const entry of entries) {
                try {
                    this.releasePseudonym(this.scopeOf(entry), entry.userId, await this.remainingInScope(entry));
                    await this.broadcastRoom(entry.room);
                    if (entry.studyId) {
                        studyIds.add(entry.studyId);
                    }
                } catch (err) {
                    this.logger.warn("Failed to update presence on disconnect: " + err);
                }
            }
            for (const studyId of studyIds) {
                try {
                    await this.broadcastStudy(studyId);
                } catch (err) {
                    this.logger.warn("Failed to update study presence on disconnect: " + err);
                }
            }
        });
    }
}

module.exports = PresenceSocket;
