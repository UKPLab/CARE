"use strict";
/**
 * Reads how the frontend sends socket events: this.$socket.emit("studySessionStart", {studyId: ..., mode: "x"}).
 * Gives, per event, the input names the frontend sends and the fixed values it sends with them, so that
 * the explorer sends what the app really sends. No CARE rule: only how emit calls look.
 * Same input, same output.
 */
const fs = require("node:fs");
const path = require("node:path");
const {parse} = require("@babel/parser");

const FRONTEND = process.env.STATES_FRONTEND || path.join(__dirname, "../../../../../frontend/src");
const SKIP_KEYS = new Set(["loc", "start", "end", "type", "leadingComments", "trailingComments", "innerComments", "extra"]);
const children = (node) => Object.entries(node).filter(([k]) => !SKIP_KEYS.has(k))
    .flatMap(([, v]) => (Array.isArray(v) ? v : [v])).filter((v) => v && typeof v.type === "string");
const walk = (node, fn) => { fn(node); children(node).forEach((c) => walk(c, fn)); };
const keyName = (p) => p?.key?.name ?? p?.key?.value;
const literal = (n) => (n && ["StringLiteral", "NumericLiteral", "BooleanLiteral"].includes(n.type) ? n.value : undefined);

function files(dir) {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name)).flatMap((e) => {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) return e.name === "node_modules" ? [] : files(p);
        return /\.(vue|js|ts)$/.test(e.name) ? [p] : [];
    });
}

/** The script parts of a file: a .vue file's <script> blocks, or the whole file. */
function scripts(file) {
    const text = fs.readFileSync(file, "utf8");
    if (!file.endsWith(".vue")) return [text];
    return [...text.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
}

let cache = null;
/** {event: {inputs: ["studyId", "data.id", ...], values: {"mode": ["x"], ...}, places: n}} */
function frontendInputs() {
    if (cache) return cache;
    const out = {};
    const addObject = (entry, obj, prefix) => {
        for (const p of obj.properties) {
            if (p.type === "SpreadElement") continue;
            const k = keyName(p);
            if (!k) continue;
            const name = `${prefix}${k}`;
            const v = p.value;
            if (v?.type === "ObjectExpression" && prefix === "") { addObject(entry, v, `${name}.`); continue; }
            entry.inputs.add(name);
            const lit = literal(v);
            if (lit !== undefined) (entry.values[name] = entry.values[name] ?? new Set()).add(lit);
        }
    };
    for (const file of files(FRONTEND)) {
        for (const code of scripts(file)) {
            let ast;
            try { ast = parse(code, {sourceType: "unambiguous", errorRecovery: true, plugins: ["typescript", "jsx"]}); } catch { continue; }
            walk(ast, (n) => {
                if (n.type !== "CallExpression" || n.callee.type !== "MemberExpression" || n.callee.property?.name !== "emit") return;
                const event = literal(n.arguments[0]);
                if (typeof event !== "string") return;
                const entry = out[event] ?? (out[event] = {inputs: new Set(), values: {}, places: 0});
                entry.places++;
                if (n.arguments[1]?.type === "ObjectExpression") addObject(entry, n.arguments[1], "");
            });
        }
    }
    cache = Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)).map(([e, v]) => [e, {
        inputs: [...v.inputs].sort(),
        values: Object.fromEntries(Object.entries(v.values).sort(([a], [b]) => a.localeCompare(b)).map(([k, set]) => [k, [...set].sort((a, b) => String(a).localeCompare(String(b)))])),
        places: v.places,
    }]));
    return cache;
}

module.exports = {frontendInputs};
