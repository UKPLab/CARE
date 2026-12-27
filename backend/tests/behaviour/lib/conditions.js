"use strict";
/**
 * Records every condition in the CARE code while the situations run, and finds pairs of conditions
 * that were never tried together. Example: "collaboration is on" was tried and "study is closed" was
 * tried, but never both at once.
 *
 * It changes the code only in memory, while it is loaded: `if (a && b)` becomes
 * `if (__c(f, 1, a) && __c(f, 2, b))`. The files stay as they are, and so do the line numbers.
 */
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const {parse} = require("@babel/parser"); // comes with Jest

const BACKEND = path.join(__dirname, "../../..");
const conditions = []; // {file, fn, line, text}
const sources = new Map(); // file -> code as it was loaded
let calls = []; // one entry per function call or loop round: Map(condition -> Set of true/false)
const functionNames = []; // "webserver/sockets/app.js:updateData"
let functionsRan = new Set();

const children = (node) => Object.entries(node).filter(([k]) => k !== "type").flatMap(([, v]) => (Array.isArray(v) ? v : [v]))
    .filter((v) => v && typeof v.type === "string");
const isFunction = (n) => /Function/.test(n.type);

/** The single conditions inside a decision: a && !(b || c) -> a, b, c */
function atoms(node) {
    if (node.type === "LogicalExpression" && node.operator !== "??") return [...atoms(node.left), ...atoms(node.right)];
    if (node.type === "UnaryExpression" && node.operator === "!") return atoms(node.argument);
    return [node];
}

function instrument(source, file) {
    const inserts = [];
    const insert = (at, text, order = 0) => inserts.push({at, text, order});
    const nameOf = (node, parent) => node.id?.name ?? parent?.key?.name ?? parent?.id?.name ?? null;

    const isDecision = (n) => n?.type === "LogicalExpression" && n.operator !== "??";
    const split = new Set(); // nodes of decisions that are already split into their conditions
    const remember = (n) => {
        if (isDecision(n)) { split.add(n); remember(n.left); remember(n.right); }
        if (n.type === "UnaryExpression" && n.operator === "!") remember(n.argument);
    };
    const decision = (node, fn, body, frame) => {
        const all = atoms(node);
        remember(node);
        for (const a of all) {
            if (a.type === "Literal") continue;
            const id = conditions.push({file, fn, line: a.loc.start.line, text: source.slice(a.start, a.end).replace(/\s+/g, " "),
                // For "if (a) {...}": if the body never ran, that is already reported as code that never ran.
                body: all.length === 1 && body ? body.loc.start.line : null}) - 1;
            insert(a.start, `__c(${frame},${id},(`, 1);
            insert(a.end, "))", -3);
        }
    };
    // Every function call and every round of a loop has its own record "__f<depth>". It starts with the answers
    // of the code around it. So two conditions count as "met" only if they really met in the same round.
    const LOOP = /^(For|ForIn|ForOf|While|DoWhile)Statement$/;
    let next = 0;
    const visit = (node, parent, fn, frame) => {
        if (isFunction(node)) {
            const name = nameOf(node, parent) ?? fn ?? "file";
            const own = `__f${next++}`;
            const id = functionNames.push(`${file}:${name}`) - 1;
            const start = `const ${own}=__e(${id}${frame ? `,${frame}` : ""});`;
            if (node.body.type === "BlockStatement") {
                insert(node.body.start + 1, start, -2);
            } else {
                const arrow = source.lastIndexOf("=>", node.body.start) + 2;
                insert(arrow, `{${start}return (`, 0);
                insert(node.end, ")}", -1);
            }
            if (isDecision(node.body)) decision(node.body, name, null, own);
            visit(node.body, node, name, own);
            return; // default values of parameters are left out
        }
        if (fn) {
            if (node.test && node.type !== "SwitchCase") {
                const first = node.type === "IfStatement" ? node.consequent.body?.[0] ?? node.consequent : null;
                decision(node.test, fn, first, frame);
            }
            // Every other "a && b" or "a || b", also in a variable, an argument, or a returned value.
            children(node).filter((c) => isDecision(c) && !split.has(c)).forEach((c) => decision(c, fn, null, frame));
        }
        if (fn && LOOP.test(node.type)) {
            const own = `__f${next++}`;
            const start = `const ${own}=__e(null,${frame});`;
            if (node.body.type === "BlockStatement") insert(node.body.start + 1, start, -2);
            else { insert(node.body.start, `{${start}`, -1); insert(node.body.end, "}", -1); }
            children(node).forEach((c) => visit(c, node, fn, c === node.body ? own : frame));
            return;
        }
        children(node).forEach((c) => visit(c, node, fn, frame));
    };
    visit(parse(source, {sourceType: "script", plugins: ["estree"]}).program, null, null, null);
    // At one position: closing text of inner parts first, then opening text.
    let out = "";
    let last = 0;
    for (const x of inserts.map((y, i) => ({...y, i})).sort((a, b) => a.at - b.at || a.order - b.order || a.i - b.i)) {
        out += source.slice(last, x.at) + x.text;
        last = x.at;
    }
    return out + source.slice(last);
}

/** Must run before CARE is loaded. */
function watchConditions() {
    globalThis.__e = (id, around) => {
        const f = new Map([...(around ?? [])].map(([k, v]) => [k, new Set(v)]));
        calls.push(f);
        if (id !== null) functionsRan.add(functionNames[id]);
        return f;
    };
    globalThis.__c = (f, id, value) => {
        if (!f.has(id)) f.set(id, new Set());
        f.get(id).add(Boolean(value));
        return value;
    };
    const load = Module._extensions[".js"];
    Module._extensions[".js"] = (module, filename) => {
        const file = path.relative(BACKEND, filename).split(path.sep).join("/");
        if (!/^(webserver|utils|db\/models)\//.test(file) || file.endsWith("index.js")) return load(module, filename);
        const code = instrument(fs.readFileSync(filename, "utf8"), file);
        sources.set(file, code);
        module._compile(code, filename);
    };
}

/** The conditions of all function calls since the last time. Call it after each map, before the next one runs. */
function takeCalls() {
    const taken = calls;
    calls = [];
    return taken;
}

/** The functions that ran since the last time, as "webserver/sockets/app.js:updateData". */
function takeFunctions() {
    const taken = [...functionsRan];
    functionsRan = new Set();
    return taken;
}

const yesNo = (v) => (v ? "yes" : "no");

/**
 * Conditions with only one answer, and pairs of conditions that never met: [{file, key}].
 * Only conditions of the same function call are compared. If one answer always ends the function, there
 * is no pair, because no message can reach the second condition.
 */
function neverTogether(taken) {
    const single = new Map(); // condition -> answers
    const pairs = new Map(); // "a|b" -> answers that met
    for (const call of taken) {
        const list = [...call].sort((x, y) => x[0] - y[0]);
        list.forEach(([a, answersA], i) => {
            answersA.forEach((v) => single.set(a, (single.get(a) ?? new Set()).add(v)));
            for (const [b, answersB] of list.slice(i + 1)) {
                const met = pairs.get(`${a}|${b}`) ?? new Set();
                for (const x of answersA) for (const y of answersB) met.add(`${x}|${y}`);
                pairs.set(`${a}|${b}`, met);
            }
        });
    }
    const gaps = [];
    for (const [id, answers] of single) {
        const c = conditions[id];
        for (const v of [true, false]) if (!answers.has(v)) gaps.push({file: c.file, body: c.body, key: `${c.fn}: (${c.text}) never ${yesNo(v)}`});
    }
    for (const [key, met] of pairs) {
        const [a, b] = key.split("|").map((i) => conditions[i]);
        if (a.text === b.text) continue; // the same question twice
        const seen = [...met].map((m) => m.split("|"));
        for (const x of new Set(seen.map((m) => m[0]))) {
            for (const y of new Set(seen.map((m) => m[1]))) {
                if (!met.has(`${x}|${y}`)) {
                    gaps.push({file: a.file, key: `${a.fn}: (${a.text}) ${yesNo(x === "true")} + (${b.text}) ${yesNo(y === "true")} never together`});
                }
            }
        }
    }
    return [...new Map(gaps.map((g) => [`${g.file} ${g.key}`, g])).values()];
}

module.exports = {watchConditions, takeCalls, takeFunctions, neverTogether, loadedSource: (file) => sources.get(file)};
