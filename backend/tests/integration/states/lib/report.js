"use strict";
/** The readable report of one table: diagram, arrows, and everything that was not checked. */
const diagram = require("./diagram.js");

function markdown(result, d) {
    const leftOut = new Map();
    for (const o of result.observations) if (o.leftOut.length || o.noInputs) leftOut.set(o.event, o.noInputs ? "(no inputs found)" : o.leftOut.join(", "));
    const lines = [
        `# States of ${result.table}`,
        "",
        "What CARE does today, found by running it. Not what it should do.",
        "",
        `State columns: ${d.columns.join(", ") || "(none)"}.`,
        "",
        "```mermaid", diagram.mermaid(d), "```",
        "",
        "| id | from | to | event | what happened | who |",
        "|---|---|---|---|---|---|",
        ...d.arrows.map((a) => `| ${a.id} | ${a.from} | ${a.to} | ${a.event} | ${a.kind} | ${a.who.join(", ")} |`),
        "",
        `Crashes where the explorer left inputs out (${d.explorerCrashes.length} runs; not in the diagram, may be the explorer's fault):`,
        ...[...new Set(d.explorerCrashes.map((c) => `- ${c.event}: ${c.reply}, left out ${c.leftOut.join(", ")}`))],
        "",
        `Inputs left out (${leftOut.size} events):`,
        ...[...leftOut].map(([e, x]) => `- ${e}: ${x}`),
        "",
        `Not run (${result.notRun.length}):`,
        ...result.notRun.map((s) => `- ${s.event}: ${s.reason}`),
        "",
        `Memory: read events asked before and after every run: ${result.memory?.probes.join(", ") || "(none)"}.`
            + (result.memory?.dropped.length ? ` Dropped because their answer changes by itself: ${result.memory.dropped.join(", ")}.` : ""),
        `Server memory: every field of the server object is looked at before and after every run.`
            + (result.memory?.serverFieldsDropped?.length ? ` Dropped because they change by themselves: ${result.memory.serverFieldsDropped.join(", ")}.` : ""),
        `Memory in module variables (not watched): ${result.memory?.notWatched?.join(", ") || "(none)"}.`,
        `Pairs: events that keep state in memory were sent first, then every other event of the same socket file (${result.runs?.pairs ?? 0} runs, "[after ...]").`,
        "",
        "Columns that are not states:",
        ...result.dropped.map((s) => `- ${s.column}: ${s.reason}`),
        "",
        `Places the code reading could not follow (${result.gaps.length}):`,
        ...result.gaps.map((g) => `- ${g}`),
        "",
    ];
    return lines.join("\n");
}

module.exports = {markdown};
