'use strict';

const fs = require('fs');
const path = require('path');
const { traceStats } = require('./trace-stats');

/**
 * Persist a perf run's complete results to a local JSON file, so results
 * survive backend crashes and long runs don't need re-running to re-inspect.
 * Captures MORE than the terminal shows: full raw sampler data (every memory/
 * pg reading), complete per-trace stats, config, and verdict.
 *
 * @param {string} mode - which mode ran (soak, ceiling, ramp, regression)
 * @param {Object} cfg - The run's config; recorded in the saved JSON so a result file is self-describing
 * @param {Object} payload - mode-specific data: { results, metrics, sampler, verdict (regression), summary (load modes), skipped }
 * @returns {string|null} the file path written, or null on failure
 */
function saveResults(mode, cfg, payload = {}) {
    try {
        // Save alongside the backend's logs (LOGGING_PATH) so results land in the
        // directory docker-compose already mounts, rather than an unmounted path.
        const dir = path.join(process.env.LOGGING_PATH || './logs', 'perf');
        fs.mkdirSync(dir, { recursive: true });

        const ts = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
        const file = path.join(dir, `${ts}-${mode}.json`);

        const doc = {
            mode,
            when: new Date().toISOString(),
            config: {
                recordings: cfg.recordings, dir: cfg.dir, files: cfg.files,
                timingMode: cfg.timingMode,
                concurrency: cfg.concurrency, duration: cfg.duration,
                step: cfg.step, maxIterations: cfg.maxIterations,
                latencyThreshold: cfg.latencyThreshold, maxFailures: cfg.maxFailures,
                failThreshold: cfg.failThreshold, ackTimeout: cfg.ackTimeout,
            },
            // Regression's pass/fail; the load modes report a summary instead.
            verdict: payload.verdict || null,
            summary: payload.summary || null,
            // Every missed vitals sample, so gaps in the monitor are on record.
            monitor: payload.sampler ? {
                intervalMs: payload.sampler.intervalMs,
                coverage: payload.sampler.coverage(),
                gaps: payload.sampler.getGaps(),
            } : null,
            // Per-trace-type stats (errorMsgs Map converted to plain object).
            traceStats: payload.results ? traceStats(payload.results).map(s => ({
                ...s, errorMsgs: Object.fromEntries(s.errorMsgs || []),
            })) : null,
            // Mode-specific per-level/per-sample metrics (the table rows).
            metrics: payload.metrics || null,
            // Full raw server vitals — every 1s reading (memory + complete pg data).
            vitals: payload.sampler ? payload.sampler.getSamples() : null,
            // Raw session results (per-trace latencies, errors, dbChanges, ts).
            rawResults: payload.results || null,
        };

        writeJsonInPieces(file, doc);
        return file;
    } catch (err) {
        console.error('  (could not save results file: ' + err.message + ')');
        return null;
    }
}

/**
 * Write a value as JSON without building one string for all of it.
 * JSON.stringify(doc) on a big run (raw results + every 1 s vitals sample)
 * exceeds V8's maximum string length ("Invalid string length"). Each part is
 * stringified on its own; only a part that is itself too big is split further.
 * The output is compact JSON (no indentation) and parses the same as before.
 * @param {string} file - path to write
 * @param {*} value - the value to serialize
 */
function writeJsonInPieces(file, value) {
    const fd = fs.openSync(file, 'w');
    let buffer = [];
    let buffered = 0;
    const write = (str) => {
        buffer.push(str);
        buffered += str.length;
        if (buffered > 1 << 20) flush();
    };
    const flush = () => {
        if (buffer.length) fs.writeSync(fd, buffer.join(''), null, 'utf8');
        buffer = [];
        buffered = 0;
    };
    const writeValue = (v, inArray) => {
        if (v && typeof v.toJSON === 'function') v = v.toJSON();
        let str;
        try {
            str = JSON.stringify(v);
        } catch (err) {
            if (!(err instanceof RangeError) || v === null || typeof v !== 'object') throw err;
        }
        if (str !== undefined) return write(str);
        if (v === undefined || typeof v === 'function' || typeof v === 'symbol') {
            // Same as JSON.stringify: null inside arrays (object keys are skipped by the caller).
            return write(inArray ? 'null' : '');
        }
        // Too big for one string: write it part by part.
        if (Array.isArray(v)) {
            write('[');
            v.forEach((el, i) => { if (i) write(','); writeValue(el, true); });
            write(']');
        } else {
            write('{');
            let first = true;
            for (const key of Object.keys(v)) {
                const el = v[key];
                if (el === undefined || typeof el === 'function' || typeof el === 'symbol') continue;
                if (!first) write(',');
                first = false;
                write(JSON.stringify(key) + ':');
                writeValue(el, false);
            }
            write('}');
        }
    };
    try {
        writeValue(value, false);
        flush();
    } finally {
        fs.closeSync(fd);
    }
}

/**
 * Tee console.log to an in-memory buffer while still printing to the terminal,
 * so the run's output can be saved as a readable report.
 * @returns {{start: Function, stop: Function}} start() begins capturing; stop() restores console.log and returns the captured text
 */
function makeOutputCapture() {
    const buffer = [];
    const original = console.log;
    return {
        start() {
            console.log = (...args) => {
                buffer.push(args.join(' '));
                original(...args);
            };
        },
        stop() {
            console.log = original;
            return buffer.join('\n');
        },
    };
}

/**
 * Save a readable text report next to the JSON (same base name, .txt).
 * @param {string} jsonPath - the JSON file path returned by saveResults
 * @param {string} text - the captured terminal output
 * @returns {string|null} the .txt path, or null
 */
function saveReadableReport(jsonPath, text) {
    try {
        if (!jsonPath) return null;
        const txtPath = jsonPath.replace(/\.json$/, '.txt');
        fs.writeFileSync(txtPath, text, 'utf8');
        return txtPath;
    } catch (err) {
        console.error('  (could not save readable report: ' + err.message + ')');
        return null;
    }
}

module.exports = { saveResults, makeOutputCapture, saveReadableReport, writeJsonInPieces };