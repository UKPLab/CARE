"use strict";
/**
 * Interview: you say what CARE should do. After each batch you see what it really does.
 *
 *   npm run behaviour:ask -- study_session            all open questions
 *   npm run behaviour:ask -- study_session --unsure   only the questions that you answered with "not sure"
 *   npm run behaviour:ask -- study_session --second   a second person answers the risky questions
 *
 * Answers are saved after each batch, so you can stop at any time and continue later.
 *
 * For an agent that asks the developer in a chat (nothing here waits for input):
 *   ... study_session --list                                  next open batch, without any result
 *   ... study_session --batch 1 --set 1=no 2=yes              save a full batch in one call, then compare
 *   ... study_session --set other-student=no copy/who=anna=no the same, with the name of a question or a part
 *   ... study_session --keep other-student                    the question got a new wording, the answer stays
 *   ... study_session --confirm copy/limit=zero=no            is the change that CARE made correct?
 *   ... study_session --summary                               all actions together
 */
const readline = require("node:readline");
const {startWorld} = require("./lib/world.js");
const {runMap, changedFields, checkQuestions, answersByDeviation, expected} = require("./lib/engine.js");
const {fieldGaps, checkMap} = require("./lib/gaps.js");
const {loadMap, loadAnswers, saveAnswers, isReworded, currentAnswers} = require("./lib/files.js");

process.stdout.on("error", () => process.exit(0)); // the reader closed the pipe, for example "| head"

const WORDS = {y: "yes", yes: "yes", n: "no", no: "no", "?": "unsure", s: "split"};
const say = (text = "") => process.stdout.write(text + "\n");
const show = (v) => (v === null || v === undefined ? "empty" : String(v));

function prompter() {
    const lines = readline.createInterface({input: process.stdin})[Symbol.asyncIterator]();
    return async (text) => {
        process.stdout.write(text);
        const {value, done} = await lines.next();
        return done ? "q" : value.trim().toLowerCase();
    };
}

async function choose(ask, text, allowed) {
    for (;;) {
        const input = await ask(text);
        if (input === "q") return "stop";
        if (allowed.includes(WORDS[input])) return WORDS[input];
        say(`   Type ${allowed.map((a) => ({yes: "y", no: "n", unsure: "?", split: "s"}[a])).join(", ")} or q (save and stop).`);
    }
}

/** "copy/who=ben" -> "Copy a session for another student (who = ben)" */
function label(map, d) {
    const [action, rest] = d.split("/");
    return `${map.actions[action].title}${rest === "always" ? "" : ` (${rest.replace("=", " = ")})`}`;
}

/** The run where only this one thing is not normal. */
function singleRun(results, d) {
    return results.find((r) => r.deviations.includes(d)
        && r.deviations.filter((x) => x !== d && !x.endsWith("/always")).length === 0);
}

function example(map, r) {
    const lines = [`      Action:  ${map.actions[r.action].title}  [${Object.entries(r.situation).map(([k, v]) => `${k}: ${v}`).join(", ")}]`];
    if (map.actions[r.action].reads) return [...lines, `      Result:  ${r.allowed ? "the person received the data" : "the person did not receive the data"}`].join("\n");
    if (!r.changes.length) lines.push("      Database: nothing changed");
    for (const c of r.changes) lines.push(`      ${c.table}.${c.field}:  before ${show(c.before)}  →  after ${show(c.after)}`);
    if (r.replyDisagrees) lines.push(`      Note: the reply said ${r.reply.ok ? "OK" : `"${r.reply.message}"`}, but the database shows something different.`);
    return lines.join("\n");
}

async function answerQuestion(ask, map, q, number) {
    say(`\n${number}. ${q.text}`);
    const canSplit = q.covers.length > 1;
    const options = ["yes", "no", "unsure", ...(canSplit ? ["split"] : [])];
    const a = await choose(ask, `   y = yes, n = no, ? = not sure${canSplit ? ", s = it depends (ask one by one)" : ""}  > `, options);
    if (a === "stop") return null;
    if (a !== "split") return {answer: a};
    const split = {};
    for (const d of q.covers) {
        const one = await choose(ask, `     - ${label(map, d)}  > `, ["yes", "no", "unsure"]);
        if (one === "stop") return null;
        split[d] = one;
    }
    return {answer: "split", split};
}

/** Save the judgement about a change that CARE made. */
function confirmChange(a, d, run, fine) {
    a.effects = {...a.effects, [d]: {yes: changedFields(run), no: {wrong: changedFields(run)}, unsure: "unsure"}[fine]};
}

/** Show each answer next to the real run. For a correct "yes", also check what was changed. */
async function reveal(ask, map, results, batch, answers) {
    say("\n   ── What CARE really does ──");
    for (const q of batch.questions) {
        const a = answers[q.id];
        if (!a) continue;
        for (const d of q.covers) {
            const mine = a.split?.[d] ?? a.answer;
            const run = singleRun(results, d);
            if (mine === "unsure") {
                say(`\n   ?  ${label(map, d)}: saved as "not sure"`);
            } else if (run.allowed === (mine === "yes")) {
                say(`\n   ✓  ${label(map, d)}: CARE agrees (${mine})`);
                if (mine === "yes" && !map.actions[run.action].reads) {
                    say(example(map, run));
                    const fine = await choose(ask, "      Is this change correct? y / n / ?  > ", ["yes", "no", "unsure"]);
                    if (fine === "stop") return false;
                    confirmChange(a, d, run, fine);
                }
            } else {
                say(`\n   ✗  ${label(map, d)}: you said ${mine}, CARE does the opposite  ← possible bug`);
                say(example(map, run));
            }
        }
    }
    return true;
}

function summary(map, results, answers, models) {
    const by = answersByDeviation(map, currentAnswers(map, answers));
    say("\n══ All actions together ══");
    for (const r of results.filter((x) => x.deviations.length === 0 && !x.allowed)) {
        say(`\n   ✗  The normal case does not work:\n${example(map, r)}`);
    }
    const wrongAlone = new Set(Object.keys(by).filter((d) => {
        const run = singleRun(results, d);
        return by[d] !== "unsure" && run && run.allowed !== (by[d] === "yes");
    }));
    const decided = results.filter((r) => expected(r, by) !== null);
    const conflicts = decided.filter((r) => r.allowed !== expected(r, by) && !r.deviations.some((d) => wrongAlone.has(d)));
    say(`\n   Situations run: ${results.length}. Decided by your answers: ${decided.length}.`);
    say(`   Conflicts that only appear in a combination: ${conflicts.length}`);
    conflicts.slice(0, 5).forEach((r) => say(`\n${example(map, r)}\n      You expected: ${expected(r, by) ? "allowed" : "blocked"}`));
    if (conflicts.length > 5) say(`\n   … and ${conflicts.length - 5} more`);
    const notBlind = Object.keys(answers).filter((id) => answers[id].blind === false);
    if (notBlind.length) say(`\n   Answers that changed after the result was shown: ${notBlind.join(", ")}`);
    const skipped = Object.entries(map.skip ?? {});
    if (skipped.length) say(`\n   Not tested here, with the reason. Is one of them wrong?\n${skipped.map(([k, why]) => `      ${k}: ${why}`).join("\n")}`);
    const gaps = fieldGaps(map, models);
    if (gaps.length) say(`\n   Fields that the code uses, but the map does not vary (possible missing situations):\n      ${gaps.join(", ")}`);
}

/** "a=no" pairs after a flag. The value is after the last "=", because a part has its own "=". */
function pairs(args, flag) {
    const start = args.indexOf(flag) + 1;
    const end = args.findIndex((a, i) => i >= start && a.startsWith("--"));
    return args.slice(start, end < 0 ? undefined : end).map((p) => {
        const i = p.lastIndexOf("=");
        const value = p.slice(i + 1);
        if (i < 1 || !["yes", "no", "unsure"].includes(value)) throw new Error(`"${p}" must be <id>=yes, <id>=no or <id>=unsure`);
        return [p.slice(0, i), value];
    });
}

/** The next batch with open questions. Needs no database and shows no result. */
function listNext(map, answers) {
    const batches = map.batches.map((b, i) => ({
        ...b, number: i + 1,
        questions: b.questions.map((q, n) => ({...q, number: n + 1})).filter((q) => !answers[q.id] || isReworded(q, answers[q.id])),
    }));
    const batch = batches.find((b) => b.questions.length);
    if (!batch) return say("No open questions.");
    say(`Batch ${batch.number} of ${batches.length}: ${batch.title}\n`);
    batch.questions.forEach((q) => say(`${q.number}. ${q.text}`));
    say(`\nOnly for the agent, do not show this to the developer. Save with: --batch ${batch.number} --set ${batch.questions.map((q) => `${q.number}=...`).join(" ")}`);
    for (const q of batch.questions) {
        say(`${q.number}. ${q.id}${isReworded(q, answers[q.id]) ? `   NEW WORDING. The answer was for: "${answers[q.id].question}"` : ""}`);
        if (q.covers.length > 1) q.covers.forEach((d) => say(`   ${d}: ${label(map, d)}`));
    }
}

/** True if the answer changes after the person saw the result. A result is hidden while the answer is "unsure". */
const changesAfterResult = (old, parts, value) =>
    Boolean(old) && parts.some((d) => !["unsure", value].includes(old.split?.[d] ?? old.answer));

/** Check and save answers. A part that the developer did not answer becomes "unsure". */
function setAnswers(map, answers, list, batchNumber) {
    const questions = map.batches.flatMap((b) => b.questions);
    const touched = new Set();
    for (const [name, value] of list) {
        const isNumber = /^\d+$/.test(name);
        if (isNumber && !map.batches[batchNumber - 1]) throw new Error(`"${name}" is a number, so add --batch <number of the batch>. Nothing was saved.`);
        const key = isNumber ? map.batches[batchNumber - 1].questions[name - 1]?.id ?? name : name;
        const whole = questions.find((q) => q.id === key);
        const q = whole ?? questions.find((x) => x.covers.includes(key));
        if (!q) throw new Error(`No question or part "${key}". Nothing was saved.`);
        const old = answers[q.id];
        const blind = old?.blind === false || changesAfterResult(old, whole ? q.covers : [key], value) ? {blind: false} : {};
        if (whole) {
            answers[q.id] = {question: q.text, answer: value, ...blind};
        } else {
            const split = Object.fromEntries(q.covers.map((d) => [d, old?.split?.[d] ?? old?.answer ?? "unsure"]));
            const effects = {...old?.effects};
            delete effects[key];
            answers[q.id] = {question: q.text, answer: "split", split: {...split, [key]: value}, effects, ...blind};
        }
        touched.add(q);
    }
    return [...touched];
}

/** The person confirmed that an old answer is also right for the new wording. */
function keepAnswers(map, answers, ids) {
    const questions = map.batches.flatMap((b) => b.questions);
    for (const id of ids) {
        const q = questions.find((x) => x.id === id);
        if (!q || !answers[id]) throw new Error(`No saved answer for "${id}". Nothing was saved.`);
        answers[id] = {...answers[id], question: q.text};
    }
    saveAnswers(map.name, answers);
    say(`Kept: ${ids.join(", ")}`);
}

/** Everything an agent needs, without waiting for input. */
function agentMode(args, map, results, answers, models) {
    if (args.includes("--set")) {
        const questions = setAnswers(map, answers, pairs(args, "--set"), Number(args[args.indexOf("--batch") + 1]));
        saveAnswers(map.name, answers);
        const open = [];
        for (const q of questions) {
            const a = answers[q.id];
            say(`\n${q.id}`);
            for (const d of q.covers) {
                const mine = a.split?.[d] ?? a.answer;
                const run = singleRun(results, d);
                if (mine === "unsure") { say(`   ?  ${d}: not sure. The result stays hidden.`); continue; }
                const agrees = run.allowed === (mine === "yes");
                say(`   ${agrees ? "✓" : "✗"}  ${d}: developer said ${mine}, CARE ${agrees ? "agrees" : "does the opposite"}`);
                if (!agrees || (mine === "yes" && !map.actions[run.action].reads)) say(example(map, run));
                if (agrees && mine === "yes" && !map.actions[run.action].reads) open.push(d);
            }
        }
        if (open.length) say(`\nAsk the developer if these changes are correct, then use --confirm:\n   ${open.join("\n   ")}`);
    }
    if (args.includes("--confirm")) {
        for (const [d, fine] of pairs(args, "--confirm")) {
            const q = map.batches.flatMap((b) => b.questions).find((x) => x.covers.includes(d));
            const a = answers[q?.id];
            const run = singleRun(results, d);
            if (!a || (a.split?.[d] ?? a.answer) !== "yes" || !run.allowed || map.actions[run.action].reads) throw new Error(`"${d}" has no change to confirm`);
            confirmChange(a, d, run, fine);
        }
        saveAnswers(map.name, answers);
        say("Saved.");
    }
    if (args.includes("--summary")) summary(map, results, answers, models);
}

async function main() {
    const args = process.argv.slice(2);
    const second = args.includes("--second");
    const map = loadMap(args.find((a) => !a.startsWith("--")));
    checkQuestions(map);
    checkMap(map);
    if (args.includes("--list")) return listNext(map, loadAnswers(map.name));
    if (args.includes("--keep")) return keepAnswers(map, loadAnswers(map.name), args.slice(args.indexOf("--keep") + 1));

    say(`Running every action of ${map.file} in every situation. This takes a few seconds …`);
    const log = console.log;
    console.log = () => {}; // CARE prints every refused request; that would show the results before you answer
    const world = await startWorld();
    const results = await runMap(map, world);
    console.log = log;

    const answers = loadAnswers(map.name);
    if (["--set", "--confirm", "--summary"].some((f) => args.includes(f))) {
        agentMode(args, map, results, answers, world.models);
        await world.stop();
        process.exit(0);
    }
    const ask = prompter();
    const unsure = (q) => answers[q.id]?.answer === "unsure" || Object.values(answers[q.id]?.split ?? {}).includes("unsure");
    const open = (q) => (args.includes("--unsure") ? unsure(q) : second ? q.risky && answers[q.id] && !answers[q.id].second : !answers[q.id] || isReworded(q, answers[q.id]));
    const batches = map.batches.map((b) => ({...b, questions: b.questions.filter(open)})).filter((b) => b.questions.length);
    say(batches.length ? `${batches.reduce((n, b) => n + b.questions.length, 0)} questions in ${batches.length} batches. The results stay hidden until you answer.` : "No open questions.");

    let number = 0;
    let stopped = false;
    for (const [i, batch] of batches.entries()) {
        say(`\n${"■ ".repeat(i)}${"□ ".repeat(batches.length - i)}  BATCH ${i + 1} of ${batches.length}: ${batch.title}`);
        for (const q of batch.questions) {
            const a = await answerQuestion(ask, map, q, ++number);
            if (!a) { stopped = true; break; }
            if (second) {
                const first = answers[q.id];
                const same = q.covers.every((d) => (a.split?.[d] ?? a.answer) === (first.split?.[d] ?? first.answer));
                first.second = same ? "agrees" : "differs";
                say(same ? "   Same as the first person." : "   Different from the first person. Discuss it. Until then it counts as \"not sure\".");
            } else {
                answers[q.id] = {question: q.text, ...a};
            }
        }
        if (!second && !(await reveal(ask, map, results, batch, answers))) stopped = true;
        saveAnswers(map.name, answers);
        if (stopped) break;
        say(`\n   BATCH ${i + 1} done and saved.`);
    }
    if (stopped) say("\nSaved. Start the same command again to continue.");
    else if (!second) summary(map, results, answers, world.models);
    await world.stop();
    process.exit(0);
}

main().catch((err) => {
    console.error(err.message);
    process.exit(1);
});
