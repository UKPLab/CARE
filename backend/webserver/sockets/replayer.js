'use strict';

const Socket = require('../Socket.js');
const { replayUserTraces } = require('../../utils/replay-worker');
const { groupTracesBySocket, buildActiveSessions, reviveBuffers, extractRecordedHashes} = require('../../utils/replay-sessions');
const throttle = require('lodash/throttle');
const TranslatableError = require('../../utils/TranslatableError');

// Ceilings on caller-supplied load parameters. Replay opens real sockets
// against this server, so an unbounded value is a self-inflicted outage rather
// than a test.
const MAX_ITERATIONS = 100;
const MAX_CONCURRENCY = 500;
const MAX_HOLD_HOURS = 24;

/**
 * Keep only the table and row count of each Refresh a trace received. A long
 * held run streams thousands of sessions to the CLI, and the row lists (one
 * entry per row of every broadcast, which grows with the data) filled the
 * CLI's heap; the reports only count the Refresh events.
 * @param {Object} trace - A latency or error entry from replayUserTraces
 * @returns {Object} The same entry with dbChanges reduced to {table, recordCount}
 */
function compactDbChanges(trace) {
    if (!Array.isArray(trace.dbChanges)) {
        return trace;
    }
    return {
        ...trace,
        dbChanges: trace.dbChanges.map(c => ({ table: c.table, recordCount: c.recordCount })),
    };
}

/**
 * Handles replaying recorded socket events for stress testing.
 *
 * Scaling mode (pooled): all selected recordings' sessions are combined
 * into one pool of N sessions. Iteration K runs K * N parallel sockets,
 * cycling through the pool with wraparound (linear add per iteration).
 *
 * Example: recording A=[a1, a2], recording B=[b3], maxIterations=3
 *   Iteration 1: [a1, a2, b3]                              (3 sockets)
 *   Iteration 2: [a1, a2, b3, a1, a2, b3]                  (6 sockets)
 *   Iteration 3: [a1, a2, b3, a1, a2, b3, a1, a2, b3]      (9 sockets)
 *
 * @type {ReplayerSocket}
 * @class ReplayerSocket
 */
class ReplayerSocket extends Socket {

    /**
     * Pool sessions and run a scaling test across the combined pool. Input is
     * either recordingIds (loaded from the DB) or sessions (supplied from
     * exported recording files, so the CLI can replay without importing) —
     * exactly one of the two.
     *
     * @param {Object} data - Input data from the caller (frontend or perf CLI)
     * @param {boolean} [data.sequential=false] - Replay sessions one at a time instead of in parallel
     * @param {Array<number>} [data.recordingIds] - Recordings to pool from the DB
     * @param {Array<Object>} [data.sessions] - Sessions from exported files; each is {sessionKey?, recordingName?, traces}
     * @param {string} [data.timingMode="fast"] - "realtime" preserves original delays, "fast" skips them
     * @param {boolean} [data.continueOnFailure=false] - If true, scaling continues past failed iterations
     * @param {number} [data.maxIterations] - Scaling iterations to run; required unless singleLevel is set
     * @param {number} [data.ackTimeout=2000] - Max ms to wait for the server to ack each trace
     * @param {string} [data.progressId=null] - Id to emit progressUpdate against; null disables progress
     * @param {number} [data.latencyThreshold=Infinity] - Stop if a level's p95 latency exceeds this (ms)
     * @param {number} [data.singleLevel=null] - Run one level at this concurrency instead of scaling
     * @param {boolean} [data.notifyOnStop=true] - Send a toast when a run stops early; CLI callers pass false
     * @param {number} [data.holdMs=null] - With singleLevel: keep that many sessions running for this long, starting the next session as soon as one finishes (results stream back as replayResults)
     * @param {number} [data.rampUpMs=0] - With holdMs: start the first sessions spread evenly over this many ms instead of all at once
     * @param {Object} options - Additional configuration parameter
     * @returns {Promise<Array<Object>|Object>} Iteration results, or one level's result when singleLevel is set
     * @throws {Error} If the caller is not an admin, if neither or both of recordingIds/sessions are given, if maxIterations is invalid, or if the pool is empty
     */
    async replayRun(data, options) {
        if (!(await this.isAdmin())) {
            throw new TranslatableError("errors.users.adminAccessRequired");
        }
        const {
            recordingIds,
            sessions,
            timingMode = 'fast',
            continueOnFailure = false,
            maxIterations,
            ackTimeout = 2000,
            progressId = null,
            latencyThreshold = Infinity,
            singleLevel = null,
            sequential = false,
            notifyOnStop = true,
            holdMs = null,
            rampUpMs = 0,
        } = data;

        const hasIds = Array.isArray(recordingIds) && recordingIds.length > 0;
        const hasSessions = Array.isArray(sessions) && sessions.length > 0;
        if (hasIds && hasSessions) {
            throw new TranslatableError("errors.socketProfiler.provideEitherNotBoth");
        }
        if (!hasIds && !hasSessions) {
            throw new TranslatableError("errors.socketProfiler.provideRecordingsOrSessions");
        }
        if (singleLevel !== null && !Number.isInteger(singleLevel)) {
            throw new TranslatableError("errors.socketProfiler.singleLevelNotInteger");
        }
        if (Number.isInteger(singleLevel) && (singleLevel < 1 || singleLevel > MAX_CONCURRENCY)) {
            throw new TranslatableError("errors.socketProfiler.singleLevelOutOfRange", { max: MAX_CONCURRENCY });
        }
        if (holdMs !== null && (singleLevel === null || !Number.isInteger(holdMs) || holdMs < 1000 || holdMs > MAX_HOLD_HOURS * 3600000)) {
            throw new TranslatableError("errors.socketProfiler.holdOutOfRange", { max: MAX_HOLD_HOURS });
        }
        if (rampUpMs !== 0 && (holdMs === null || !Number.isInteger(rampUpMs) || rampUpMs < 0 || rampUpMs > holdMs)) {
            throw new TranslatableError("errors.socketProfiler.rampUpOutOfRange");
        }
        if (singleLevel === null && (!Number.isInteger(maxIterations) || maxIterations < 1 || maxIterations > MAX_ITERATIONS)) {
            throw new TranslatableError("errors.socketProfiler.maxIterationsOutOfRange", { max: MAX_ITERATIONS });
        }

        // Pool from the DB (recordingIds) or straight from a file payload
        // (sessions). Both return the same {sessions, userMap} shape.
        const pool = hasSessions
            ? await this.buildSessionPoolFromPayload(sessions)
            : await this.buildSessionPool(recordingIds);

        if (pool.sessions.length === 0) {
            throw new TranslatableError("errors.socketProfiler.noReplayableSessions");
        }

        // The scaling path runs level * N concurrent sockets at its peak, so
        // MAX_CONCURRENCY (enforced per-level in runOneLevel) can be blown past
        // here even when maxIterations is within MAX_ITERATIONS. Reject up front
        // rather than open thousands of sockets against the server.
        if (singleLevel === null) {
            const peakConcurrency = maxIterations * pool.sessions.length;
            if (peakConcurrency > MAX_CONCURRENCY) {
                throw new TranslatableError("errors.socketProfiler.peakConcurrencyExceeded", {
                    peak: peakConcurrency,
                    iterations: maxIterations,
                    sessions: pool.sessions.length,
                    limit: MAX_CONCURRENCY,
                });
            }
        }

        // Replay-target URL. Defaults to the local content server, but can be
        // overridden via REPLAY_TARGET_URL for deployments where the content
        // server isn't on localhost or uses a non-standard host/port.
        const serverUrl = process.env.REPLAY_TARGET_URL
            || `http://localhost:${process.env.CONTENT_SERVER_PORT || 3001}`;

        if (Number.isInteger(singleLevel) && singleLevel > 0 && holdMs !== null) {
            return await this.runHeldLevel(pool, serverUrl, timingMode, singleLevel, ackTimeout, holdMs, rampUpMs, progressId);
        }

        if (Number.isInteger(singleLevel) && singleLevel > 0) {
            return await this.runOneLevel(pool, serverUrl, timingMode, singleLevel, ackTimeout, progressId);
        }

        const iterations = await this.runScalingTest(
            pool, serverUrl, timingMode, continueOnFailure, maxIterations, ackTimeout, progressId, latencyThreshold, sequential, notifyOnStop
        );

        return iterations;
    }

    /**
     * Load all selected recordings' traces and combine them into one pool of
     * sessions. Each session keeps a reference to its source recording so we
     * can label results with the recording name.
     *
     * @param {Array<number>} recordingIds - Recordings to pool
     * @returns {Promise<{sessions: Array, userMap: Map}>} Pooled sessions and the user lookup needed for replay
     */
    async buildSessionPool(recordingIds) {
        const sessions = [];
        const userIdSet = new Set();

        // Fetch all recordings up front (one query) and index by id, rather
        // than a findByPk per id inside the loop.
        const recordings = await this.models['recording'].getAllByKeyValues('id', recordingIds);
        const recordingById = new Map(recordings.map(r => [r.id, r]));

        for (const recordingId of recordingIds) {
            const recording = recordingById.get(recordingId);
            if (!recording) {
                this.logger.warn(`Replay: recording ${recordingId} not found or deleted — skipped`);
                continue;
            }

            // Only client->server traces are replayable; server pushes are
            // captured for diagnostics but must not be emitted back.
            // Postgres has no binary type inside JSONB, so a captured Buffer
            // comes back as a plain {type:'Buffer', data:[…]} object. Restore
            // it here so handlers expecting file bytes get a real Buffer.
            const allTraces = (await this.models['trace'].getAllByKey('recordingId', recordingId))
                .map(t => ({ ...t, payload: reviveBuffers(t.payload) }));
            const traces = allTraces
                .filter(t => t.direction === true)
                .sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime());
            if (traces.length === 0) continue;

            const sessionMap = groupTracesBySocket(traces);
            for (const [key, session] of sessionMap) {
                sessions.push({
                    sessionKey: key,
                    userId: session.userId,
                    traces: session.traces,
                    recordingId,
                    recordingName: recording.name,
                });
                userIdSet.add(session.userId);
            }
        }

        const users = await this.models['user'].getAllByKeyValues('id', Array.from(userIdSet));
        const userMap = new Map(users.map(u => [u.id, u]));

        // A recorded user may have been deleted since capture. Those sessions
        // can't be authenticated, so drop them rather than let a missing user
        // crash the whole run in the replay worker.
        const replayable = sessions.filter(s => {
            if (userMap.has(s.userId)) {
                return true;
            }
            this.logger.warn(`Replay: user ${s.userId} no longer exists — session ${s.sessionKey} skipped`);
            return false;
        });

        return { sessions: replayable, userMap };
    }

    /**
     * Build the same {sessions, userMap} pool from exported recording files
     * instead of the DB, so the CLI can replay without importing.
     *
     * Each session replays as the user it was recorded under, resolved by id
     * against this database — the same treatment the DB path gives its own
     * sessions. Sessions whose recorded user does not exist here are dropped.
     * The recording data itself never touches the DB.
     *
     * @param {Array<Object>} payloadSessions - Sessions from files; each is {sessionKey?, recordingName?, traces: Array<Object>}
     * @returns {Promise<{sessions: Array, userMap: Map}>} Pooled sessions and the user lookup needed for replay
     */
   async buildSessionPoolFromPayload(payloadSessions) {
        const sessions = [];
        const userIdSet = new Set();

        for (const incoming of payloadSessions) {
            const rawTraces = Array.isArray(incoming.traces) ? incoming.traces : [];
            // File contents are unvalidated input: a trace without a usable
            // action name would be emitted as-is by the replay worker.
            // Incoming Refresh traces carry each row as it existed at capture
            // time, hash included. They aren't replayable, but they're the only
            // record of what hash a row had then — the replay generates new
            // ones, so this is what lets the worker map old to new.
            const recordedHashes = extractRecordedHashes(rawTraces);

            const traces = rawTraces
                .filter(t => t && t.direction === true && typeof t.action === 'string' && t.action.length > 0)
                .sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime());
            if (traces.length === 0) continue;

            const sessionMap = groupTracesBySocket(traces);
            const multiSession = sessionMap.size > 1;
            for (const [key, session] of sessionMap) {
                sessions.push({
                    // The file's own key only identifies the file, so it can't
                    // label more than one session from it.
                    sessionKey: (!multiSession && incoming.sessionKey) ? incoming.sessionKey : key,
                    userId: session.userId,
                    traces: session.traces,
                    recordingId: null,
                    recordingName: incoming.recordingName || 'file',
                    recordedHashes,
                });
                userIdSet.add(session.userId);
            }
        }

        const users = await this.models['user'].getAllByKeyValues('id', Array.from(userIdSet));
        const userMap = new Map(users.map(u => [u.id, u]));

        // A recorded user may not exist on this database. Those sessions can't
        // be authenticated, so drop them rather than let a missing user surface
        // as an auth failure mid-replay.
        const replayable = [];
        for (const s of sessions) {
            if (userMap.has(s.userId)) {
                replayable.push(s);
                continue;
            }
            this.logger.warn(`Replay: user ${s.userId} from file not found on this database — session ${s.sessionKey} skipped`);
        }

        return { sessions: replayable, userMap };
    }

    /**
     * Build a throttled per-trace progress reporter. Emits at most once per
     * 500ms and only on whole-percent changes, so a large run doesn't flood the
     * socket with thousands of events. (Throttle per Dennis's suggestion.)
     * @param {string|null} progressId - Id to emit against; null disables reporting
     * @param {number} totalTraces - Denominator for the percentage
     * @returns {{onTraceProgress: Function, flush: Function}} Reporter handles
     */
    makeProgressReporter(progressId, totalTraces) {
        let completed = 0;
        let lastPct = -1;
        const emit = () => {
            if (!progressId) {
                return;
            }
            this.socket.emit('progressUpdate', {
                id: progressId,
                current: completed,
                total: totalTraces,
            });
        };
        const emitProgress = throttle(emit, 500);
        const onTraceProgress = () => {
            completed++;
            if (!progressId || totalTraces === 0) {
                return;
            }
            const pct = Math.floor((completed / totalTraces) * 100);
            if (pct !== lastPct) {
                lastPct = pct;
                emitProgress();
            }
        };
        // Cancel the throttle and emit directly: flush() only fires when a
        // trailing call is pending, which it isn't if the last trace didn't
        // change the whole percent — so the bar would stop short of its end.
        return {
            onTraceProgress,
            flush: () => {
                emitProgress.cancel();
                emit();
            },
        };
    }

    /**
     * Replay one list of sessions, labelling each result with its source
     * session. Parallel by default; sequential when `sequential` is true, which
     * regression uses so stories that create rows get predictable ids.
     * @param {Array<Object>} activeSessions - Sessions to run
     * @param {Map} userMap - Maps a session's userId to its user row
     * @param {string} serverUrl - Replay target URL
     * @param {string} timingMode - "realtime" or "fast"
     * @param {number} ackTimeout - Max ms to wait for each trace's ack
     * @param {Function} onTraceProgress - Called once per completed trace
     * @param {boolean} [sequential=false] - Run sessions one at a time instead of in parallel
     * @returns {Promise<Array<Object>>} One result per session
     */
    async runSessions(activeSessions, userMap, serverUrl, timingMode, ackTimeout, onTraceProgress, sequential = false) {
        // Shared across every session in the run: a story that looks a row up
        // by hash usually isn't the story that created it, so the new hash has
        // to survive past the session that observed it.
        const observedHashes = new Map();

        const replayOne = async (session) => {
            const user = userMap.get(session.userId);
            const result = await replayUserTraces(this.server, user, session.traces, serverUrl, timingMode, ackTimeout, onTraceProgress, session.recordedHashes, observedHashes);
            return {
                ...result,
                sessionKey: session.sessionKey,
                recordingId: session.recordingId,
                recordingName: session.recordingName,
            };
        };

        if (sequential) {
            const results = [];
            for (const session of activeSessions) {
                results.push(await replayOne(session));
            }
            return results;
        }

        return await Promise.all(activeSessions.map(replayOne));
    }

    /**
     * Run one level of `concurrency` parallel sessions once and return its
     * results. Used by the client-driven ceiling finder (open-ended escalation).
     * @param {{sessions: Array, userMap: Map}} pool - Session pool
     * @param {string} serverUrl - Replay target URL
     * @param {string} timingMode - "realtime" or "fast"
     * @param {number} concurrency - How many parallel sessions to run
     * @param {number} ackTimeout - Max ms to wait for each trace's ack
     * @param {string} [progressId=null] - Id to emit progressUpdate against
     * @returns {Promise<{sessions: number, results: Array<Object>, duration: number}>} The level's result
     * @throws {Error} If concurrency is not an integer between 1 and MAX_CONCURRENCY
     */
    async runOneLevel(pool, serverUrl, timingMode, concurrency, ackTimeout, progressId = null) {
        // replayRun validates this too, but runOneLevel is callable on its own
        // and opens `concurrency` real sockets, so it guards itself.
        if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > MAX_CONCURRENCY) {
            throw new TranslatableError('errors.socketProfiler.concurrencyOutOfRange', { max: MAX_CONCURRENCY });
        }
        const activeSessions = buildActiveSessions(pool, concurrency);
        // Sum the sessions actually picked: with wraparound over unequal session
        // sizes, concurrency * average would not match what gets replayed.
        const totalTraces = activeSessions.reduce((sum, s) => sum + s.traces.length, 0);
        const progress = this.makeProgressReporter(progressId, totalTraces);

        const start = Date.now();
        const results = await this.runSessions(
            activeSessions, pool.userMap, serverUrl, timingMode, ackTimeout, progress.onTraceProgress
        );
        progress.flush();
        return { sessions: concurrency, results, duration: Date.now() - start };
    }

    /**
     * Keep `concurrency` sessions running for `holdMs`: each of the
     * `concurrency` slots starts its next session as soon as its last one
     * finishes, so the load stays constant. Running one batch after another
     * instead leaves slots idle while each batch waits for its slowest
     * session, which in realtime timing can be most of the batch.
     *
     * No new session starts after holdMs; sessions already running finish.
     * No new session starts either once the caller's socket disconnects, so
     * a CLI that dropped does not leave the server replaying for hours.
     * With rampUpMs, slot i starts its first session i * rampUpMs / concurrency
     * ms after the start, so the sessions do not all log in at the same moment.
     * Finished sessions are sent to the caller every few seconds as
     * replayResults events instead of in the ack, so a long run never has to
     * fit into one message, and a run that loses its connection keeps what
     * it already sent.
     * @param {{sessions: Array, userMap: Map}} pool - Session pool
     * @param {string} serverUrl - Replay target URL
     * @param {string} timingMode - "realtime" or "fast"
     * @param {number} concurrency - How many sessions to keep running
     * @param {number} ackTimeout - Max ms to wait for each trace's ack
     * @param {number} holdMs - How long to keep starting new sessions, in ms
     * @param {number} [rampUpMs=0] - Spread the slots' first sessions evenly over this many ms; 0 starts them all at once
     * @param {string} [progressId=null] - Id the progressUpdate and replayResults events carry
     * @returns {Promise<{sessions: number, sessionsRun: number, holdMs: number, rampUpMs: number, startedAt: number, duration: number, stoppedEarly: boolean}>} Counts only; the results came as replayResults events (startedAt is the server's clock, which the trace timestamps also use; stoppedEarly is true when the caller disconnected)
     * @throws {Error} If concurrency is not an integer between 1 and MAX_CONCURRENCY
     */
    async runHeldLevel(pool, serverUrl, timingMode, concurrency, ackTimeout, holdMs, rampUpMs = 0, progressId = null) {
        if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > MAX_CONCURRENCY) {
            throw new TranslatableError('errors.socketProfiler.concurrencyOutOfRange', { max: MAX_CONCURRENCY });
        }
        const start = Date.now();
        const deadline = start + holdMs;
        // Shared across every session, as in runSessions.
        const observedHashes = new Map();
        let pending = [];
        let sessionsRun = 0;
        // Set when the caller's socket drops: slots then start no new session.
        let stopped = !this.socket.connected;
        const onDisconnect = () => {
            stopped = true;
        };
        this.socket.once('disconnect', onDisconnect);

        const sendResults = () => {
            if (pending.length === 0) {
                return;
            }
            this.socket.emit('replayResults', { id: progressId, startedAt: start, results: pending });
            pending = [];
        };
        const report = setInterval(() => {
            sendResults();
            if (progressId) {
                this.socket.emit('progressUpdate', {
                    id: progressId,
                    current: Math.min(Date.now() - start, holdMs),
                    total: holdMs,
                    startedAt: start,
                    sessionsRun,
                });
            }
        }, 5000);

        // Slot i replays pool sessions i, i + concurrency, i + 2*concurrency, …
        // (with wraparound), so the slots together cycle through the pool.
        const runSlot = async (slot) => {
            let k = slot;
            const delay = Math.round(slot * rampUpMs / concurrency);
            if (delay > 0) {
                await new Promise((resolve) => setTimeout(resolve, delay));
            }
            while (!stopped && Date.now() < deadline) {
                const session = pool.sessions[k % pool.sessions.length];
                k += concurrency;
                const user = pool.userMap.get(session.userId);
                const result = await replayUserTraces(this.server, user, session.traces, serverUrl, timingMode, ackTimeout, null, session.recordedHashes, observedHashes);
                pending.push({
                    ...result,
                    latencies: result.latencies.map(compactDbChanges),
                    errors: result.errors.map(compactDbChanges),
                    slot,
                    sessionKey: session.sessionKey,
                    recordingId: session.recordingId,
                    recordingName: session.recordingName,
                });
                sessionsRun++;
            }
        };

        try {
            await Promise.all(Array.from({ length: concurrency }, (_, slot) => runSlot(slot)));
        } finally {
            clearInterval(report);
            this.socket.off('disconnect', onDisconnect);
            sendResults();
        }
        return { sessions: concurrency, sessionsRun, holdMs, rampUpMs, startedAt: start, duration: Date.now() - start, stoppedEarly: stopped };
    }

    /**
     * Execute the scaling loop on the pooled session list. Iteration K runs
     * K * N parallel sockets, cycling through the pool with wraparound (linear
     * add: each iteration adds one full copy of the pool to the previous count).
     * Stops at the first failing level unless continueOnFailure is true.
     *
     * @param {{sessions: Array, userMap: Map}} pool - Combined session pool
     * @param {string} serverUrl - Replay target URL
     * @param {string} timingMode - "realtime" or "fast"
     * @param {boolean} continueOnFailure - If true, scaling continues past failed iterations
     * @param {number} maxIterations - Number of iterations to run
     * @param {number} ackTimeout - Max ms to wait for each trace's ack
     * @param {string} [progressId=null] - Id to emit progressUpdate against
     * @param {number} [latencyThreshold=Infinity] - Stop if a level's p95 exceeds this (ms)
     * @param {boolean} [sequential=false] - Replay sessions one at a time within each level
     * @param {boolean} [notifyOnStop=true] - Send a toast when the run stops early; CLI callers pass false
     * @returns {Promise<Array<Object>>} One entry per iteration run
     */
    async runScalingTest(pool, serverUrl, timingMode, continueOnFailure, maxIterations, ackTimeout, progressId = null, latencyThreshold = Infinity, sequential = false, notifyOnStop = true) {
        const allResults = [];
        const N = pool.sessions.length;

        // Total traces replayed across the whole run, for fine-grained progress.
        // One pool pass replays the sum of every session's traces; iteration K
        // runs K passes, so the grand total is that sum times (1+2+...+max).
        const tracesPerPass = pool.sessions.reduce((sum, s) => sum + s.traces.length, 0);
        const totalTraces = tracesPerPass * (maxIterations * (maxIterations + 1) / 2);

        const progress = this.makeProgressReporter(progressId, totalTraces);

        for (let level = 1; level <= maxIterations; level++) {
            // Iteration K runs K full copies of the pool. Total sockets = K * N.
            // Sessions are picked with wraparound, so iteration K's list is
            // pool[0], pool[1], ..., pool[N-1], pool[0], pool[1], ... (K times).
            const totalSockets = level * N;
            const activeSessions = buildActiveSessions(pool, totalSockets);

            const levelStart = Date.now();
            const levelResults = await this.runSessions(
                activeSessions, pool.userMap, serverUrl, timingMode, ackTimeout, progress.onTraceProgress, sequential
            );
            const levelDuration = Date.now() - levelStart;

            const levelFailed = levelResults.some(r => r.failed > 0);

            // p95 latency across all this level's traces — the "too much delay"
            // stop signal. Catches degradation (pool pressure) before hard
            // failures. Off by default (Infinity); the perf tool opts in.
            const levelLatencies = [];
            for (const r of levelResults) {
                for (const l of (r.latencies || [])) levelLatencies.push(l.latency);
            }
            levelLatencies.sort((a, b) => a - b);
            const p95 = levelLatencies.length
                ? levelLatencies[Math.min(levelLatencies.length - 1, Math.floor(0.95 * levelLatencies.length))]
                : 0;
            const latencyExceeded = p95 > latencyThreshold;

            allResults.push({
                level,
                sessions: totalSockets,
                results: levelResults,
                passed: !levelFailed,
                duration: levelDuration,
                p95,
            });

            if ((levelFailed || latencyExceeded) && !continueOnFailure) {
                const reason = levelFailed
                    ? 'trace failure'
                    : `p95 latency ${p95}ms exceeded threshold ${latencyThreshold}ms`;
                // CLI callers pass notifyOnStop: false — they have no browser
                // to show a toast and read the same outcome from the returned
                // results instead.
                if (notifyOnStop) {
                    this.sendToast(
                        'errors.socketProfiler.replayStopped',
                        'errors.socketProfiler.replayTitle',
                        'danger'
                    );
                }
                break;
            }
        }

        // Force out the final throttled update so the bar lands on its true
        // end value instead of being left one throttle-window short. Runs on
        // both normal completion and early-failure break above.
        progress.flush();

        return allResults;
    }

    init() {
        this.createSocket('replayRun', this.replayRun, {}, false);
    }
}

module.exports = ReplayerSocket;