"use strict";
/** The readable report of one table: diagram, arrows, and everything that was not checked. */
const diagram = require("./diagram.js");

function markdown(result, d) {
    const lines = [
        `# States of ${result.table}`,
        "",
        "What CARE does today, found by running it. Not what it should do.",
        "",
        `State columns: ${d.columns.join(", ") || "(none)"}.`,
        "",
        "```mermaid", diagram.mermaid(d), "```",
        "",
        "| id | from | to | event | what | who |",
        "|---|---|---|---|---|---|",
        ...d.arrows.map((a) => `| ${a.hash.slice(0, 6)} | ${a.from} | ${a.to} | ${a.event} | ${a.kind} | ${a.who.join(", ")} |`),
        "",
        `Crashes or no reply with every input filled: ${d.crashes.filter((c) => !c.inputsLeftOut).length}`,
        ...[...new Set(d.crashes.filter((c) => !c.inputsLeftOut).map((c) => `- ${c.event}: ${c.reply}`))],
        "",
        `Crashes or no reply where the explorer left inputs out or found none (may be the explorer's fault): ${d.crashes.filter((c) => c.inputsLeftOut).length}`,
        ...[...new Set(d.crashes.filter((c) => c.inputsLeftOut).map((c) => `- ${c.event}: ${c.reply}`))],
        "",
        `Refused, but something changed anyway: ${d.refusedButChanged.length}`,
        ...d.refusedButChanged.map((c) => `- ${c.event} as ${c.who} from "${c.from}": ${c.changed.join(", ")}${c.newRows ? `, ${c.newRows} new row(s)` : ""}`),
        "",
        `Not run (${result.notRun.length}):`,
        ...result.notRun.map((s) => `- ${s.event}: ${s.reason}`),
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
