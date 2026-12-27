"use strict";
/**
 * Finds the parts of a socket file that no situation reached. Such a part is a sign that the map
 * forgot a situation. The numbers come from Node itself (the V8 coverage), not from reading the code.
 */
const fs = require("node:fs");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {Session} = require("node:inspector");
const {withoutComments, functionAt} = require("./writers.js");
const {loadedSource} = require("./conditions.js");

const BACKEND = path.join(__dirname, "../../..");
const session = new Session();
const post = (method, params) => {
    let result;
    session.post(method, params, (err, r) => { if (err) throw err; result = r; }); // answers at once
    return result;
};

/** Must run before CARE is loaded, otherwise the first calls are not counted. */
function startCoverage() {
    session.connect();
    post("Profiler.enable");
    post("Profiler.startPreciseCoverage", {callCount: true, detailed: true});
}

/** Blocks of code that never ran: [{key, lines}]. The key stays the same when lines above it change. */
function unreachedIn(source, original, functions) {
    const ran = new Array(source.length).fill(true);
    // Larger ranges first, so that an inner block overwrites the block around it.
    const ranges = functions.flatMap((f) => f.ranges).sort((a, b) => (b.endOffset - b.startOffset) - (a.endOffset - a.startOffset));
    for (const r of ranges) ran.fill(r.count > 0, r.startOffset, r.endOffset);

    // The loaded code can hold extra calls from conditions.js. They add no lines, so the names come from the file.
    const code = withoutComments(source);
    const names = withoutComments(original);
    const nameLines = names.split("\n");
    const nameStart = [0];
    nameLines.forEach((l) => nameStart.push(nameStart.at(-1) + l.length + 1));
    const blocks = [];
    let offset = 0;
    let open = null;
    for (const [i, line] of code.split("\n").entries()) {
        const start = offset + line.search(/\S|$/);
        const hasCode = /[A-Za-z0-9]/.test(line);
        if (hasCode && !ran[start]) {
            if (!open) {
                // A short line such as "return;" can appear many times, so the line above it comes first.
                const text = nameLines[i].trim();
                const above = text.length < 12 ? `${nameLines.slice(0, i).findLast((l) => l.trim()).trim()} ` : "";
                const fn = functionAt(names, nameStart[i] + nameLines[i].search(/\S|$/) + 1);
                blocks.push(open = {key: `${fn}: ${(above + text).slice(0, 80).trim()}`, lines: [i + 1, i + 1]});
            }
            open.lines[1] = i + 1;
        } else if (hasCode) {
            open = null;
        }
        offset += line.length + 1;
    }
    return blocks;
}

/** Call once, after all situations ran. Returns a function: file -> blocks that never ran. */
function stopCoverage() {
    const {result} = post("Profiler.takePreciseCoverage");
    session.disconnect();
    return (file) => {
        const full = path.join(BACKEND, file);
        const script = result.find((s) => s.url === pathToFileURL(full).href || s.url === full);
        if (!script) throw new Error(`${file} was not loaded, so nothing of it ran`);
        const original = fs.readFileSync(full, "utf8");
        return unreachedIn(loadedSource(file) ?? original, original, script.functions);
    };
}

module.exports = {startCoverage, stopCoverage};
