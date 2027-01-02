"use strict";
/**
 * Reads the CARE backend code. Finds, for every socket event, the database writes it can reach and the
 * checks it makes. No CARE rule is written here: only how JavaScript and Sequelize calls look.
 * Anything it cannot follow is reported through onGap, never dropped silently.
 *
 * Same input, same output: no dates, no random values, a fixed order.
 */
const fs = require("node:fs");
const path = require("node:path");
const {parse} = require("@babel/parser");

// STATES_ROOT lets the unit test read small example files instead of CARE.
const BACKEND = process.env.STATES_ROOT || path.join(__dirname, "../../../..");
// Deep enough that raising it finds nothing more in CARE (checked 1 Jan 2027: 12 and 20 give the same).
const MAX_DEPTH = 12;

// Calls that write rows, and the kind of write (which hooks run).
const WRITES = {
    add: ["create"], create: ["create"], bulkCreate: ["create"], upsertData: ["create", "update"], upsert: ["create", "update"],
    updateById: ["update"], update: ["update"], save: ["update"], increment: ["update"], decrement: ["update"],
    deleteById: ["update"], destroyById: ["destroy"], destroy: ["destroy"],
};
const HOOKS = {
    create: ["beforeCreate", "afterCreate", "beforeBulkCreate", "afterBulkCreate"],
    update: ["beforeUpdate", "afterUpdate", "beforeBulkUpdate", "afterBulkUpdate"],
    destroy: ["beforeDestroy", "afterDestroy", "beforeBulkDestroy", "afterBulkDestroy"],
};
// Calls that read rows. A variable assigned from one of them holds a row (or rows) of that table.
const READS = /\b(getById|getByHash|getByKey|getAllByKey|getAllByKeyValues|findOne|findByPk|findAll|findActiveByIds|getAll)\s*\(/;
// Objects whose .add/.update/.save are not database writes.
const NOT_DB = /^(new (Set|Map|WeakSet|WeakMap)\b|\[|crypto\b|req\.session|socket\.request\.session|this\.socket\b)/;

const SKIP_KEYS = new Set(["loc", "start", "end", "type", "leadingComments", "trailingComments", "innerComments", "extra"]);
const children = (node) => Object.entries(node).filter(([k]) => !SKIP_KEYS.has(k))
    .flatMap(([, v]) => (Array.isArray(v) ? v : [v])).filter((v) => v && typeof v.type === "string");
const walk = (node, fn) => { if (fn(node) === false) return; children(node).forEach((c) => walk(c, fn)); };
const identifiers = (node) => { const r = []; if (node) walk(node, (n) => { if (n.type === "Identifier") r.push(n.name); }); return r; };
const clean = (text) => text.replace(/\s+/g, " ").trim();
const keyName = (p) => p?.key?.name ?? p?.key?.value;
// Own keys only: WRITES["toString"] must not find Object.prototype.toString.
const has = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k);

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

/** Class methods by name, hooks in the model's init options (inline or by name), and the class name. */
function indexFile(ast) {
    const methods = {};
    const hooks = {};
    const functions = {};
    let className = null;
    const imports = {}; // local name -> {from: "relative path", name: exported name or null for the whole module}
    const exported = {}; // exported name -> function node
    walk(ast, (n) => {
        if (n.type === "ClassDeclaration" && n.id) className = className ?? n.id.name;
        if (n.type === "ClassMethod" && n.key.type === "Identifier") methods[n.key.name] = methods[n.key.name] ?? n;
        if (n.type === "FunctionDeclaration" && n.id) functions[n.id.name] = n;
        if (n.type === "VariableDeclarator" && n.id.type === "Identifier" && n.init && /Function/.test(n.init.type)) functions[n.id.name] = n.init;
        // const x = require("./x.js");  const {a, b: c} = require("./x.js");
        if (n.type === "VariableDeclarator" && n.init?.type === "CallExpression" && n.init.callee.name === "require"
            && n.init.arguments[0]?.type === "StringLiteral" && n.init.arguments[0].value.startsWith(".")) {
            const from = n.init.arguments[0].value;
            if (n.id.type === "Identifier") imports[n.id.name] = {from, name: null};
            if (n.id.type === "ObjectPattern") for (const p of n.id.properties) if (p.value?.type === "Identifier") imports[p.value.name] = {from, name: keyName(p)};
        }
    });
    const isModuleExports = (m) => m?.type === "MemberExpression" && m.object.type === "Identifier" && m.object.name === "module" && m.property.name === "exports";
    const fnOf = (v) => (v?.type === "Identifier" ? functions[v.name] : v && /Function/.test(v.type) ? v : null);
    walk(ast, (n) => {
        if (n.type !== "AssignmentExpression" || n.left.type !== "MemberExpression") return;
        // module.exports = {a, b: c, d() {}}
        if (isModuleExports(n.left) && n.right.type === "ObjectExpression") {
            for (const p of n.right.properties) {
                const k = keyName(p);
                if (k) exported[k] = p.type === "ObjectMethod" ? p : fnOf(p.value);
            }
        }
        // module.exports.a = ... / exports.a = ...
        const obj = n.left.object;
        if ((isModuleExports(obj) || (obj.type === "Identifier" && obj.name === "exports")) && n.left.property.name && fnOf(n.right)) {
            exported[n.left.property.name] = fnOf(n.right);
        }
    });
    walk(ast, (n) => {
        if (n.type === "ObjectProperty" && keyName(n) === "hooks" && n.value.type === "ObjectExpression") {
            for (const p of n.value.properties) {
                const name = keyName(p);
                if (!name) continue;
                if (p.type === "ObjectMethod") hooks[name] = p;
                else if (p.value && /Function/.test(p.value.type)) hooks[name] = p.value;
                else if (p.value?.type === "Identifier" && functions[p.value.name]) hooks[name] = functions[p.value.name];
            }
        }
    });
    return {methods, hooks, className, functions, imports, exported};
}

const models = () => fs.readdirSync(path.join(BACKEND, "db/models")).filter((f) => f.endsWith(".js")).map((f) => f.slice(0, -3)).sort();
const socketNames = () => fs.readdirSync(path.join(BACKEND, "webserver/sockets")).filter((f) => f.endsWith(".js")).map((f) => f.slice(0, -3)).sort();

/** The function a call to an imported or local helper reaches: {src, fn} or null. */
function helperOf(s, localName, member = null) {
    const imp = s.index.imports[localName];
    if (!imp) {
        if (!member && s.index.functions[localName]) return {src: s, fn: s.index.functions[localName]};
        return null;
    }
    let rel = path.join(path.dirname(s.file), imp.from);
    if (!rel.endsWith(".js")) rel = fs.existsSync(path.join(BACKEND, `${rel}.js`)) ? `${rel}.js` : path.join(rel, "index.js");
    const target = load(rel);
    if (!target) return null;
    const name = imp.name ?? member;
    if (!name) return null;
    const fn = target.index.exported[name] ?? target.index.functions[name] ?? target.index.methods[name];
    return fn ? {src: target, fn} : null;
}

/** Socket files by class name, for this.getSocket("DocumentSocket"). */
let byClass = null;
function socketByClass(name) {
    if (!byClass) {
        byClass = {};
        for (const s of socketNames()) { const src = load(`webserver/sockets/${s}.js`); if (src?.index.className) byClass[src.index.className] = src; }
    }
    return byClass[name] ?? null;
}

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
                cols[keyName(p)] = m ? m[1] : "UNKNOWN";
            }
        }
    });
    return cols;
}

/**
 * Allowed values of text columns, as the model declares them: DataTypes.ENUM("a", "b") or
 * validate: {isIn: [["a", "b"]]} (also through a const array in the same file). {status: ["recording", ...]}.
 */
function allowedValuesOf(table) {
    const src = load(`db/models/${table}.js`);
    const out = {};
    if (!src) return out;
    const consts = {};
    const strings = (node) => (node?.type === "ArrayExpression" && node.elements.every((e) => e?.type === "StringLiteral")
        ? node.elements.map((e) => e.value) : null);
    walk(src.ast, (n) => {
        if (n.type === "VariableDeclarator" && n.id.type === "Identifier" && strings(n.init)) consts[n.id.name] = strings(n.init);
    });
    const listOf = (node) => strings(node) ?? (node?.type === "Identifier" ? consts[node.name] ?? null : null);
    walk(src.ast, (n) => {
        if (n.type === "CallExpression" && n.callee.type === "MemberExpression" && n.callee.property.name === "init"
            && n.arguments[0]?.type === "ObjectExpression") {
            for (const p of n.arguments[0].properties) {
                if (p.type !== "ObjectProperty") continue;
                const col = keyName(p);
                walk(p.value, (m) => {
                    // DataTypes.ENUM("a", "b")
                    if (m.type === "CallExpression" && m.callee.type === "MemberExpression" && m.callee.property.name === "ENUM"
                        && m.arguments.length && m.arguments.every((a) => a.type === "StringLiteral")) out[col] = m.arguments.map((a) => a.value);
                    // isIn: [LIST] or isIn: [["a", "b"]]
                    if (m.type === "ObjectProperty" && keyName(m) === "isIn" && m.value.type === "ArrayExpression") {
                        const list = listOf(m.value.elements[0]);
                        if (list) out[col] = list;
                    }
                });
            }
            return false;
        }
    });
    return out;
}

let constantsCache = null;
/**
 * Named constants of the model files: const docTypes = Object.freeze({DOC_TYPE_PDF: 0, ...}) gives
 * "docTypes.DOC_TYPE_PDF" -> {value: 0, name: "DOC_TYPE_PDF"}. Used when a check compares a column with
 * Document.docTypes.DOC_TYPE_PDF or this.models["document"].docTypes.DOC_TYPE_PDF.
 */
function constants() {
    if (constantsCache) return constantsCache;
    constantsCache = {};
    for (const t of models()) {
        const src = load(`db/models/${t}.js`);
        if (!src) continue;
        walk(src.ast, (n) => {
            if (n.type !== "VariableDeclarator" || n.id.type !== "Identifier") return;
            let obj = n.init;
            if (obj?.type === "CallExpression" && /Object\.freeze$/.test(textOf(src, obj.callee))) obj = obj.arguments[0];
            if (obj?.type !== "ObjectExpression") return;
            for (const p of obj.properties) {
                if (p.type === "ObjectProperty" && (p.value.type === "NumericLiteral" || p.value.type === "StringLiteral")) {
                    constantsCache[`${n.id.name}.${keyName(p)}`] = {value: p.value.value, name: keyName(p)};
                }
            }
        });
    }
    return constantsCache;
}

/** The value of a named model constant (X.docTypes.DOC_TYPE_PDF), as {value, name}, or undefined. */
function constantOf(node) {
    if (node?.type !== "MemberExpression" || node.computed) return undefined;
    const obj = node.object.type === "MemberExpression" && !node.object.computed ? node.object.property.name
        : node.object.type === "Identifier" ? node.object.name : null;
    return obj ? constants()[`${obj}.${node.property.name}`] : undefined;
}

/**
 * State kept in a variable of a module (not on the server object): top-level variables of the socket files,
 * models and server files that the code changes (.set, .add, .push, .delete, x.y = ..., x[...] = ..., or a
 * new value for a let). The explorer cannot watch these, so the report lists them.
 * @returns {Array<{where: string, name: string}>}
 */
function moduleMemory() {
    const files = [...socketNames().map((n) => `webserver/sockets/${n}.js`), ...models().map((t) => `db/models/${t}.js`),
        "webserver/Server.js", "webserver/Socket.js", "db/MetaModel.js"];
    const out = [];
    for (const file of files) {
        const src = load(file);
        if (!src) continue;
        const top = [];
        for (const st of src.ast.program.body) {
            if (st.type !== "VariableDeclaration") continue;
            for (const d of st.declarations) if (d.id.type === "Identifier") top.push({name: d.id.name, kind: st.kind, line: d.loc.start.line});
        }
        for (const v of top) {
            let changed = false;
            walk(src.ast, (n) => {
                if (changed) return false;
                if (n.type === "CallExpression" && n.callee.type === "MemberExpression" && n.callee.object.type === "Identifier"
                    && n.callee.object.name === v.name && /^(set|add|push|delete|clear|splice|pop|shift|unshift)$/.test(n.callee.property.name ?? "")) changed = true;
                if (n.type === "AssignmentExpression") {
                    const l = n.left;
                    if (l.type === "MemberExpression" && l.object.type === "Identifier" && l.object.name === v.name) changed = true;
                    if (l.type === "Identifier" && l.name === v.name && v.kind === "let") changed = true;
                }
                if (n.type === "UpdateExpression" && n.argument.type === "Identifier" && n.argument.name === v.name) changed = true;
            });
            if (changed) out.push({where: `${file}:${v.line}`, name: v.name});
        }
    }
    return out;
}

/** The source text of a handler method of a socket file ("" if not found). */
function handlerText(socketName, handlerName) {
    const src = load(`webserver/sockets/${socketName}.js`);
    let out = "";
    if (!src) return out;
    walk(src.ast, (n) => {
        if (out) return false;
        if ((n.type === "ClassMethod" || n.type === "ObjectMethod") && keyName(n) === handlerName) { out = src.text.slice(n.start, n.end); return false; }
    });
    return out;
}

/** Parent tables of a model from its static autoTable.parentTables: [{table, by}]. */
function parentsOf(table) {
    const src = load(`db/models/${table}.js`);
    const out = [];
    if (!src) return out;
    walk(src.ast, (n) => {
        if (n.type === "ClassProperty" && keyName(n) === "autoTable" && n.value?.type === "ObjectExpression") {
            const parents = n.value.properties.find((p) => keyName(p) === "parentTables");
            for (const el of parents?.value?.elements ?? []) {
                const get = (k) => el.properties?.find((p) => keyName(p) === k)?.value?.value;
                if (get("table")) out.push({table: get("table"), by: get("by")});
            }
        }
    });
    return out;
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
 * Columns that MetaModel writes by itself, read from its code:
 * `if (data.deleted) { data.deletedAt = Date.now(); }` in updateById -> {deleted: {deletedAt: "set"}},
 * and deleteById's own updateById(id, {deleted: true}) -> {deleted: "yes", ...}.
 */
let meta = null;
function metaModel() {
    if (meta) return meta;
    meta = {sideEffects: {}, deleteWrites: null, forceDestroys: false};
    const src = load("db/MetaModel.js");
    const update = src?.index.methods.updateById;
    if (update) {
        const param = identifiers(update.params[1])[0];
        walk(update.body, (n) => {
            if (n.type !== "IfStatement" || n.test.type !== "MemberExpression" || n.test.object.name !== param) return;
            const when = n.test.property.name;
            walk(n.consequent, (m) => {
                if (m.type === "AssignmentExpression" && m.left.type === "MemberExpression" && m.left.object.name === param) {
                    (meta.sideEffects[when] = meta.sideEffects[when] ?? {})[m.left.property.name] = valueOf(src, m.right);
                }
            });
        });
    }
    const del = src?.index.methods.deleteById;
    if (del) {
        walk(del.body, (n) => {
            if (n.type === "CallExpression" && n.callee.property?.name === "updateById" && n.arguments[1]?.type === "ObjectExpression") {
                const cols = {};
                for (const p of n.arguments[1].properties) if (keyName(p)) cols[keyName(p)] = valueOf(src, p.value);
                meta.deleteWrites = withSideEffects(cols);
            }
            if (n.type === "CallExpression" && n.callee.property?.name === "destroyById") meta.forceDestroys = true;
        });
    }
    return meta;
}
function withSideEffects(cols) {
    const out = {...cols};
    for (const [when, extra] of Object.entries(metaModel().sideEffects)) {
        // `if (data.deleted)` runs only for a value that is not "no" or "empty".
        if (when in out && out[when] !== "no" && out[when] !== "empty") Object.assign(out, extra);
    }
    return out;
}

/**
 * Walks every function reachable from one socket event (or from the hooks of one table).
 * callbacks: onWrite({table, kind, method, columns, where}), onCheck({table, column, where}),
 * onDynamic({method, kinds, where}), onGap({what, where}).
 */
function reach(socketName, handlerName, callbacks, start = null) {
    const {onWrite, onCheck, onDynamic, onGap = () => {}} = callbacks;
    const src = socketName ? load(`webserver/sockets/${socketName}.js`) : null;
    const handler = src?.index.methods[handlerName];
    if (!handler && !start) {
        if (socketName) onGap({what: `handler ${handlerName} of ${socketName} not found`, where: `webserver/sockets/${socketName}.js`});
        return;
    }
    const base = load("webserver/Socket.js");
    const metaSrc = load("db/MetaModel.js");
    const depthOf = new Map(); // function -> smallest depth it was walked at

    const visit = (fn, scope) => {
        const key = `${scope.src.file}:${fn.start}:${scope.table ?? ""}:${scope.hookKind ?? ""}:${JSON.stringify(scope.paramRows ?? {})}:${scope.instanceOf ?? ""}`;
        if (scope.depth > MAX_DEPTH) { onGap({what: "depth limit reached, not followed further", where: `${scope.src.file}:${fn.loc.start.line}`}); return; }
        if (depthOf.has(key) && depthOf.get(key) <= scope.depth) return;
        depthOf.set(key, scope.depth);
        const {src: s, table: own} = scope;

        const modelVars = Object.create(null); // variable -> table (the model itself)
        const rowVars = Object.create(null); // variable -> table (a row or a list of rows)
        const objVars = Object.create(null); // variable -> object literal
        const notDb = new Set();
        if (scope.instanceOf) identifiers(fn.params[0]).forEach((n) => { rowVars[n] = scope.instanceOf; });
        for (const [i, table] of Object.entries(scope.paramRows ?? {})) identifiers(fn.params[i]).forEach((n) => { rowVars[n] = table; });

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

        const rowOfNode = (node) => {
            if (!node) return null;
            if (node.type === "Identifier") return rowVars[node.name] ?? null;
            if (node.type === "AwaitExpression") return rowOfNode(node.argument);
            // rows[0], rows[i]
            if (node.type === "MemberExpression" && node.computed) return rowOfNode(node.object);
            return null;
        };
        for (let pass = 0; pass < 2; pass++) walk(fn.body, (n) => {
            if (n.type === "VariableDeclarator" && n.init && n.id.type === "Identifier") {
                // Aliases: const row = session; const first = rows[0]; const M = Model;
                const aliasRow = rowOfNode(n.init);
                if (aliasRow) rowVars[n.id.name] = aliasRow;
                if (n.init.type === "Identifier" && modelVars[n.init.name]) modelVars[n.id.name] = modelVars[n.init.name];
                const t = textOf(s, n.init).replace(/^await\s+/, "");
                if (/^((this|\w+)\.)*(models|db)\s*[\[.]\s*["'`]?\w+["'`]?\s*\]?$/.test(t) && tableOfText(t)) modelVars[n.id.name] = tableOfText(t);
                else if (READS.test(t)) { const tb = tableOfText(t); if (tb) rowVars[n.id.name] = tb; }
                if (NOT_DB.test(t)) notDb.add(n.id.name);
                if (n.init.type === "ObjectExpression") objVars[n.id.name] = n.init;
            }
            // for (const row of rows) / rows.filter((row) => ...)
            if ((n.type === "ForOfStatement") && n.left.declarations && n.right.type === "Identifier" && rowVars[n.right.name]) {
                identifiers(n.left.declarations[0].id).forEach((name) => { rowVars[name] = rowVars[n.right.name]; });
            }
            if (n.type === "CallExpression" && n.callee.type === "MemberExpression" && n.callee.object.type === "Identifier"
                && rowVars[n.callee.object.name] && /^(filter|find|some|every|map|forEach|flatMap|reduce)$/.test(n.callee.property.name ?? "")) {
                const cb = n.arguments[0];
                if (cb && /Function/.test(cb.type)) identifiers(cb.params[n.callee.property.name === "reduce" ? 1 : 0]).forEach((name) => { rowVars[name] = rowVars[n.callee.object.name]; });
            }
        });
        const changedObjs = new Set();
        walk(fn.body, (n) => {
            if (n.type === "CallExpression" && /^Object\.assign$/.test(textOf(s, n.callee)) && n.arguments[0]?.type === "Identifier") changedObjs.add(n.arguments[0].name);
            if (n.type === "AssignmentExpression" && n.left.type === "MemberExpression" && n.left.object.type === "Identifier") changedObjs.add(n.left.object.name);
        });

        const columnsOfArg = (arg, method) => {
            let obj = arg;
            const changed = obj?.type === "Identifier" && changedObjs.has(obj.name);
            if (obj?.type === "Identifier" && objVars[obj.name]) obj = objVars[obj.name];
            if (method === "increment" || method === "decrement") {
                if (obj?.type === "StringLiteral") return {[obj.value]: "any"};
                if (obj?.type === "ArrayExpression") return Object.fromEntries(obj.elements.filter((e) => e?.type === "StringLiteral").map((e) => [e.value, "any"]));
            }
            if (!obj || obj.type !== "ObjectExpression") return null; // the code does not say which columns
            const cols = {};
            let open = false;
            for (const p of obj.properties) {
                if (p.type === "SpreadElement" || (p.computed && p.key.type !== "StringLiteral")) { open = true; continue; }
                const k = keyName(p);
                if (k) cols[k] = p.type === "ObjectProperty" ? valueOf(s, p.value) : "any";
            }
            if (changed) for (const k of Object.keys(cols)) cols[k] = "any";
            if (open || changed) cols["(more)"] = "any";
            return cols;
        };
        const where = (node) => `${s.file}:${node.loc.start.line}`;
        const write = (table, kind, method, columns, node) => onWrite({table, kind, method, columns, where: where(node)});

        const check = (table, column, node, value) => { if (table && column) onCheck({table, column, where: where(node), ...(value !== undefined ? {value} : {})}); };
        // The text a check compares a column with: row.status === "done", case "done":, {where: {status: "done"}}.
        // The value a check compares with: a text, a number, or a named model constant ({value, name}).
        const literal = (node) => (node?.type === "StringLiteral" || node?.type === "NumericLiteral" ? node.value
            : constantOf(node));
        const calls = [];
        walk(fn.body, (n) => {
            if (n.type === "CallExpression") calls.push(n);
            // Writes into a row: row.end = ..., row.dataValues.end = ...
            if (n.type === "AssignmentExpression" && n.left.type === "MemberExpression") {
                let obj = n.left.object;
                if (obj.type === "MemberExpression" && !obj.computed && obj.property.name === "dataValues") obj = obj.object;
                const col = n.left.computed ? n.left.property.value : n.left.property.name;
                const t = rowOfNode(obj);
                if (!t && obj.type === "MemberExpression" && !obj.computed && col && /^[a-z]\w*$/.test(col) && scope.instanceOf
                    && identifiers(obj).some((id) => rowVars[id])) {
                    onGap({what: `${textOf(s, n.left)} = ...: may write a row through an object`, where: where(n)});
                }
                if (t && col && col !== "dataValues") {
                    write(t, scope.instanceOf === t ? (scope.hookKind ?? "update") : "update",
                        scope.instanceOf === t ? "set in hook" : "set on row", {[col]: valueOf(s, n.right)}, n);
                }
            }
            // Checks: a column of a row read in an if, ?:, while, switch, comparison, && / || / !.
            const tests = [];
            if (n.type === "IfStatement" || n.type === "ConditionalExpression" || n.type === "WhileStatement" || n.type === "DoWhileStatement") tests.push(n.test);
            if (n.type === "SwitchStatement") tests.push(n.discriminant);
            if (n.type === "BinaryExpression" && /^(===|!==|==|!=|<|>|<=|>=)$/.test(n.operator)) tests.push(n);
            if (n.type === "LogicalExpression" || (n.type === "UnaryExpression" && n.operator === "!")) tests.push(n);
            // row.col === "text" (either side): the check and the text it compares with.
            if (n.type === "BinaryExpression" && /^(===|!==|==|!=)$/.test(n.operator)) {
                for (const [a, b] of [[n.left, n.right], [n.right, n.left]]) {
                    if (a.type === "MemberExpression" && !a.computed && literal(b) !== undefined && rowOfNode(a.object)) check(rowOfNode(a.object), a.property.name, n, literal(b));
                }
            }
            if (n.type === "SwitchStatement" && n.discriminant.type === "MemberExpression" && !n.discriminant.computed && rowOfNode(n.discriminant.object)) {
                for (const c of n.cases) if (literal(c.test) !== undefined) check(rowOfNode(n.discriminant.object), n.discriminant.property.name, c, literal(c.test));
            }
            for (const t of tests) walk(t, (m) => {
                if (m.type === "MemberExpression" && !m.computed && m.property.name) {
                    const baseNode = m.object.type === "MemberExpression" && !m.object.computed && /^_?previousDataValues$|^dataValues$/.test(m.object.property.name ?? "") ? m.object.object : m.object;
                    const t = rowOfNode(baseNode);
                    if (t && m.property.name !== "_previousDataValues" && m.property.name !== "dataValues") check(t, m.property.name, m);
                }
            });
        });

        for (const call of calls) {
            const callee = call.callee;
            const argRowsOf = () => { const r = {}; call.arguments.forEach((a, i) => { const t = rowOfNode(a); if (t) r[i] = t; }); return r; };
            // Helper functions: local, or imported with require()
            if (callee.type === "Identifier") {
                const h = helperOf(s, callee.name);
                // A function defined inside this one was already walked with it (and its variables).
                const inside = h && h.src === s && h.fn.start >= fn.start && h.fn.end <= fn.end;
                if (h && !inside) visit(h.fn, {src: h.src, table: null, depth: scope.depth + 1, instanceOf: null, hookKind: null, paramRows: argRowsOf()});
                continue;
            }
            if (callee.type !== "MemberExpression") continue;
            if (callee.object.type === "Identifier" && s.index.imports[callee.object.name] && !rowVars[callee.object.name] && !modelVars[callee.object.name]) {
                const h = helperOf(s, callee.object.name, callee.property.name);
                if (h) { visit(h.fn, {src: h.src, table: null, depth: scope.depth + 1, instanceOf: null, hookKind: null, paramRows: argRowsOf()}); continue; }
            }
            const name = callee.computed ? callee.property.value : callee.property.name;
            if (!name) continue;
            const objText = textOf(s, callee.object);
            const argRows = argRowsOf();

            // A table chosen at runtime: this.models[data.table]
            if (/models\s*\[\s*[^"'`\s]/.test(objText) && (has(WRITES, name) && WRITES[name])) {
                onDynamic({method: name, kinds: WRITES[name], where: where(call)});
                onGap({what: `${objText}.${name}(...): table chosen at runtime`, where: where(call)});
                continue;
            }
            // super.method(...) in a model: MetaModel's method.
            if (callee.object.type === "Super" && own && !(has(WRITES, name) && WRITES[name]) && metaSrc && has(metaSrc.index.methods, name)) {
                visit(metaSrc.index.methods[name], {src: metaSrc, table: own, depth: scope.depth + 1, instanceOf: null, hookKind: null, paramRows: argRows});
                continue;
            }
            // this.getSocket("DocumentSocket").method(...); a name that is not a plain string is a gap.
            if (/^this\.getSocket\(/.test(objText) && !/^this\.getSocket\(\s*["'`]\w+["'`]\s*\)$/.test(objText)) {
                onGap({what: `${objText}.${name}(...): socket name not known`, where: where(call)});
                continue;
            }
            const other = objText.match(/^this\.getSocket\(\s*["'`](\w+)["'`]\s*\)$/);
            if (other) {
                const target = socketByClass(other[1]);
                if ((target && has(target.index.methods, name) && target.index.methods[name])) visit(target.index.methods[name], {src: target, table: null, depth: scope.depth + 1, paramRows: argRows});
                else onGap({what: `call into socket ${other[1]}.${name} not found`, where: where(call)});
                continue;
            }
            // Same file, or the base class Socket.js for socket files
            if (callee.object.type === "ThisExpression" && !(has(WRITES, name) && WRITES[name])) {
                if ((has(s.index.methods, name) && s.index.methods[name])) { visit((has(s.index.methods, name) && s.index.methods[name]), {...scope, depth: scope.depth + 1, instanceOf: null, hookKind: null, paramRows: argRows}); continue; }
                if (!own && (base && has(base.index.methods, name) && base.index.methods[name])) { visit(base.index.methods[name], {src: base, table: null, depth: scope.depth + 1, paramRows: argRows}); continue; }
                if (!own) continue;
            }
            // Row writes: row.update({...}), row.save(), row.destroy(), row.setDataValue("end", ...), row.increment("x")
            if (rowOfNode(callee.object)) {
                const table = rowOfNode(callee.object);
                if (name === "setDataValue" && call.arguments[0]?.type === "StringLiteral") {
                    write(table, scope.instanceOf === table ? (scope.hookKind ?? "update") : "update", "row.setDataValue", {[call.arguments[0].value]: valueOf(s, call.arguments[1])}, call);
                    continue;
                }
                if ((has(WRITES, name) && WRITES[name])) {
                    const cols = name === "save" ? {"(changed fields)": "any"} : ["destroy"].includes(name) ? {"(row)": "removed"} : columnsOfArg(call.arguments[0], name);
                    for (const kind of WRITES[name]) { write(table, kind, `row.${name}`, cols, call); visitHooks(table, kind, scope); }
                    continue;
                }
            }
            const table = tableOfText(objText);
            if (!table) {
                if ((has(WRITES, name) && WRITES[name]) && !NOT_DB.test(objText) && !(callee.object.type === "Identifier" && notDb.has(callee.object.name))) {
                    onGap({what: `${objText}.${name}(...) may write a table that is not known`, where: where(call)});
                }
                continue;
            }
            const model = load(`db/models/${table}.js`);
            if (!model) continue;
            // Where-filters and key lookups on reads of this table count as checks on those columns.
            if (READS.test(`${name}(`)) {
                if (/^getAllByKey|^getByKey/.test(name) && call.arguments[0]?.type === "StringLiteral") check(table, call.arguments[0].value, call, literal(call.arguments[1]));
                for (const a of call.arguments) {
                    const obj = a.type === "Identifier" && objVars[a.name] ? objVars[a.name] : a;
                    walk(obj, (m) => {
                        if (m.type === "ObjectProperty" && keyName(m) === "where") {
                            const w = m.value.type === "Identifier" && objVars[m.value.name] ? objVars[m.value.name] : m.value;
                            if (w.type === "ObjectExpression") for (const p of w.properties) if (keyName(p) && !p.computed) check(table, keyName(p), call, literal(p.value));
                        }
                    });
                }
            }
            if ((has(WRITES, name) && WRITES[name])) {
                if (name === "deleteById") {
                    const opts = call.arguments[1];
                    const force = opts?.type === "ObjectExpression" ? opts.properties.find((p) => keyName(p) === "force") : null;
                    const soft = !force || force.value?.type !== "BooleanLiteral" || force.value.value === false;
                    const hard = force && !(force.value?.type === "BooleanLiteral" && force.value.value === false);
                    if (soft) { write(table, "update", "deleteById", metaModel().deleteWrites ?? null, call); visitHooks(table, "update", scope); }
                    if (hard && metaModel().forceDestroys) { write(table, "destroy", "deleteById (force)", {"(row)": "removed"}, call); visitHooks(table, "destroy", scope); }
                } else {
                    const arg = name === "updateById" ? call.arguments[1] : call.arguments[0];
                    let cols = ["destroy", "destroyById"].includes(name) ? {"(row)": "removed"} : columnsOfArg(arg, name);
                    if (name === "updateById" && cols) cols = withSideEffects(cols);
                    for (const kind of WRITES[name]) { write(table, kind, name, cols, call); visitHooks(table, kind, scope); }
                }
            }
            // Model methods: the model's own, or read methods it inherits from MetaModel.
            if ((has(model.index.methods, name) && model.index.methods[name]) && !(has(WRITES, name) && WRITES[name])) {
                visit((has(model.index.methods, name) && model.index.methods[name]), {src: model, table, depth: scope.depth + 1, instanceOf: null, hookKind: null, paramRows: argRows});
            } else if (!(has(WRITES, name) && WRITES[name]) && (metaSrc && has(metaSrc.index.methods, name) && metaSrc.index.methods[name])) {
                visit(metaSrc.index.methods[name], {src: metaSrc, table, depth: scope.depth + 1, instanceOf: null, hookKind: null, paramRows: argRows});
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
 * Understands data.x, data["x"], and const {x, y: {z}} = data. Follows the parameter into methods of the
 * same file that get it passed on (depth 3).
 */
function inputsOf(socketName, handlerName) {
    const src = load(`webserver/sockets/${socketName}.js`);
    const out = new Set();
    const ARRAY = new Set(["map", "filter", "find", "forEach", "length", "some", "every", "includes", "reduce", "flatMap"]);
    const seen = new Set();
    const fromPattern = (pattern, prefix) => {
        if (pattern.type !== "ObjectPattern") return;
        for (const p of pattern.properties) {
            if (p.type === "RestElement") { out.add(`${prefix}(rest)`); continue; }
            const k = keyName(p);
            if (!k) continue;
            const v = p.value.type === "AssignmentPattern" ? p.value.left : p.value;
            if (v.type === "ObjectPattern") fromPattern(v, `${prefix}${k}.`);
            else out.add(`${prefix}${k}`);
        }
    };
    const visit = (fn, paramIndex, depth) => {
        if (!fn?.params[paramIndex] || depth > 3 || seen.has(`${fn.start}:${paramIndex}`)) return;
        seen.add(`${fn.start}:${paramIndex}`);
        const p = fn.params[paramIndex];
        let param = p.type === "ObjectPattern" ? null : identifiers(p)[0];
        if (p.type === "ObjectPattern") {
            fromPattern(p, "");
            out.delete("(rest)");
            const rest = p.properties.find((q) => q.type === "RestElement" && q.argument.type === "Identifier");
            if (!rest) return;
            param = rest.argument.name; // {a, ...rest}: rest.x is the input x
        }
        walk(fn.body, (n) => {
            if (n.type === "MemberExpression" || n.type === "OptionalMemberExpression") {
                const chain = [];
                let m = n;
                while ((m.type === "MemberExpression" || m.type === "OptionalMemberExpression") && (m.computed ? m.property.type === "StringLiteral" : m.property.name)) {
                    chain.unshift(m.computed ? m.property.value : m.property.name); m = m.object;
                }
                while (chain.length && ARRAY.has(chain[chain.length - 1])) chain.pop();
                if (m.type === "Identifier" && m.name === param && chain.length) out.add(chain.join("."));
            }
            if (n.type === "VariableDeclarator" && n.init?.type === "Identifier" && n.init.name === param) fromPattern(n.id, "");
            if (n.type === "CallExpression" && n.callee.type === "MemberExpression" && n.callee.object.type === "ThisExpression") {
                const next = src.index.methods[n.callee.property.name];
                n.arguments.forEach((a, i) => { if (a.type === "Identifier" && a.name === param) visit(next, i, depth + 1); });
            }
        });
    };
    visit(src?.index.methods[handlerName], 0, 0);
    const all = [...out].sort();
    return all.filter((p) => !all.some((q) => q !== p && q.startsWith(`${p}.`)));
}

/**
 * The values a handler compares each input with: data.mode === "reopen", switch (data.kind) { case 2: },
 * ["a", "b"].includes(data.x). Returns {"mode": ["reopen"], ...}. Used to probe inputs that have no name
 * rule with exactly the values the code looks for. Follows the parameter like inputsOf (depth 3).
 */
function inputValuesOf(socketName, handlerName) {
    const src = load(`webserver/sockets/${socketName}.js`);
    const out = {};
    const seen = new Set();
    const literal = (n) => (n && ["StringLiteral", "NumericLiteral", "BooleanLiteral"].includes(n.type) ? n.value : undefined);
    const add = (input, value) => { if (input && value !== undefined) (out[input] = out[input] ?? []).some((v) => v === value) || out[input].push(value); };
    const visit = (fn, paramIndex, depth) => {
        if (!fn?.params[paramIndex] || depth > 3 || seen.has(`${fn.start}:${paramIndex}`)) return;
        seen.add(`${fn.start}:${paramIndex}`);
        const p = fn.params[paramIndex];
        const names = new Map(); // local variable -> input path
        let param = p.type === "Identifier" ? p.name : null;
        // {a, ...rest}: rest.x is the input x.
        if (p.type === "ObjectPattern") for (const q of p.properties) {
            if (q.type === "RestElement" && q.argument.type === "Identifier") param = q.argument.name;
            else if (q.value?.type === "Identifier") names.set(q.value.name, keyName(q));
        }
        const chainOf = (n) => {
            if (n?.type === "Identifier" && names.has(n.name)) return names.get(n.name);
            const chain = [];
            let m = n;
            while ((m?.type === "MemberExpression" || m?.type === "OptionalMemberExpression") && (m.computed ? m.property.type === "StringLiteral" : m.property.name)) {
                chain.unshift(m.computed ? m.property.value : m.property.name); m = m.object;
            }
            return m?.type === "Identifier" && m.name === param && chain.length ? chain.join(".") : null;
        };
        walk(fn.body, (n) => {
            if (n.type === "VariableDeclarator" && n.id.type === "ObjectPattern" && n.init?.type === "Identifier" && n.init.name === param) {
                for (const q of n.id.properties) if (q.value?.type === "Identifier") names.set(q.value.name, keyName(q));
            }
            if (n.type === "BinaryExpression" && /^(===|!==|==|!=)$/.test(n.operator)) {
                add(chainOf(n.left), literal(n.right));
                add(chainOf(n.right), literal(n.left));
            }
            if (n.type === "SwitchStatement") for (const c of n.cases) add(chainOf(n.discriminant), literal(c.test));
            if (n.type === "CallExpression" && n.callee.type === "MemberExpression" && n.callee.property.name === "includes"
                && n.callee.object.type === "ArrayExpression") for (const el of n.callee.object.elements) add(chainOf(n.arguments[0]), literal(el));
            if (n.type === "CallExpression" && n.callee.type === "MemberExpression" && n.callee.object.type === "ThisExpression") {
                const next = src.index.methods[n.callee.property.name];
                n.arguments.forEach((a, i) => { if (a.type === "Identifier" && a.name === param) visit(next, i, depth + 1); });
            }
        });
    };
    visit(src?.index.methods[handlerName], 0, 0);
    for (const k of Object.keys(out)) out[k].sort((a, b) => String(a).localeCompare(String(b)));
    return out;
}

module.exports = {allowedValuesOf, moduleMemory, constants, constantOf, handlerText, inputValuesOf, metaModel, reach, reachHooks, events, inputsOf, columnsOf, parentsOf, models, socketNames, load, MAX_DEPTH};
