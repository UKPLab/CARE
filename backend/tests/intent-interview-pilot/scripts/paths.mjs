#!/usr/bin/env node
// Path finder (Phase 1). Reads one socket file with the ESLint code path API.
// For every handler registered in init() via createSocket, lists every path
// from start to end: the conditions taken, and what happens on the path
// (writes, access checks, throws, returns, after-commit work).
// No LLM. Output: JSON on stdout.
//
// Usage: node paths.mjs <socket-file.js>

import { Linter } from "eslint";
import fs from "node:fs";
import path from "node:path";

const file = process.argv[2];
if (!file) { console.error("usage: node paths.mjs <socket-file.js>"); process.exit(2); }
const src = fs.readFileSync(file, "utf8");
const text = (n) => src.slice(n.range[0], n.range[1]).replace(/\s+/g, " ");
const line = (n) => n.loc.start.line;

const handlers = {};   // event name -> method name
const methods = {};    // method name -> { paths, line }

// What one node does, if anything worth recording.
function actionOf(node) {
  if (node.type === "ThrowStatement") {
    const a = node.argument;
    const key = a?.arguments?.[0]?.type === "Literal" ? a.arguments[0].value : text(a);
    return { kind: "throw", key, line: line(node) };
  }
  if (node.type === "ReturnStatement") {
    return { kind: "return", value: node.argument ? text(node.argument) : null, line: line(node) };
  }
  if (node.type !== "CallExpression" || node.callee.type !== "MemberExpression") return null;
  const callee = node.callee;
  const name = callee.property.name ?? callee.property.value;
  const obj = callee.object;
  // this.models["t"].method(...)
  if (obj.type === "MemberExpression" && obj.object.type === "MemberExpression" &&
      obj.object.object.type === "ThisExpression" && obj.object.property.name === "models") {
    const table = obj.property.type === "Literal" ? obj.property.value : `<${text(obj.property)}>`;
    const payloadArg = { add: 0, updateById: 1, duplicateStudySession: 1 }[name];
    let fields = null;
    if (payloadArg !== undefined) {
      const p = node.arguments[payloadArg];
      fields = p?.type === "ObjectExpression"
        ? p.properties.map((q) => ({ field: q.key.name ?? q.key.value, value: text(q.value) }))
        : [{ field: "<dynamic>", value: p ? text(p) : "" }];
    }
    const kind = payloadArg !== undefined ? "write" : "read";
    return { kind, table, method: name, fields, line: line(node) };
  }
  // this.helper(...)
  if (obj.type === "ThisExpression") {
    if (["assertWriteAccess", "checkUserAccess", "isAdmin"].includes(name))
      return { kind: "access", call: name, args: node.arguments.map(text), line: line(node) };
    if (["emit", "sendToast"].includes(name))
      return { kind: "emit", call: name, args: node.arguments.map(text), line: line(node) };
    return { kind: "call", call: name, line: line(node) };
  }
  // this.socket.join / leave, options.transaction.afterCommit
  if (name === "join" || name === "leave") return { kind: "room", call: name, args: node.arguments.map(text), line: line(node) };
  if (name === "afterCommit") return { kind: "afterCommit", line: line(node) };
  return null;
}

const rule = {
  create(context) {
    const segNodes = new Map();       // segment id -> nodes entered while it was current
    const current = [];               // stack of arrays of current segments
    const pathsStack = [];
    const ifInfo = [];                // {test, consSegs:Set, altSegs:Set}
    let methodFn = null;

    return {
      onCodePathStart(codePath, node) {
        current.push([]);
        pathsStack.push({ codePath, node });
      },
      onCodePathSegmentStart(seg) { current.at(-1).push(seg); segNodes.set(seg.id, segNodes.get(seg.id) ?? []); },
      onCodePathSegmentEnd(seg) { const c = current.at(-1); c.splice(c.indexOf(seg), 1); },
      "*"(node) {
        for (const s of current.at(-1) ?? []) segNodes.get(s.id).push(node);
        if (node.type === "IfStatement") ifInfo.push({ node });
        // init(): this.createSocket("event", this.method, ...)
        if (node.type === "CallExpression" && node.callee.property?.name === "createSocket") {
          const [ev, fn] = node.arguments;
          if (ev?.type === "Literal" && fn?.type === "MemberExpression") handlers[ev.value] = fn.property.name;
        }
      },
      onCodePathEnd(codePath, node) {
        current.pop(); pathsStack.pop();
        const parent = node.parent;
        if (node.type !== "FunctionExpression" || parent?.type !== "MethodDefinition") return;
        const mname = parent.key.name;
        // which segment holds the first node of each if-branch
        const segOf = (n) => { for (const [id, ns] of segNodes) if (ns.includes(n)) return id; return null; };
        const ifs = ifInfo.filter((i) => i.node.range[0] >= node.range[0] && i.node.range[1] <= node.range[1])
          .map((i) => ({ node: i.node, test: text(i.node.test), line: line(i.node),
            testSeg: segOf(i.node.test), cons: segOf(i.node.consequent), alt: i.node.alternate ? segOf(i.node.alternate) : null }));
        // enumerate paths (each segment at most twice, to pass a loop once)
        const out = [];
        const walk = (seg, trail, seen) => {
          const n = (seen.get(seg.id) ?? 0) + 1;
          if (n > 2) return;
          const s2 = new Map(seen); s2.set(seg.id, n);
          const t2 = [...trail, seg];
          if (seg.nextSegments.length === 0) { out.push(t2); return; }
          for (const nx of seg.nextSegments) walk(nx, t2, s2);
        };
        walk(codePath.initialSegment, [], new Map());
        const seenSig = new Set();
        const paths = [];
        for (const trail of out) {
          const ids = trail.map((s) => s.id);
          const conds = [];
          for (const i of ifs) {
            if (!ids.includes(i.testSeg) && !ids.some((id) => segNodes.get(id)?.includes(i.node.test))) continue;
            const took = ids.includes(i.cons) ? true : (i.alt ? (ids.includes(i.alt) ? false : null) : false);
            if (took === null) continue;
            // only count it when the path really went past the test
            if (!took && !i.alt) {
              const after = ids.some((id) => segNodes.get(id)?.some((x) => x.range[0] >= i.node.range[1] && x.range[1] <= node.range[1]));
              if (!after) continue;
            }
            conds.push({ test: i.test, value: took, line: i.line });
          }
          const acts = [];
          const done = new Set();
          for (const id of ids) for (const n of segNodes.get(id) ?? []) {
            if (n.range[0] < node.range[0] || n.range[1] > node.range[1] || done.has(n)) continue;
            // skip nodes inside nested functions (e.g. afterCommit callback body)
            let p = n.parent, nested = false;
            while (p && p !== node) { if (/Function/.test(p.type)) { nested = true; break; } p = p.parent; }
            if (nested) continue;
            done.add(n);
            const a = actionOf(n);
            if (a) acts.push(a);
          }
          acts.sort((a, b) => a.line - b.line);
          const thrown = trail.at(-1).id && codePath.thrownSegments.includes(trail.at(-1));
          const end = acts.find((a) => a.kind === "throw") ? "throw" : (thrown ? "throw (from a call)" : "return");
          const sig = JSON.stringify([conds, acts.map((a) => [a.kind, a.line])]);
          if (seenSig.has(sig)) continue;
          seenSig.add(sig);
          paths.push({ conditions: conds, actions: acts, end });
        }
        methods[mname] = { line: line(parent), paths };
      },
    };
  },
};

const linter = new Linter({ configType: "flat" });
const msgs = linter.verify(src, [{
  files: ["**/*.js"],
  languageOptions: { ecmaVersion: 2023, sourceType: "commonjs" },
  plugins: { p: { rules: { paths: rule } } },
  rules: { "p/paths": "error" },
}], { filename: path.basename(file) });
const fatal = msgs.filter((m) => m.fatal);
if (fatal.length) { console.error(fatal); process.exit(1); }

const result = { file: path.basename(file), events: {} };
for (const [ev, m] of Object.entries(handlers)) {
  result.events[ev] = { handler: m, line: methods[m]?.line, paths: methods[m]?.paths ?? [] };
}
// helpers the handlers call (one level, same file)
result.helpers = {};
for (const [m, v] of Object.entries(methods)) if (!Object.values(handlers).includes(m) && m !== "init") result.helpers[m] = v;
console.log(JSON.stringify(result, null, 2));
