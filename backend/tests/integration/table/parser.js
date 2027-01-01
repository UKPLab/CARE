"use strict";
/**
 * Socket table parser (core). Reads one socket file and lists, for every event, the situations in
 * which the code refuses. It says nothing about what SHOULD happen: the "should" column stays empty
 * for the developer.
 *
 * The core knows no CARE rule. It only:
 *   1. finds the events (calls to createSocket),
 *   2. walks each handler, the methods it calls in the same file, and the model methods and hooks it
 *      reaches (depth-limited),
 *   3. finds the conditions that lead into a refusal (throw, or an assert... call),
 *   4. follows each variable in a condition back to where its value comes from,
 *   5. asks the recognizers (./recognizers) to name the situation.
 * A condition that no recognizer names is listed as "unknown". Teach the parser with a new recognizer,
 * never by editing this file (see README.md).
 *
 * Same input, same output: no dates, no random values, a fixed order.
 */
const fs = require("node:fs");
const path = require("node:path");
const {parse} = require("@babel/parser");
const recognizers = require("./recognizers");

const BACKEND = path.join(__dirname, "../../..");
const MAX_DEPTH = 3;
const WRITE_METHODS = new Set(["add", "create", "bulkCreate", "updateById", "update", "deleteById", "destroyById", "upsertData", "save"]);
const HOOKS_FOR = {
    add: ["beforeCreate", "afterCreate"], create: ["beforeCreate", "afterCreate"], bulkCreate: ["beforeBulkCreate", "beforeCreate", "afterCreate"],
    updateById: ["beforeUpdate", "afterUpdate"], update: ["beforeUpdate", "afterUpdate"], upsertData: ["beforeCreate", "beforeUpdate"],
    deleteById: ["beforeUpdate", "afterUpdate"], destroyById: ["beforeDestroy", "afterDestroy"], save: ["beforeUpdate", "afterUpdate"],
};

const SKIP_KEYS = new Set(["loc", "start", "end", "type", "leadingComments", "trailingComments", "innerComments", "extra"]);
const children = (node) => Object.entries(node).filter(([k]) => !SKIP_KEYS.has(k))
    .flatMap(([, v]) => (Array.isArray(v) ? v : [v])).filter((v) => v && typeof v.type === "string");
const walk = (node, fn) => { if (fn(node) === false) return; children(node).forEach((c) => walk(c, fn)); };
const identifiers = (node) => { const r = []; walk(node, (n) => { if (n.type === "Identifier") r.push(n.name); }); return r; };
const clean = (text) => text.replace(/\s+/g, " ").trim();

const sources = new Map();
function load(relative) {
    if (!sources.has(relative)) {
        const full = path.join(BACKEND, relative);
        if (!fs.existsSync(full)) { sources.set(relative, null); return null; }
        const text = fs.readFileSync(full, "utf8");
        sources.set(relative, {file: relative, text, ast: parse(text, {sourceType: "script", errorRecovery: true})});
    }
    return sources.get(relative);
}
const textOf = (src, node) => clean(src.text.slice(node.start, node.end));

/** Class methods by name, and the hooks in the model's init options. */
function indexFile(src) {
    const methods = {};
    const hooks = {};
    let className = null;
    walk(src.ast, (n) => {
        if (n.type === "ClassDeclaration" && n.id) className = className ?? n.id.name;
        if (n.type === "ClassMethod" && n.key.type === "Identifier") methods[n.key.name] = methods[n.key.name] ?? n;
        if (n.type === "ObjectProperty" && n.key.name === "hooks" && n.value.type === "ObjectExpression") {
            for (const p of n.value.properties) if (p.key && p.value && /Function/.test(p.value.type)) hooks[p.key.name] = p.value;
        }
    });
    return {methods, hooks, className};
}

/** Which table a call reaches: this.models["t"], this.models.t, sequelize.models.t, or the model's own class. */
function tableOf(calleeText, ownTable, className) {
    calleeText = calleeText.replace(/^await\s+/, "");
    const m = calleeText.match(/models\s*(?:\[\s*["'`](\w+)["'`]\s*\]|\.(\w+))/);
    if (m) return m[1] || m[2];
    if (className && new RegExp(`^${className}\\.`).test(calleeText)) return ownTable;
    if (/^this\./.test(calleeText) && ownTable) return ownTable;
    return null;
}

/** Field types of a model: {field: "DATE" | "BOOLEAN" | "INTEGER" | ...}. */
const fieldTypes = new Map();
function typesOf(table) {
    if (!fieldTypes.has(table)) {
        const src = load(`db/models/${table}.js`);
        const types = {};
        if (src) for (const m of src.text.matchAll(/^\s*(\w+)\s*:\s*(?:\{\s*type\s*:\s*)?DataTypes\.(\w+)/gm)) types[m[1]] = types[m[1]] ?? m[2];
        fieldTypes.set(table, types);
    }
    return fieldTypes.get(table);
}

/**
 * Does this branch refuse by itself? Only statements directly in the branch count: a throw, a return of
 * an error, or an error message to the user (sendToast / sendError with an "errors." key). Refusals
 * inside a nested if belong to that if.
 */
function refuses(src, node) {
    const statements = node.type === "BlockStatement" ? node.body : [node];
    return statements.some((st) => {
        if (st.type === "ThrowStatement") return true;
        if (st.type === "ReturnStatement" && st.argument && /\b(success\s*:\s*false|errors\.)/.test(textOf(src, st.argument))) return true;
        if (st.type === "ExpressionStatement" && st.expression.type === "CallExpression") {
            const t = textOf(src, st.expression);
            return /^this\.(sendToast|sendError)\(/.test(t) && /["'`]errors\./.test(t);
        }
        return false;
    });
}

/**
 * The ways a test can be true, as lists of single conditions that hold together.
 * a || b -> [[a], [b]];  a && b -> [[a, b]];  !(a || b) -> [[!a, !b]].
 */
function ways(node, negate = false) {
    if (node.type === "UnaryExpression" && node.operator === "!") return ways(node.argument, !negate);
    if (node.type === "LogicalExpression" && node.operator !== "??") {
        const or = (node.operator === "||") !== negate;
        const left = ways(node.left, negate);
        const right = ways(node.right, negate);
        if (or) return [...left, ...right];
        return left.flatMap((l) => right.map((r) => [...l, ...r]));
    }
    return [[{node, negate}]];
}

/**
 * Walk one function. `scope` describes where it sits: file, table (for models), what the first parameter
 * means, and how deep we are. Adds rows to `event.rows`.
 */
function walkFunction(fn, scope, event, state) {
    const {src, index} = scope;
    const key = `${src.file}:${fn.start}`;
    if (state.visited.has(key) || scope.depth > MAX_DEPTH) return;
    state.visited.add(key);

    const defs = Object.create(null); // variable -> source texts it gets its value from
    const rowVars = Object.create(null); // variable -> table, for values read from the database
    const caught = new Set();
    const define = (name, text) => { (defs[name] = defs[name] ?? []).push(text); };
    fn.params.forEach((p, i) => identifiers(p).forEach((name) => define(name, scope.params[i] ?? `param${i}`)));
    if (scope.instance) fn.params[0] && identifiers(fn.params[0]).forEach((name) => { rowVars[name] = scope.table; });

    const calls = [];
    walk(fn.body, (n) => {
        if (n !== fn.body && /Function/.test(n.type) && n.type !== "ArrowFunctionExpression") return false;
        if (n.type === "VariableDeclarator" && n.init) identifiers(n.id).forEach((name) => define(name, textOf(src, n.init)));
        if (n.type === "AssignmentExpression" && n.left.type === "Identifier") define(n.left.name, textOf(src, n.right));
        if (n.type === "CatchClause" && n.param) identifiers(n.param).forEach((name) => caught.add(name));
        if ((n.type === "ForOfStatement" || n.type === "ForInStatement") && n.left.declarations) identifiers(n.left.declarations[0].id).forEach((name) => define(name, textOf(src, n.right)));
        if (n.type === "CallExpression") calls.push(n);
    });
    // Variables that hold a row: assigned from a database read of a known table.
    for (const [name, texts] of Object.entries(defs)) {
        for (const t of texts) {
            const table = /\b(getById|getByHash|getByKey|findOne|findByPk|findAll|getAll\w*)\s*\(/.test(t) ? tableOf(t, scope.table, index.className) : null;
            if (table) rowVars[name] = table;
        }
    }

    const ctx = {
        file: src.file, table: scope.table, rowVars, caught, typesOf, defs,
        /** Texts this expression's value comes from, nearest first, at most 6 steps back. */
        origins(text) {
            const out = [text];
            const queue = [text];
            for (let step = 0; step < 6 && queue.length; step++) {
                const t = queue.shift();
                let names = [];
                try { names = identifiers(parse(`(${t})`, {errorRecovery: true}).program); } catch { names = []; }
                for (const name of names) for (const d of defs[name] ?? []) if (!out.includes(d)) { out.push(d); queue.push(d); }
            }
            return out;
        },
    };

    const addRow = (parts, node, how) => {
        const line = node.loc.start.line;
        const named = parts.map(({node: atom, negate}) => {
            const text = textOf(src, atom);
            return {text, negate, ...recognizers.name(text, negate, ctx)};
        });
        event.rows.push({
            kind: named.length === 1 ? named[0].kind : [...new Set(named.map((n) => n.kind))].sort().join(" + "),
            situation: named.map((n) => n.situation).join(", and "),
            code: named.map((n) => `${n.negate ? "!" : ""}(${n.text})`).join(" && "),
            recognizers: named.map((n) => n.recognizer),
            // The same row split into its conditions, for agents (table.js --json).
            parts: named.map((n) => ({kind: n.kind, situation: n.situation, code: `${n.negate ? "!" : ""}(${n.text})`, recognizer: n.recognizer})),
            source: `${src.file}:${line}`,
            how,
        });
    };

    // 1. Conditions that lead into a refusal. `path` holds the conditions of the ifs around this point.
    const scan = (node, path) => {
        if (node !== fn.body && /Function/.test(node.type) && node.type !== "ArrowFunctionExpression") return;
        if (node.type === "IfStatement") {
            const whenTrue = ways(node.test);
            const whenFalse = ways(node.test, true);
            if (refuses(src, node.consequent)) for (const w of whenTrue) addRow([...path, ...w], node, "if");
            if (node.alternate && refuses(src, node.alternate)) for (const w of whenFalse) addRow([...path, ...w], node, "else");
            // Inside the branches, the test holds (or not). A test with several ways stays one condition.
            const one = (w, negate) => (w.length === 1 ? w[0] : [{node: node.test, negate}]);
            scan(node.consequent, [...path, ...one(whenTrue, false)]);
            if (node.alternate) scan(node.alternate, [...path, ...one(whenFalse, true)]);
            return;
        }
        // A call that refuses by itself, such as this.assertWriteAccess(...), counts as one condition.
        if (node.type === "CallExpression" && node.callee.type === "MemberExpression" && /^assert\w*/.test(node.callee.property.name ?? "")
            && node.callee.object.type === "ThisExpression" && !index.methods[node.callee.property.name]) addRow([...path, {node, negate: false}], node, "call");
        children(node).forEach((c) => scan(c, path));
    };
    scan(fn.body, []);

    // 2. Follow calls: methods of this file, model methods, and the hooks of writing model methods.
    for (const call of calls) {
        const callee = call.callee;
        if (callee.type !== "MemberExpression" || !callee.property.name) continue;
        const name = callee.property.name;
        const calleeText = textOf(src, callee);
        const args = call.arguments.map((a) => textOf(src, a));
        if (callee.object.type === "ThisExpression" && index.methods[name] && !scope.table) {
            walkFunction(index.methods[name], {...scope, params: args, depth: scope.depth + 1}, event, state);
            continue;
        }
        const table = tableOf(calleeText, scope.table, index.className);
        if (!table) continue;
        const model = load(`db/models/${table}.js`);
        if (!model) continue;
        const modelIndex = indexFile(model);
        const next = {src: model, index: modelIndex, table, params: args, depth: scope.depth + 1};
        if (modelIndex.methods[name]) walkFunction(modelIndex.methods[name], next, event, state);
        if (WRITE_METHODS.has(name)) {
            for (const hook of HOOKS_FOR[name] ?? []) {
                if (modelIndex.hooks[hook]) walkFunction(modelIndex.hooks[hook], {...next, params: [`the ${table} row`, "options"], instance: true}, event, state);
            }
        }
    }
}

/** Builds the table of one socket file, for example "study_session". */
function buildTable(socketName) {
    const file = `webserver/sockets/${socketName}.js`;
    const src = load(file);
    if (!src) throw new Error(`No socket file ${file}`);
    const index = indexFile(src);
    const events = [];
    walk(src.ast, (n) => {
        if (n.type === "CallExpression" && n.callee.property?.name === "createSocket" && n.arguments[0]?.type === "StringLiteral") {
            events.push({event: n.arguments[0].value, handler: n.arguments[1]?.property?.name ?? null, line: n.loc.start.line});
        }
    });
    const result = {file, events: []};
    for (const e of events) {
        const event = {event: e.event, handler: e.handler, inputs: [], rows: []};
        const handler = index.methods[e.handler];
        if (handler) {
            walk(handler, (n) => {
                if (n.type === "MemberExpression" && n.object.type === "Identifier" && handler.params[0] && identifiers(handler.params[0]).includes(n.object.name) && n.property.name) {
                    const input = `data.${n.property.name}`;
                    if (!event.inputs.includes(input)) event.inputs.push(input);
                }
            });
            walkFunction(handler, {src, index, table: null, params: ["data", "options"], depth: 0}, event, {visited: new Set()});
        }
        event.inputs.sort();
        // The same situation from two places is one row. The first place stays.
        const seen = new Set();
        event.rows = event.rows.filter((r) => { const k = `${r.kind}|${r.situation}`; if (seen.has(k)) return false; seen.add(k); return true; });
        event.rows.forEach((r, i) => { r.id = `${e.event}.${i + 1}`; });
        result.events.push(event);
    }
    result.unknown = result.events.flatMap((e) => e.rows.filter((r) => r.kind.includes("unknown")).map((r) => ({event: e.event, code: r.code, source: r.source})));
    return result;
}

const socketNames = () => fs.readdirSync(path.join(BACKEND, "webserver/sockets")).filter((f) => f.endsWith(".js")).map((f) => f.slice(0, -3)).sort();

module.exports = {buildTable, socketNames};
