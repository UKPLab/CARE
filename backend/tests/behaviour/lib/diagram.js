"use strict";
/** Draws the state diagram of a map from the real runs: which action moved a row from which state to which. */
const {firstAnswers, judgement} = require("./answers.js");
const {expected, isBase} = require("./engine.js");

/** Which situations were tried with which action. An empty cell is a situation that the action does not have. */
function triedTable({header, rows}) {
    const line = (cells) => `| ${cells.join(" | ")} |`;
    return [line(header), line(header.map(() => "---")), ...rows.map(line)].join("\n");
}

/** "study=closed" -> "study is closed". The state where the arrow starts is not repeated. */
function condition(run, from) {
    const d = run.deviations.find((x) => !isBase(x));
    if (!d) return null;
    const [factor, value] = d.slice(d.indexOf("/") + 1).split("=");
    return value === from ? null : `${factor} is ${value}`;
}

/**
 * Only runs with at most one unusual thing, so that each arrow can say when it is right or wrong.
 * The summary lists conflicts that appear only in a combination. A situation without an answer is only
 * counted: an arrow for it would show the result before the person answers.
 */
function diagram(map, results, saved, table) {
    const by = firstAnswers(map, saved);
    const arrows = new Map();
    let hidden = 0;
    for (const run of results.filter((r) => r.single && !map.actions[r.action].reads)) {
        const wanted = expected(map, run, by);
        if (wanted === null) { hidden++; continue; }
        const moves = run.moves.length ? run.moves : wanted && !run.allowed ? [{from: run.state, to: run.state}] : [];
        const note = !run.allowed ? " (CARE blocks it)" : judgement(saved, run) === "wrong" ? " (CARE changes the wrong things)" : "";
        const mark = wanted === run.allowed && !note ? "✓" : "✗";
        for (const {from, to} of moves) {
            const key = JSON.stringify([from, to, run.action, mark, note]);
            arrows.set(key, [...(arrows.get(key) ?? []), condition(run, from)]);
        }
    }
    const lines = [...arrows].map(([key, conditions]) => {
        const [from, to, action, mark, note] = JSON.parse(key);
        const title = map.actions[action].title.replace(/[:;#]/g, " ");
        // Without a condition, the arrow is about the normal case, and the extra conditions behave the same.
        const when = conditions.includes(null) ? "" : `, when ${[...new Set(conditions)].join(" or ")}`;
        return `    ${from} --> ${to}: ${mark} ${title}${when}${note}`;
    });
    return [
        `# ${map.name}: what CARE does`, "",
        "✓ your answers allow this. ✗ CARE and your answers differ.",
        "Every arrow comes from a real run. Actions that are blocked as you want, and reads, have no arrow.",
        ...(hidden ? [`${hidden} situations have no arrow, because they have no answer yet.`] : []), "",
        "```mermaid", "stateDiagram-v2", ...lines.sort(), "```", "",
        "## What was tried", "",
        "✓ all values. – this action does not have this kind of situation.", "",
        triedTable(table), "",
    ].join("\n");
}

module.exports = {diagram};
