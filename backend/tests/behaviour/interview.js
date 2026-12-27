"use strict";
/**
 * Interview: you say what CARE should do. After each batch you see what it really does.
 *
 *   make behaviour-ask MAP=study_session                     answer the open questions, you can stop at any time
 *   make behaviour-ask MAP=study_session ARGS=--second       a second person answers the risky questions
 *
 * For an agent that asks the developer in a chat (nothing here waits for input):
 *   ARGS=--missing                                           what the map forgot (can show results, only for the agent)
 *   ARGS=--check                                             is the test data of the map correct? (only for the agent)
 *   ARGS=--list                                              next open batch, without any result
 *   ARGS="--by Anna --batch 1 --set 1=no 2=yes 2b=no"        save a full batch in one call, then compare
 *   ARGS="--by Anna --set copy/who=anna=no"                  the same, with the name of a part
 *   ARGS="--by Anna --set copy/who=tom+study=closed=yes"     an answer for exactly this combination
 *   ARGS="--by Ben --second --list" and "--second --set ..." the second person
 *   ARGS="--by Anna --confirm copy/limit=zero=no"            is the change that CARE made correct?
 *   ARGS=--reasons and "--by Ben --approve all"              a second person checks why something is not tested
 *   ARGS=--summary                                           all actions together
 */
const readline = require("node:readline");
const {startWorld} = require("./lib/world.js");
const {runMap, checkQuestions, expected, questionsOf, runName, isBase} = require("./lib/engine.js");
const A = require("./lib/answers.js");
const {batchesOf, questionText, parseAnswer, label, VALUES} = require("./lib/batches.js");
const {checkMap, situationTable} = require("./lib/gaps.js");
const {startWatching, takeCalls, stopCoverage, findMissing} = require("./lib/missing.js");
const {diagram} = require("./lib/diagram.js");
const {loadMap, loadAnswers, writeAnswers, saveDiagram} = require("./lib/files.js");

process.stdout.on("error", () => process.exit(0)); // the reader closed the pipe, for example "| head"
const say = (text = "") => process.stdout.write(text + "\n");

// ── What a run looks like ──

function example(map, r) {
    const situation = Object.entries(r.situation).map(([k, v]) => `${k}: ${v}`).join(", ");
    const lines = [`      Action:   ${map.actions[r.action].title}  [${situation}]`];
    const answer = {
        refused: `refused, "${r.reply?.message}"`, crashed: "an unexpected error, not a rule of CARE",
        ignored: map.actions[r.action].reads ? "OK, but without the data" : "OK, but nothing changed", silent: "no answer within 5 seconds",
    }[r.outcome];
    if (answer) lines.push(`      CARE:     ${answer}`);
    else if (map.actions[r.action].reads) lines.push("      CARE:     the person received the data");
    r.lines.forEach((l) => lines.push(`      Database: ${l}`));
    if (r.allowed && r.reply?.ok === false) lines.push("      Note:     CARE said \"refused\", but it changed the database.");
    return lines.join("\n");
}

/** Shows the answers of some questions next to the real runs. "Not sure" stays hidden. */
function reveal(map, saved, results, touched) {
    const by = A.firstAnswers(map, saved);
    const items = touched.flatMap((t) => (typeof t === "string"
        ? results.filter((r) => runName({...r, action: r.rule}) === t || r.deviations.join("+") === t).map((run) => ({cover: t, answer: by[t], run}))
        : A.compare(map, saved, results, t)));
    for (const {cover, answer, run} of items) {
        const name = label(map, cover) + (run.action !== run.rule ? ` [${map.actions[run.action].title}]` : "");
        if (answer === "unsure") {
            const contradicts = touched.some((t) => saved.questions[t.id]?.parts[cover] === "yes");
            say(`\n   ?  ${name}: ${contradicts ? `you said yes, but also that nobody may do this action. Which one is right? For "only in this case": --set ${cover.replace("/", "/always+")}=yes`
                : "not sure"}. The result stays hidden.`);
            continue;
        }
        const agrees = run.allowed === (answer === "yes");
        say(`\n   ${agrees ? "✓" : "✗"}  ${name}: you said ${answer}, CARE ${agrees ? "agrees" : "does the opposite"}`);
        if (!agrees || run.outcome === "crashed" || (run.outcome === "ignored" && !map.actions[run.action].reads)) say(example(map, run));
    }
    touched.filter((t) => typeof t !== "string").forEach((q) =>
        A.markShown(saved, q, items.filter((i) => i.answer !== "unsure" && A.compare(map, saved, results, q).some((c) => c.cover === i.cover)).map((i) => i.cover)));
    A.rememberRuns(map, saved, results);
    return new Set(items.map((i) => i.run.rule));
}

function summary(map, results, saved) {
    const by = A.firstAnswers(map, saved);
    say("\n══ All actions together ══");
    results.filter((r) => r.deviations.length === 0 && !r.allowed).forEach((r) => say(`\n   ✗  The normal case does not work:\n${example(map, r)}`));
    const judged = results.map((r) => ({r, wanted: expected(map, r, by)}));
    const decided = judged.filter((x) => x.wanted !== null);
    const wrong = decided.filter((x) => x.r.allowed !== x.wanted);
    const alone = new Set(wrong.filter((x) => x.r.single).flatMap((x) => x.r.deviations.filter((d) => !isBase(d) || x.r.deviations.length === 1)));
    const conflicts = wrong.filter((x) => !x.r.single && !x.r.deviations.some((d) => alone.has(d)));
    say(`\n   Situations run: ${results.length}. Decided by your answers: ${decided.length}. Not decided, so not shown: ${results.length - decided.length}.`);
    say(`   Conflicts that only appear in a combination: ${conflicts.length}`);
    conflicts.slice(0, 5).forEach(({r, wanted}) => say(`\n${example(map, r)}\n      You expected: ${wanted ? "allowed" : "blocked"}`));
    if (conflicts.length > 5) say(`\n   … and ${conflicts.length - 5} more`);
    const changed = Object.entries(saved.questions).flatMap(([id, q]) => (q.changedAfterResult?.length ? [id] : []));
    if (changed.length) say(`\n   Answers that changed after the result was shown: ${changed.join(", ")}`);
    say(`\n   State diagram: ${saveDiagram(map.name, diagram(map, results, saved, situationTable(map)))}`);
}

// ── What is still open ──

const answeredBy = (saved, q) => saved.questions[q.id];
const isOpen = (saved, q, second) => {
    const entry = answeredBy(saved, q);
    const complete = entry && !A.isReworded(q, entry) && q.parts.every((p) => (entry.parts[p.cover] ?? "unsure") !== "unsure");
    if (!second) return !complete;
    return q.risky && entry && !A.isReworded(q, entry) && q.parts.some((p) => !(p.cover in (entry.second?.parts ?? {})));
};
/** Parts without an answer. Parts that have one are not asked again, because the person already saw the result. */
const openParts = (saved, q, second) => {
    const entry = answeredBy(saved, q);
    if (second || !entry || A.isReworded(q, entry)) return q;
    return {...q, parts: q.parts.filter((p) => (entry.parts[p.cover] ?? "unsure") === "unsure")};
};
const openBatches = (map, saved, second) => batchesOf(map)
    .map((b) => ({...b, questions: b.questions.filter((q) => isOpen(saved, q, second)).map((q) => openParts(saved, q, second))}))
    .filter((b) => b.questions.length);

/** The next batch with open questions. Needs no database and shows no result. */
function listNext(map, saved, second) {
    const notSure = (q) => Object.values(answeredBy(saved, q)?.parts ?? {}).includes("unsure") && !A.isReworded(q, answeredBy(saved, q));
    const batches = openBatches(map, saved, second);
    const batch = batches.find((b) => b.questions.some((q) => second || !notSure(q))) ?? batches[0];
    if (!batch) return second ? say("The second person has no open questions.") : listCombinations(map, saved);
    say(`Batch ${batch.number}: ${batch.title}${batch.risky ? " (risky, a second person answers these too)" : ""}\n`);
    batch.questions.forEach((q) => say(questionText(q)));
    say(`\nOnly for the agent. Save with: --by <name>${second ? " --second" : ""} --batch ${batch.number} --set ${batch.questions.map((q) => `${q.number}=...`).join(" ")}`);
    for (const q of batch.questions) {
        const old = answeredBy(saved, q);
        say(`${q.number}. ${q.id}${!second && A.isReworded(q, old) ? `   NEW WORDING. Earlier, for "${old.question}": ${JSON.stringify(old.parts)}` : !second && notSure(q) ? "   was \"not sure\"" : ""}`);
        q.parts.forEach((p) => say(`   ${q.parts.length > 1 ? `${q.number}${p.letter} = ` : ""}${p.cover}`));
    }
}

/** Combinations that the answers do not decide, for example: Tom may do it, Anna may not do it after closing. And Tom? */
function listCombinations(map, saved) {
    const list = A.undecidedCombinations(map, A.firstAnswers(map, saved));
    if (!list.length) return say("No open questions.");
    say(`All questions have an answer. ${list.length} combinations are not decided by them. Ask about these in plain words:\n`);
    list.slice(0, 5).forEach((n) => say(`   ${label(map, n)}\n      --set ${n}=...`));
}

// ── Agent mode ──

const after = (args, flag) => {
    const start = args.indexOf(flag) + 1;
    const end = args.findIndex((a, i) => i >= start && a.startsWith("--"));
    return start ? args.slice(start, end < 0 ? undefined : end) : [];
};

/** "copy/who=anna=no" -> ["copy/who=anna", "no"]. The value is after the last "=", because a part has its own "=". */
function pairs(args, flag) {
    return after(args, flag).map((p) => {
        const i = p.lastIndexOf("=");
        const value = p.slice(i + 1);
        if (i < 1 || !["yes", "no", "unsure"].includes(value)) throw new Error(`"${p}" must be <name>=yes, <name>=no or <name>=unsure. Nothing was saved.`);
        return [p.slice(0, i), value];
    });
}

/** "1" or "1b" (with --batch), the name of a question, or the name of a part -> [[part, value]] */
function namedParts(map, args) {
    const batches = batchesOf(map);
    const batch = batches[Number(after(args, "--batch")[0]) - 1];
    return pairs(args, "--set").flatMap(([name, value]) => {
        const [, number, letter] = name.match(/^(\d+)([a-f]?)$/) ?? [];
        if (number && !batch) throw new Error(`"${name}" is a number, so add --batch <number of the batch>. Nothing was saved.`);
        const q = number ? batch.questions[number - 1] : batches.flatMap((b) => b.questions).find((x) => x.id === name);
        if (!q) return [[name, value]];
        const parts = q.parts.filter((p) => !letter || p.letter === letter);
        if (!parts.length) throw new Error(`Question ${number} has no part ${letter}. Nothing was saved.`);
        return parts.map((p) => [p.cover, value]);
    });
}

function sayChanges(map, saved, results, rules) {
    const open = A.changesToJudge(map, saved, results, rules);
    if (!open.length) return;
    say("\nCARE made these changes. Ask the developer if each one is correct, then use --confirm:");
    open.forEach((r) => say(`\n   ${runName(r)}${A.judgement(saved, r) === "changed" ? "   (IT WAS DIFFERENT BEFORE)" : ""}\n${example(map, r)}`));
}

function agentMode(args, map, results, saved, by) {
    if (args.includes("--set")) {
        const second = args.includes("--second");
        const touched = A.saveAnswers(map, saved, namedParts(map, args), {by, second});
        if (second) {
            sayDifferences(map, saved, touched);
        } else {
            const rules = reveal(map, saved, results, touched);
            sayChanges(map, saved, results, rules);
        }
        writeAnswers(map.name, saved);
    }
    if (args.includes("--confirm")) {
        if (!by) throw new Error("Who confirms? Add --by <name>. Nothing was saved.");
        const open = A.changesToJudge(map, saved, results);
        const known = (name) => results.find((r) => runName(r) === name && r.single && r.allowed && !map.actions[r.action].reads
            && (open.includes(r) || ["right", "wrong"].includes(A.judgement(saved, r))));
        const list = pairs(args, "--confirm");
        list.forEach(([name]) => { if (!known(name)) throw new Error(`"${name}" has no change to confirm. Nothing was saved.`); });
        list.filter(([, v]) => v !== "unsure").forEach(([name, v]) => A.judge(map, saved, results, known(name), v === "yes" ? "right" : "wrong", by));
        writeAnswers(map.name, saved);
        say("Saved.");
        sayChanges(map, saved, results);
    }
    if (args.includes("--summary")) summary(map, results, saved);
}

function sayDifferences(map, saved, touched) {
    for (const t of touched) {
        const [first, second] = typeof t === "string"
            ? [{[t]: saved.combinations[t].answer}, {[t]: saved.combinations[t].second.answer}]
            : [saved.questions[t.id].parts, saved.questions[t.id].second.parts];
        for (const [part, value] of Object.entries(second)) {
            say(`   ${value === first[part] ? "same      " : "different "} ${label(map, part)}${value === first[part] ? "" : ". Discuss it. Until then it does not count."}`);
        }
    }
}

/** Why something is not tested. A reason describes the code, so it waits until all questions have an answer. */
function reasons(map, saved, args, by) {
    const list = A.openReasons(map, saved);
    const open = openBatches(map, saved, false).flatMap((b) => b.questions).filter((q) => !answeredBy(saved, q)).length;
    if (open) return say(`${open} questions have no answer yet. The reasons describe the code, so they come after the questions.`);
    if (args.includes("--approve")) {
        const names = after(args, "--approve");
        A.approveReasons(map, saved, names[0] === "all" ? list.map((r) => r.name) : names.map((n) => (/^\d+$/.test(n) ? list[n - 1]?.name : n)), by);
        writeAnswers(map.name, saved);
        return say(`Saved. ${A.openReasons(map, saved).length} reasons are open.`);
    }
    say(`Not tested here. A second person checks each reason (${list.length} open):\n`);
    list.forEach((r, i) => say(`${i + 1}. ${r.name}\n      ${r.reason}`));
}

// ── Interview in the terminal ──

function prompter() {
    const lines = readline.createInterface({input: process.stdin})[Symbol.asyncIterator]();
    return async (text) => {
        process.stdout.write(text);
        const {value, done} = await lines.next();
        return done ? "q" : value.trim();
    };
}

async function interview(map, results, saved, {second, by}) {
    const ask = prompter();
    const name = by ?? await ask("Your name: ");
    if (!name || name === "q") return;
    const batches = openBatches(map, saved, second);
    const count = (list) => list.reduce((n, b) => n + b.questions.length, 0);
    say(batches.length ? `\n${count(batches)} questions, ${count(batches.filter((b) => b.risky))} of them are about private data or other people. Those come first.`
        : "\nNo open questions.");
    say("Answer with y (yes), n (no) or ? (not sure). \"Not sure\" is a good answer. q saves and stops.");
    say("For a question with parts: \"n\" is no for all, \"n b=y\" is no for all except b.");
    for (const [i, batch] of batches.entries()) {
        say(`\n${"■ ".repeat(i)}${"□ ".repeat(batches.length - i)}  ${batch.title}`);
        const touched = [];
        let stopped = false;
        for (const q of batch.questions) {
            say(`\n${questionText(q)}`);
            let list = null;
            while (!list) {
                const text = await ask("   > ");
                if (text === "q") { stopped = true; break; }
                list = parseAnswer(q, text);
                if (!list) say("   Type y, n, ? or q. For parts, for example: n b=y");
            }
            if (stopped) break;
            touched.push(...A.saveAnswers(map, saved, list, {by: name, second}));
        }
        if (second) {
            sayDifferences(map, saved, touched);
        } else if (touched.length) {
            say("\n   ── What CARE really does ──");
            const rules = reveal(map, saved, results, touched);
            writeAnswers(map.name, saved);
            for (const run of A.changesToJudge(map, saved, results, rules)) {
                say(`\n${example(map, run)}`);
                const value = VALUES[(await ask("      Is this change correct? y / n / ?  > ")).toLowerCase()];
                if (value === "yes" || value === "no") A.judge(map, saved, results, run, value === "yes" ? "right" : "wrong", name);
            }
        }
        writeAnswers(map.name, saved);
        if (stopped) return say("\nSaved. Start the same command again to continue.");
        say("\n   Batch done and saved.");
    }
    if (!second) summary(map, results, saved);
}

/** "copy/study=closed" and "copy/study=ended" -> "copy/study=closed,ended", ready to use as the name of a reason. */
function grouped(list) {
    const groups = new Map();
    for (const key of list) {
        const [, factor, value] = key.match(/^(\w+\/\w+)=(\w+)$/) ?? [null, key, null];
        groups.set(factor, [...(groups.get(factor) ?? []), ...(value ? [value] : [])]);
    }
    return [...groups].map(([factor, values]) => (values.length ? `${factor}=${values.join(",")}` : factor));
}

/**
 * Is the test data of the map correct? For the agent, before the interview. It shows normal cases, and why CARE
 * refuses other cases, but not which ones: the agent must not know more than it needs.
 */
function checkSetup(map, results) {
    say("\nNormal cases:");
    for (const r of results.filter((x) => !x.deviations.length)) say(`   ${r.allowed ? "works         " : "DOES NOT WORK "} ${r.action}${r.allowed ? "" : `\n${example(map, r)}`}`);
    say("\nOther cases. A reason such as \"not found\" can mean that test data is missing:");
    for (const id of Object.keys(map.actions)) {
        const reasons = results.filter((r) => r.action === id && r.deviations.length && !r.allowed)
            .map((r) => (r.outcome === "refused" ? r.reply.key : `${r.outcome}${r.reply?.message ? ` (${r.reply.message})` : ""}`));
        if (reasons.length) say(`   ${id}: ${[...new Set(reasons)].sort().join(", ")}`);
    }
}

/** What the map forgot. Only for the person or agent who writes the map, because it can show results. */
function showMissing({open, outdated, elsewhere}) {
    say(open.length ? "\nEach line needs a situation in the map, or a reason in \"notTried\":" : "\nNothing is missing, or each part has a reason.");
    for (const {title, list} of open) say(`\n${title}:\n${grouped(list).map((k) => `   ${k}`).join("\n")}`);
    if (outdated.length) say(`\nRemove these reasons, they do not fit any more:\n${outdated.map((k) => `   ${k}`).join("\n")}`);
    say(`\nOther files, only to look for ideas. No reason needed:\n${elsewhere.map((k) => `   ${k}`).join("\n")}`);
}

async function main() {
    const args = process.argv.slice(2);
    const second = args.includes("--second");
    const by = after(args, "--by").join(" ") || undefined;
    const map = loadMap(args.find((a) => !a.startsWith("--")));
    checkQuestions(map);
    checkMap(map);
    const saved = loadAnswers(map.name);
    if (args.includes("--list")) return listNext(map, saved, second);
    if (args.includes("--reasons") || args.includes("--approve")) return reasons(map, saved, args, by);
    if (args.includes("--set") && !by) throw new Error("Who answers? Add --by <name>. Nothing was saved.");

    say(`Running every action of ${map.file} in every situation. This takes about a minute …`);
    const log = console.log;
    console.log = () => {}; // CARE prints every refused request; that would show the results before you answer
    if (args.includes("--missing")) startWatching();
    const world = await startWorld();
    takeCalls();
    const results = await runMap(map, world);
    console.log = log;
    if (args.includes("--missing")) {
        showMissing(findMissing(map, {models: world.models, unreached: stopCoverage(), calls: takeCalls(), results, sent: world.sent}));
    } else if (args.includes("--check")) {
        checkSetup(map, results);
    } else if (["--set", "--confirm", "--summary"].some((f) => args.includes(f))) {
        agentMode(args, map, results, saved, by);
    } else {
        await interview(map, results, saved, {second, by});
    }
    await world.stop();
    process.exit(0);
}

main().catch((err) => {
    console.error(err.message);
    process.exit(1);
});
