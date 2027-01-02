"use strict";
/**
 * Reads the HTTP routes of the backend: server.app.post("/auth/login", ..., async (req, res) => {...}).
 * Gives, per route, the method, the path, and the inputs the handler reads from req.body, req.query and
 * the path parameters, with the values the code compares them with. No CARE rule: only how Express
 * routes look. Same input, same output.
 */
const fs = require("node:fs");
const path = require("node:path");
const {parse} = require("@babel/parser");

const BACKEND = process.env.STATES_ROOT || path.join(__dirname, "../../../..");
const SKIP_KEYS = new Set(["loc", "start", "end", "type", "leadingComments", "trailingComments", "innerComments", "extra"]);
const children = (node) => Object.entries(node).filter(([k]) => !SKIP_KEYS.has(k))
    .flatMap(([, v]) => (Array.isArray(v) ? v : [v])).filter((v) => v && typeof v.type === "string");
const walk = (node, fn) => { fn(node); children(node).forEach((c) => walk(c, fn)); };
const literal = (n) => (n && ["StringLiteral", "NumericLiteral", "BooleanLiteral"].includes(n.type) ? n.value : undefined);
const METHODS = new Set(["get", "post", "put", "patch", "delete"]);

function files(dir) {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))
        .flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith(".js") ? [path.join(dir, e.name)] : []));
}

/** [{method, path, file, inputs: {body: [...], query: [...], params: [...]}, values: {"body.x": [...]}}] */
function routes() {
    const out = [];
    for (const file of files(path.join(BACKEND, "webserver/routes"))) {
        const ast = parse(fs.readFileSync(file, "utf8"), {sourceType: "unambiguous", errorRecovery: true});
        walk(ast, (n) => {
            if (n.type !== "CallExpression" || n.callee.type !== "MemberExpression") return;
            const method = n.callee.property?.name;
            const route = literal(n.arguments[0]);
            if (!METHODS.has(method) || typeof route !== "string" || !/\.app$|^app$/.test(n.callee.object.type === "MemberExpression" ? `x.${n.callee.object.property.name}` : n.callee.object.name ?? "")) return;
            const handler = [...n.arguments].reverse().find((a) => /Function/.test(a.type));
            const inputs = {body: new Set(), query: new Set(), params: new Set((route.match(/:(\w+)/g) ?? []).map((p) => p.slice(1)))};
            const values = {};
            if (handler?.params[0]?.type === "Identifier") {
                const req = handler.params[0].name;
                const whereOf = (m) => {
                    // req.body.x, req.query.x, req.params.x
                    if ((m?.type === "MemberExpression" || m?.type === "OptionalMemberExpression") && !m.computed
                        && (m.object.type === "MemberExpression" || m.object.type === "OptionalMemberExpression")
                        && m.object.object.type === "Identifier" && m.object.object.name === req && ["body", "query", "params"].includes(m.object.property.name)) {
                        return `${m.object.property.name}.${m.property.name}`;
                    }
                    return null;
                };
                walk(handler.body, (m) => {
                    const w = whereOf(m);
                    if (w) inputs[w.split(".")[0]].add(w.split(".")[1]);
                    // const {email, password} = req.body
                    if (m.type === "VariableDeclarator" && m.id.type === "ObjectPattern" && m.init?.type === "MemberExpression"
                        && m.init.object.type === "Identifier" && m.init.object.name === req && ["body", "query", "params"].includes(m.init.property.name)) {
                        for (const p of m.id.properties) if (p.key?.name) inputs[m.init.property.name].add(p.key.name);
                    }
                    if (m.type === "BinaryExpression" && /^(===|!==|==|!=)$/.test(m.operator)) {
                        for (const [a, b] of [[m.left, m.right], [m.right, m.left]]) {
                            const w2 = whereOf(a);
                            const lit = literal(b);
                            if (w2 && lit !== undefined) (values[w2] = values[w2] ?? []).includes(lit) || values[w2].push(lit);
                        }
                    }
                });
            }
            out.push({
                method: method.toUpperCase(), path: route, file: path.relative(BACKEND, file), line: n.loc.start.line,
                inputs: Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, [...v].sort()])),
                values: Object.fromEntries(Object.entries(values).sort(([a], [b]) => a.localeCompare(b))),
            });
        });
    }
    return out.sort((a, b) => `${a.path} ${a.method}`.localeCompare(`${b.path} ${b.method}`));
}

module.exports = {routes};
