"use strict";
/**
 * Reads the CARE backend code. Finds, for every socket event, the database writes it can reach and the
 * checks it makes. No CARE rule is written here: only how JavaScript and Sequelize calls look.
 *
 * Same input, same output: no dates, no random values, a fixed order.
 */
const fs = require("node:fs");
const path = require("node:path");
const {parse} = require("@babel/parser");

// STATES_ROOT lets the unit test read small example files instead of CARE.
const BACKEND = process.env.STATES_ROOT || path.join(__dirname, "../../../..");
const MAX_DEPTH = 4;

// Calls that write rows. The value says which hooks of the model they run.
const WRITES = {
    add: "create", create: "create", bulkCreate: "create", upsertData: "create",
    updateById: "update", update: "update", save: "update", deleteById: "update", destroyById: "destroy", destroy: "destroy",
};
const HOOKS = {
    create: ["beforeCreate", "afterCreate", "beforeBulkCreate"],
    update: ["beforeUpdate", "afterUpdate"],
    destroy: ["beforeDestroy", "afterDestroy"],
};
// Calls that read rows. A variable assigned from one of them holds a row of that table.
const READS = /\b(getById|getByHash|getByKey|getAllByKey|getAllByKeyValues|findOne|findByPk|findAll|findActiveByIds|getAll)\s*\(/;

const SKIP_KEYS = new Set(["loc", "start", "end", "type", "leadingComments", "trailingComments", "innerComments", "extra"]);
const children = (node) => Object.entries(node).filter(([k]) => !SKIP_KEYS.has(k))
    .flatMap(([, v]) => (Array.isArray(v) ? v : [v])).filter((v) => v && typeof v.type === "string");
const walk = (node, fn) => { if (fn(node) === false) return; children(node).forEach((c) => walk(c, fn)); };
const identifiers = (node) => { const r = []; walk(node, (n) => { if (n.type === "Identifier") r.push(n.name); }); return r; };
const clean = (text) => text.replace(/\s+/g, " ").trim();
const isFunction = (n) => /Function/.test(n.type) || n.type === "ClassMethod" || n.type === "ObjectMethod";

const sources = new Map();
function load(relative) {
    if (!sources.has(relative)) {
        const full = path.join(BACKEND, relative);
        if (!fs.existsSync(full)) { sources.set(relative, null); return null; }
        const text = fs.readFileSync(full, "utf8");
        const ast = parse(text, {sourceType: "unambiguous", errorRecovery: true});
        sources.set(relative, {file: relative, text, ast, index: indexFile(ast)});
    }
    return sources.get(relative);
}
const textOf = (src, node) => clean(src.text.slice(node.start, node.end));

/** Class methods by name, hooks in the model's init options, and the class name. */
function indexFile(ast) {
    const methods = {};
    const hooks = {};
    let className = null;
    walk(ast, (n) => {
        if (n.type === "ClassDeclaration" && n.id) className = className ?? n.id.name;
        if (n.type === "ClassMethod" && n.key.type === "Identifier") methods[n.key.name] = methods[n.key.name] ?? n;
        if (n.type === "ObjectProperty" && n.key.name === "hooks" && n.value.type === "ObjectExpression") {
            for (const p of n.value.properties) {
                const name = p.key?.name;
                if (name && (p.type === "ObjectMethod" || (p.value && /Function/.test(p.value.type)))) hooks[name] = p.type === "ObjectMethod" ? p : p.value;
            }
        }
    });
    return {methods, hooks, className};
}

const models = () => fs.readdirSync(path.join(BACKEND, "db/models")).filter((f) => f.endsWith(".js")).map((f) => f.slice(0, -3)).sort();
const socketNames = () => fs.readdirSync(path.join(BACKEND, "webserver/sockets")).filter((f) => f.endsWith(".js")).map((f) => f.slice(0, -3)).sort();

/** Columns of a model with their types: {start: "DATE", deleted: "BOOLEAN", ...}. */
function columnsOf(table) {
    const src = load(`db/models/${table}.js`);
    const cols = {};
    if (!src) return cols;
    walk(src.ast, (n) => {
        if (Object.keys(cols).length) return false;
        if (n.type === "CallExpression" && n.callee.type === "MemberExpression" && n.callee.property.name === "init"
            && n.arguments[0]?.type === "ObjectExpression") {
            for (const p of n.arguments[0].properties) {
                if (p.type !== "ObjectProperty") continue;
                const m = textOf(src, p.value).match(/DataTypes\.(\w+)/);
                cols[p.key.name ?? p.key.value] = m ? m[1] : "UNKNOWN";
            }
        }
    });
    return cols;
}

/** Parent tables of a model from its static autoTable.parentTables: [{table, by}]. */
function parentsOf(table) {
    const src = load(`db/models/${table}.js`);
    const out = [];
    if (!src) return out;
    walk(src.ast, (n) => {
        if (n.type === "ClassProperty" && n.key.name === "autoTable" && n.value?.type === "ObjectExpression") {
            const parents = n.value.properties.find((p) => p.key?.name === "parentTables");
            for (const el of parents?.value?.elements ?? []) {
                const get = (k) => el.properties?.find((p) => p.key?.name === k)?.value?.value;
                if (get("table")) out.push({table: get("table"), by: get("by")});
            }
        }
    });
    return out;
}

/**
 * Columns that MetaModel.updateById writes by itself when another column is written, read from its code:
 * `if (data.deleted) { data.deletedAt = Date.now(); }` -> {deleted: {deletedAt: "set"}}.
 */
let sideEffects = null;
function metaSideEffects() {
    if (sideEffects) return sideEffects;
    sideEffects = {};
    const src = load("db/MetaModel.js");
    const fn = src?.index.methods.updateById;
    if (!fn) return sideEffects;
    const param = identifiers(fn.params[1] ?? {type: "X"})[0];
    walk(fn.body, (n) => {
        if (n.type !== "IfStatement" || n.test.type !== "MemberExpression" || n.test.object.name !== param) return;
        const when = n.test.property.name;
        walk(n.consequent, (m) => {
            if (m.type === "AssignmentExpression" && m.left.type === "MemberExpression" && m.left.object.name === param) {
                (sideEffects[when] = sideEffects[when] ?? {})[m.left.property.name] = valueOf(src, m.right);
            }
        });
    });
    return sideEffects;
}

/** What a written value means: "empty", "set", "yes", "no", or "any" when the code does not say. */
function valueOf(src, node) {
    if (!node) return "any";
    if (node.type === "NullLiteral" || (node.type === "Identifier" && node.name === "undefined")) return "empty";
    if (node.type === "BooleanLiteral") return node.value ? "yes" : "no";
    const t = textOf(src, node);
    if (/^(Date\.now\(\)|new Date\(\s*\))$/.test(t)) return "set";
    return "any";
}

/**
 * Walks every function reachable from one socket event. Calls back onWrite for every database write and
 * onCheck for every condition. Each callback gets the place (file:line) and what the code says there.
 */
function reach(socketName, handlerName, callbacks, start = null) {
    const {onWrite, onCheck, onDynamic} = callbacks;
    const src = load(`webserver/sockets/${socketName}.js`);
    const handler = src?.index.methods[handlerName];
    if (!handler && !start) return;
    const visited = new Set();

    const visit = (fn, scope) => {
        const key = `${scope.src.file}:${fn.start}`;
        if (visited.has(key) || scope.depth > MAX_DEPTH) return;
        visited.add(key);
        const {src: s, table: own} = scope;

        // Variables: which table a variable points to (a model) or holds rows of (a row).
        const modelVars = Object.create(null);
        const rowVars = Object.create(null);
        const objVars = Object.create(null);
        if (scope.instanceOf) fn.params[0] && identifiers(fn.params[0]).forEach((n) => { rowVars[n] = scope.instanceOf; });

        const tableOfText = (t) => {
            t = t.replace(/^await\s+/, "");
            let m = t.match(/models\s*(?:\[\s*["'`](\w+)["'`]\s*\]|\.(\w+))/) || t.match(/^db\.(\w+)/);
            if (m) return m[1] || m[2];
            if (s.index.className && new RegExp(`^${s.index.className}\\b`).test(t)) return own;
            if (/^(this|super)\b/.test(t) && own) return own;
            m = t.match(/^(\w+)/);
            if (m && modelVars[m[1]]) return modelVars[m[1]];
            return null;
        };

        walk(fn.body, (n) => {
            if (n !== fn.body && isFunction(n) && n.type !== "ArrowFunctionExpression") return false;
            if (n.type === "VariableDeclarator" && n.init && n.id.type === "Identifier") {
                const t = textOf(s, n.init).replace(/^await\s+/, "");
                if (/^(this\.models|sequelize\.models|db)\s*[\[.]\s*["'`]?\w+["'`]?\s*\]?$/.test(t)) modelVars[n.id.name] = tableOfText(t);
                else if (READS.test(t)) { const tb = tableOfText(t); if (tb) rowVars[n.id.name] = tb; }
                if (n.init.type === "ObjectExpression") objVars[n.id.name] = n.init;
            }
        });
        // An object that is changed later (x = Object.assign(x, ...), x.k = ...) is not fully known.
        const changedObjs = new Set();
        walk(fn.body, (n) => {
            if (n.type === "CallExpression" && /^Object\.assign$/.test(textOf(s, n.callee)) && n.arguments[0]?.type === "Identifier") changedObjs.add(n.arguments[0].name);
            if (n.type === "AssignmentExpression" && n.left.type === "MemberExpression" && n.left.object.type === "Identifier") changedObjs.add(n.left.object.name);
        });

        const columnsWritten = (method, arg) => {
            if (method === "deleteById") return {deleted: "yes", deletedAt: "set"};
            if (["destroyById", "destroy"].includes(method)) return {"(row)": "removed"};
            let obj = arg;
            const changed = obj?.type === "Identifier" && changedObjs.has(obj.name);
            if (obj?.type === "Identifier" && objVars[obj.name]) obj = objVars[obj.name];
            if (!obj || obj.type !== "ObjectExpression") return null; // the code does not say which columns
            const cols = {};
            let open = false;
            for (const p of obj.properties) {
                if (p.type === "SpreadElement") { open = true; continue; }
                const k = p.key?.name ?? p.key?.value;
                if (k) cols[k] = p.type === "ObjectProperty" ? valueOf(s, p.value) : "any";
            }
            if (method === "updateById") for (const [when, extra] of Object.entries(metaSideEffects())) if (when in cols) Object.assign(cols, extra);
            if (changed) for (const k of Object.keys(cols)) cols[k] = "any";
            if (open || changed) cols["(more)"] = "any";
            return cols;
        };

        const calls = [];
        walk(fn.body, (n) => {
            if (n !== fn.body && isFunction(n) && n.type !== "ArrowFunctionExpression") return false;
            if (n.type === "CallExpression") calls.push(n);
            // Writes into a row in a hook: session.end = ...
            if (n.type === "AssignmentExpression" && n.left.type === "MemberExpression" && n.left.object.type === "Identifier"
                && rowVars[n.left.object.name] && scope.instanceOf === rowVars[n.left.object.name] && n.left.property.name) {
                onWrite({table: rowVars[n.left.object.name], kind: scope.hookKind ?? "update", method: "set in hook",
                    columns: {[n.left.property.name]: valueOf(s, n.right)}, where: `${s.file}:${n.loc.start.line}`});
            }
            // Checks: the test of an if, a ?:, or a && / || / ! that decides something.
            const test = n.type === "IfStatement" || n.type === "ConditionalExpression" ? n.test : null;
            if (test) {
                walk(test, (m) => {
                    if (m.type === "MemberExpression" && !m.computed && m.property.name) {
                        const base = m.object.type === "Identifier" ? m.object.name : null;
                        const table = base && rowVars[base] ? rowVars[base] : (m.object.type === "ThisExpression" && scope.instanceOf ? scope.instanceOf : null);
                        if (table) onCheck({table, column: m.property.name, where: `${s.file}:${m.loc.start.line}`, code: textOf(s, test)});
                        if (base && scope.instanceOf && identifiers(fn.params[0] ?? {type: "X"}).includes(base)) {
                            onCheck({table: scope.instanceOf, column: m.property.name, where: `${s.file}:${m.loc.start.line}`, code: textOf(s, test)});
                        }
                    }
                });
            }
        });

        for (const call of calls) {
            const callee = call.callee;
            const name = callee.type === "MemberExpression" ? (callee.property.name ?? callee.property.value) : null;
            if (!name) continue;
            const objText = callee.object ? textOf(s, callee.object) : "";
            // A table chosen at runtime: this.models[data.table]
            if (/models\s*\[\s*[^"'`\s]/.test(objText) && WRITES[name]) {
                onDynamic({method: name, where: `${s.file}:${call.loc.start.line}`, code: objText});
                continue;
            }
            // Same file (socket class or model class)
            if (callee.object.type === "ThisExpression" && s.index.methods[name] && !WRITES[name]) {
                visit(s.index.methods[name], {...scope, depth: scope.depth + 1, instanceOf: null, hookKind: null});
                continue;
            }
            // Instance writes: row.update({...}), row.save(), row.destroy()
            if (callee.object.type === "Identifier" && rowVars[callee.object.name] && WRITES[name]) {
                const table = rowVars[callee.object.name];
                const cols = name === "save" ? {"(changed fields)": "any"} : columnsWritten(name, call.arguments[0]);
                onWrite({table, kind: WRITES[name], method: `row.${name}`, columns: cols, where: `${s.file}:${call.loc.start.line}`});
                visitHooks(table, WRITES[name], scope);
                continue;
            }
            const table = tableOfText(objText);
            if (!table) continue;
            const model = load(`db/models/${table}.js`);
            if (!model) continue;
            // Where-filters on reads of this table count as checks on those columns.
            if (READS.test(`${name}(`)) {
                for (const a of call.arguments) walk(a, (m) => {
                    if (m.type === "ObjectProperty" && m.key?.name === "where" && m.value.type === "ObjectExpression") {
                        for (const p of m.value.properties) if (p.key?.name) onCheck({table, column: p.key.name, where: `${s.file}:${call.loc.start.line}`, code: `where ${p.key.name}`});
                    }
                });
            }
            if (WRITES[name]) {
                const arg = name === "updateById" ? call.arguments[1] : call.arguments[0];
                onWrite({table, kind: WRITES[name], method: name, columns: columnsWritten(name, arg), where: `${s.file}:${call.loc.start.line}`});
                visitHooks(table, WRITES[name], scope);
            }
            if (model.index.methods[name] && !(WRITES[name] && model.file === "db/MetaModel.js")) {
                visit(model.index.methods[name], {src: model, table, depth: scope.depth + 1, instanceOf: null, hookKind: null});
            }
        }
    };

    const visitHooks = (table, kind, scope) => {
        const model = load(`db/models/${table}.js`);
        if (!model) return;
        for (const hook of HOOKS[kind]) {
            if (model.index.hooks[hook]) visit(model.index.hooks[hook], {src: model, table, depth: scope.depth + 1, instanceOf: table, hookKind: kind});
        }
    };

    if (start) visitHooks(start.table, start.kind, {depth: 0});
    else visit(handler, {src, table: null, depth: 0, instanceOf: null, hookKind: null});
}

/** What the hooks of a table reach when a row of it is written by a kind of write (for the generic writer). */
function reachHooks(table, kind, callbacks) {
    reach(null, null, callbacks, {table, kind});
}

/** Every event of every socket file: [{socket, event, handler}]. */
function events() {
    const out = [];
    for (const socket of socketNames()) {
        const src = load(`webserver/sockets/${socket}.js`);
        walk(src.ast, (n) => {
            if (n.type === "CallExpression" && n.callee.property?.name === "createSocket" && n.arguments[0]?.type === "StringLiteral") {
                out.push({socket, event: n.arguments[0].value, handler: n.arguments[1]?.property?.name ?? null});
            }
        });
    }
    return out;
}

/**
 * The inputs a handler reads from its first parameter: ["studySessionId", "studySession.id", ...].
 * Follows the parameter into methods of the same file that get it passed on (depth 3).
 */
function inputsOf(socketName, handlerName) {
    const src = load(`webserver/sockets/${socketName}.js`);
    const out = new Set();
    const ARRAY = new Set(["map", "filter", "find", "forEach", "length", "some", "every", "includes", "reduce", "flatMap"]);
    const seen = new Set();
    const visit = (fn, paramIndex, depth) => {
        if (!fn?.params[paramIndex] || depth > 3 || seen.has(`${fn.start}:${paramIndex}`)) return;
        seen.add(`${fn.start}:${paramIndex}`);
        const param = identifiers(fn.params[paramIndex])[0];
        walk(fn.body, (n) => {
            if (n.type === "MemberExpression") {
                const chain = [];
                let m = n;
                while (m.type === "MemberExpression" && !m.computed && m.property.name) { chain.unshift(m.property.name); m = m.object; }
                while (chain.length && ARRAY.has(chain[chain.length - 1])) chain.pop();
                if (m.type === "Identifier" && m.name === param && chain.length) out.add(chain.join("."));
            }
            if (n.type === "CallExpression" && n.callee.type === "MemberExpression" && n.callee.object.type === "ThisExpression") {
                const next = src.index.methods[n.callee.property.name];
                n.arguments.forEach((a, i) => { if (a.type === "Identifier" && a.name === param) visit(next, i, depth + 1); });
            }
        });
    };
    visit(src?.index.methods[handlerName], 0, 0);
    // Keep only the longest paths: "studySession.id" covers "studySession".
    const all = [...out].sort();
    return all.filter((p) => !all.some((q) => q !== p && q.startsWith(`${p}.`)));
}

module.exports = {metaSideEffects, reach, reachHooks, events, inputsOf, columnsOf, parentsOf, models, socketNames, load};
