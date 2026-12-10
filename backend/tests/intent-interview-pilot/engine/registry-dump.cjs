// Loads the app's ORM model registry for real (no database query is made) and writes,
// for every model: its name, table, source file, static methods (own and inherited)
// and hooks (including hooks that plugins add), each with its source location, plus
// static properties that can be written as JSON.
// Generic for Sequelize apps. The registry module and export name come from the config.
//
// Usage: node registry-dump.cjs <backend-dir> <registry-module> <export> > registry.json

const fs = require("fs");
const path = require("path");
const [backend, regModule, exp] = process.argv.slice(2);
const reg = require(path.resolve(backend, regModule))[exp];

// find where a function's source text sits, by exact text match in the app's files
const files = [];
(function walkDir(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walkDir(p); else if (p.endsWith(".js")) files.push(p);
  }
})(path.resolve(backend));
const srcCache = new Map();
const src = (f) => { if (!srcCache.has(f)) srcCache.set(f, fs.readFileSync(f, "utf8")); return srcCache.get(f); };
function locate(fn, hintFiles = []) {
  const text = Function.prototype.toString.call(fn);
  for (const f of [...hintFiles, ...files]) {
    const s = src(f);
    const i = s.indexOf(text);
    if (i >= 0) {
      const line = s.slice(0, i).split("\n").length;
      const col = i - s.lastIndexOf("\n", i - 1) - 1;
      return { file: path.relative(backend, f), line, col, start: i, end: i + text.length };
    }
  }
  return null;
}
const json = (v) => { try { return JSON.parse(JSON.stringify(v)); } catch { return undefined; } };

const out = {};
for (const [name, M] of Object.entries(reg)) {
  const modelFile = files.find((f) => src(f).includes(`modelName: '${name}'`) || src(f).includes(`modelName: "${name}"`)) ?? null;
  const hint = modelFile ? [modelFile] : [];
  const statics = {};
  // own and inherited static methods, up to Function.prototype
  for (let C = M; C && C !== Function.prototype; C = Object.getPrototypeOf(C)) {
    for (const k of Object.getOwnPropertyNames(C)) {
      if (k in statics || ["length", "name", "prototype", "caller", "arguments"].includes(k)) continue;
      const d = Object.getOwnPropertyDescriptor(C, k);
      if (typeof d.value === "function") {
        const loc = locate(d.value, hint);
        statics[k] = loc ? { ...loc, owner: C.name } : { library: true, owner: C.name };
      }
    }
  }
  const hooks = {};
  for (const [h, fns] of Object.entries(M.options?.hooks ?? {})) {
    hooks[h] = (Array.isArray(fns) ? fns : [fns]).map((x) => {
      const fn = typeof x === "function" ? x : x?.fn;
      return fn ? (locate(fn, hint) ?? { library: true }) : { library: true };
    });
  }
  const props = {};
  for (const k of Object.getOwnPropertyNames(M)) {
    const d = Object.getOwnPropertyDescriptor(M, k);
    if (typeof d.value !== "function" && !k.startsWith("_") && !["length", "name", "prototype", "sequelize", "options", "rawAttributes", "tableAttributes", "associations", "uniqueKeys", "fieldRawAttributesMap", "fieldAttributeMap", "cache"].includes(k)) {
      const j = json(d.value);
      if (j !== undefined) props[k] = j;
    }
  }
  out[name] = {
    table: M.tableName, file: modelFile ? path.relative(backend, modelFile) : null,
    attributes: Object.keys(M.rawAttributes ?? {}), statics, hooks, props,
    types: Object.fromEntries(Object.entries(M.rawAttributes ?? {}).map(([k, a]) => [k, a.type?.key ?? String(a.type)])),
  };
}
process.stdout.write(JSON.stringify(out, null, 1));
setTimeout(() => process.exit(0), 10);
