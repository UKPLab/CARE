'use strict';

const { randomUUID } = require('crypto');
const { resolvePayload } = require('./utils/recordings');
const { MetricSampler } = require('./utils/metrics');
const { printTraceStats, printMemoryCorrelation } = require('./utils/trace-stats');
const { saveResults, makeOutputCapture, saveReadableReport } = require('./utils/report');
const {
    windowMetrics, printLevelHeader, printLevelRow, printRequestTotals, printVitals, printReadingNotes,
} = require('./utils/summary');

/**
 * Soak mode: keep a fixed number of sessions running for a duration and report
 * how requests and server vitals changed over time at constant load. Reports
 * only; it does not judge the result.
 *
 * The server starts a new session in a slot as soon as the slot's last one
 * finishes (replayRun with singleLevel + holdMs), so the load stays at
 * --concurrency the whole time. Finished sessions stream back as
 * replayResults events. The "over time" table splits the run into windows of
 * --sample-interval (default: the run length / 12, between 10 s and 5 min) and
 * counts each request in the window it was sent in.
 * @param {Object} cfg - Run configuration; reads concurrency (sessions kept running), duration (how long to keep starting sessions, in ms), sampleInterval (window length of the over-time table, 0 for the default), timingMode, ackTimeout, and the recordings/files that resolvePayload consumes
 * @param {Object} ctx - Run context: { socket, emitWithAck, userId } from the CLI's connected session
 * @returns {Promise<number>} Exit code: 0 when the run completed, 1 when the tool could not run it or the server connection dropped
 */
async function runSoak(cfg, ctx) {
    const capture = makeOutputCapture();
    capture.start();
    const { recordingIds, sessions } = await resolvePayload(cfg, ctx);
    const durationMs = cfg.duration;
    const concurrency = cfg.concurrency;
    // Default: one new session per second, at most a quarter of the run.
    const rampUpMs = cfg.rampUp === undefined
        ? Math.min(concurrency * 1000, Math.floor(durationMs / 4))
        : cfg.rampUp;
    const windowMs = cfg.sampleInterval > 0
        ? cfg.sampleInterval
        : Math.min(300000, Math.max(10000, Math.round(durationMs / 12)));

    console.log('  soak input: ' + (sessions.length ? `${sessions.length} file session(s)` : recordingIds.join(', ')));
    console.log(`Keeping ${concurrency} sessions running for ${Math.round(durationMs / 1000)}s; a new session starts as soon as one finishes (ack timeout ${cfg.ackTimeout}ms) ...`);
    console.log(`  ramp-up: the first ${concurrency} sessions start spread over ${Math.round(rampUpMs / 1000)}s`);

    const progressId = randomUUID();
    const allResults = [];
    // The server's clock: the trace timestamps come from it too, so the
    // windows line up even when this CLI runs on another machine.
    let startedAt = null;
    let failedSoFar = 0;
    const onResults = (data) => {
        if (data.id !== progressId) {
            return;
        }
        startedAt = data.startedAt;
        for (const r of data.results || []) {
            allResults.push(r);
            failedSoFar += r.failed || 0;
        }
    };
    const onProgress = (data) => {
        if (data.id !== progressId) {
            return;
        }
        startedAt = data.startedAt;
        process.stdout.write(`\r  ${Math.round(data.current / 1000)}s / ${Math.round(data.total / 1000)}s: ` +
            `${allResults.length} sessions finished, ${failedSoFar} failed requests so far   `);
    };
    ctx.socket.on('replayResults', onResults);
    ctx.socket.on('progressUpdate', onProgress);

    // Set when the server connection drops mid-run; the report still prints.
    let lostConnection = null;
    const sampler = new MetricSampler(ctx.emitWithAck, 1000);
    await sampler.start();
    const cliStart = Date.now();

    let ack;
    try {
        ack = await ctx.emitWithAck('replayRun', {
            recordingIds,
            sessions,
            timingMode: cfg.timingMode,
            ackTimeout: cfg.ackTimeout,
            singleLevel: concurrency,
            holdMs: durationMs,
            rampUpMs,
            progressId,
            notifyOnStop: false,   // no browser here; the outcome comes back in the ack
        }, 0);
    } catch (err) {
        lostConnection = err.message;
    } finally {
        ctx.socket.off('replayResults', onResults);
        ctx.socket.off('progressUpdate', onProgress);
        await sampler.stop();
    }
    process.stdout.write('\r' + ' '.repeat(80) + '\r');

    if (lostConnection) {
        console.error(`\nSOAK STOPPED — ${lostConnection}`);
    } else if (!ack || !ack.success) {
        console.error('SOAK ERROR — replayRun failed: ' + (ack && ack.message));
        capture.stop();
        return 1;
    }

    if (ack && ack.data && ack.data.startedAt) {
        startedAt = ack.data.startedAt;
    }
    if (startedAt === null) {
        // Nothing came back from the server (it dropped before the first
        // report); fall back to this machine's clock.
        startedAt = cliStart;
    }
    // Windows cover the hold only. After it, no new session starts and the
    // running ones finish ("drain"), so the load there is no longer constant.
    const holdEnd = startedAt + durationMs;
    // A loop, not Math.max(...all): a long run has more timestamps than a
    // spread call can take as arguments.
    let lastTs = startedAt;
    for (const r of allResults) {
        for (const list of [r.latencies, r.errors, r.noAckTraces]) {
            for (const t of (list || [])) {
                if (t.ts > lastTs) {
                    lastTs = t.ts;
                }
            }
        }
    }
    const samples = windowMetrics(allResults, startedAt, Math.min(holdEnd, lastTs + 1), windowMs);
    const drainSec = Math.max(0, Math.round((lastTs - holdEnd) / 1000));

    const summary = printSoakReport(samples, cfg, sampler, allResults, lostConnection, { windowMs, drainSec, rampUpMs });
    const saved = saveResults('soak', cfg, {
        results: allResults,
        metrics: samples,
        sampler,
        summary,
    });
    const text = capture.stop();
    if (saved) {
        const txt = saveReadableReport(saved, text);
        console.log(`\n  results saved: ${saved}`);
        if (txt) {
            console.log(`  readable report: ${txt}`);
        }
    }
    return lostConnection ? 1 : 0;
}

/**
 * Print the soak report: load, request totals, the per-window table, how the
 * first third of the windows compares with the last third, server vitals,
 * per-action stats and the memory correlation.
 * @param {Array<Object>} samples - Per-window metrics in run order (windowMetrics rows)
 * @param {Object} cfg - Run configuration; reads concurrency and duration
 * @param {Object} sampler - Stopped MetricSampler
 * @param {Array<Object>} allResults - Every session result of the run
 * @param {string|null} lostConnection - Why the run ended early, or null when it ran its full duration
 * @param {{windowMs: number, drainSec: number, rampUpMs: number}} timing - Window length, how long the running sessions took to finish after the hold, and the ramp-up at the start
 * @returns {Object} The early/late comparison and how the run ended, also saved in the JSON
 */
function printSoakReport(samples, cfg, sampler, allResults, lostConnection, timing) {
    console.log('');
    console.log('=== Soak report ===');
    if (lostConnection) {
        console.log(`  Ended early: ${lostConnection}. Numbers below cover the sessions the server reported before that.`);
    }
    console.log(`  Load: ${cfg.concurrency} sessions kept running for ${Math.round(cfg.duration / 1000)}s (${cfg.timingMode} timing), ${allResults.length} session replays in all`);
    console.log(`        the first sessions started spread over ${Math.round(timing.rampUpMs / 1000)}s, so the first windows can show fewer active sessions`);
    console.log(`        after that, the running sessions took ${timing.drainSec}s to finish; that tail is in the totals but not in the windows`);
    console.log('');
    printRequestTotals(allResults);

    console.log('');
    console.log(`  Over time (${Math.round(timing.windowMs / 1000)}s windows; a request counts in the window it was sent in; sessions = sessions active in the window)`);
    printLevelHeader([['window', 6], ['from-to', 10]]);
    for (const w of samples) {
        printLevelRow([[w.window, 6], [`${w.fromSec}-${w.toSec}s`, 10]], w);
    }

    let comparison = null;
    console.log('');
    if (samples.length < 3) {
        console.log(`  Start vs end: only ${samples.length} window(s) — run longer to compare start and end.`);
    } else {
        const third = Math.floor(samples.length / 3);
        const early = samples.slice(0, third);
        const late = samples.slice(-third);
        const mean = (arr, key) => Math.round(arr.reduce((s, x) => s + x[key], 0) / arr.length);
        comparison = {};
        console.log(`  Start vs end (mean per window: first ${third} windows -> last ${third} windows)`);
        for (const [key, label] of [['p95', 'p95 latency ms'], ['failed', 'failed'], ['noAck', 'no reply'], ['perSec', 'answered/s']]) {
            comparison[key] = { early: mean(early, key), late: mean(late, key) };
            console.log(`    ${label.padEnd(15)} ${comparison[key].early} -> ${comparison[key].late}`);
        }
    }

    printVitals(sampler);
    printTraceStats(allResults, { title: 'Per-action stats (whole soak):' });
    printMemoryCorrelation(allResults, sampler.getSamples());
    printReadingNotes();
    return { comparison, endedEarly: lostConnection };
}

module.exports = { runSoak };
