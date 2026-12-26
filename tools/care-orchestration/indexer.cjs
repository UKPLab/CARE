'use strict'
const fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto')
const { DatabaseSync } = require('node:sqlite')
const { words, extract, parseFile, extractModuleExports } = require('./extract.cjs')
const hash = (x) => crypto.createHash('sha256').update(x).digest('hex')
let cachedVersion
const version = () =>
  (cachedVersion ??= hash(
    [
      'package.json',
      'package-lock.json',
      'extract.cjs',
      'resolve.cjs',
      'ui.cjs',
      'backend.cjs',
      'tags.cjs',
      'support.cjs',
      'rpc.py',
      'indexer.cjs',
    ]
      .map((f) => hash(fs.readFileSync(path.join(__dirname, f))))
      .join(),
  ))
function valid(rows) {
  return (
    Array.isArray(rows) &&
    rows.every(
      (r) =>
        Array.isArray(r) &&
        r.length === 4 &&
        typeof r[0] === 'string' &&
        Number.isSafeInteger(r[1]) &&
        r[1] > 0 &&
        typeof r[2] === 'string' &&
        Array.isArray(r[3]) &&
        r[3].every((s) => typeof s === 'string'),
    )
  )
}
function atomic(item, data) {
  const tmp = item + '.' + process.pid + '.' + crypto.randomBytes(3).toString('hex')
  try {
    fs.writeFileSync(tmp, data, { flag: 'wx' })
    for (let i = 0; ; i++) {
      try {
        fs.renameSync(tmp, item)
        break
      } catch (e) {
        if (i < 4 && ['EPERM', 'EBUSY'].includes(e.code)) {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15 * (i + 1))
          continue
        }
        if (
          !['EPERM', 'EEXIST', 'EBUSY'].includes(e.code) ||
          !fs.existsSync(item) ||
          !fs.readFileSync(item).equals(Buffer.from(data))
        )
          throw e
        break
      }
    }
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}
// The committed tree and the working tree must admit exactly the same sources.
function excluded(file) {
  return /(^|\/)(\.git|node_modules|\.claude|\.agents|\.env[^/]*|\.cache|coverage|dist|build|\.vite|__pycache__)(\/|$)/.test(file) ||
    /^tools\/care-orchestration(\/|$)/.test(file)
}
function supported(file) {
  return /(\.(vue|[cm]?js|ts|css|py|rst|ya?ml)$|(^|\/)(Dockerfile|Makefile|package.json)$|^(utils\/modules\/i18n|backend\/tests\/regression_stories)\/.*\.json$)/.test(file)
}
function list(root) {
  const found = new Map()
  function scan(base, dir = '') {
    for (const entry of fs.readdirSync(path.join(base, dir), { withFileTypes: true })) {
      const rel = dir ? dir + '/' + entry.name : entry.name
      if (entry.isSymbolicLink() || excluded(rel)) continue
      if (entry.isDirectory()) {
        scan(base, rel)
        continue
      }
      if (!entry.isFile() || !supported(rel)) continue
      const abs = path.join(base, rel),
        s = fs.statSync(abs, { bigint: true })
      found.set(rel, { abs, stamp: [s.mtimeNs, s.ctimeNs, s.size].join('.') })
    }
  }
  scan(root)
  return found
}
const SCHEMA = `
  PRAGMA busy_timeout=20000;
  PRAGMA journal_mode=WAL;
  PRAGMA synchronous=NORMAL;
  PRAGMA temp_store=MEMORY;
  PRAGMA cache_size=-16384;
  CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY,v TEXT);
  CREATE TABLE IF NOT EXISTS files(file TEXT PRIMARY KEY,stamp TEXT,digest TEXT);
  CREATE TABLE IF NOT EXISTS fact(id INTEGER PRIMARY KEY,file TEXT,ref TEXT COLLATE NOCASE,line INTEGER,txt TEXT);
  CREATE INDEX IF NOT EXISTS lookup ON fact(ref);
  CREATE INDEX IF NOT EXISTS byFile ON fact(file);
  CREATE TABLE IF NOT EXISTS edge(id INTEGER,ref TEXT COLLATE NOCASE,PRIMARY KEY(id,ref)) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS incoming ON edge(ref);
  CREATE TABLE IF NOT EXISTS parsed(key TEXT PRIMARY KEY, data TEXT) WITHOUT ROWID;
`
// Recreate derived tables on a version change, inside the refresh transaction.
const SEARCH_SCHEMA = `
  CREATE VIRTUAL TABLE terms USING fts5(title,detail,location,content='');
  CREATE TABLE ui_label(file TEXT,key TEXT,norm_hash TEXT);
  CREATE INDEX ui_label_file ON ui_label(file);
  CREATE INDEX ui_label_hash ON ui_label(norm_hash);
`
function open(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec(SCHEMA)
  return db
}
function normLabel(s) {
  return String(s)
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}
function labelHash(norm) {
  return hash('ui_label\0' + norm).slice(0, 24)
}
function indexUiLabels(db, file, src) {
  const m = /^utils\/modules\/i18n\/en\/([^/]+)\.json$/.exec(file)
  if (!m) return
  let data
  try {
    data = JSON.parse(src)
  } catch {
    return
  }
  const addLabel = db.prepare('insert into ui_label(file,key,norm_hash) values (?,?,?)')
  const visit = (obj, prefix) => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return
    for (const [k, v] of Object.entries(obj)) {
      const full = prefix + '.' + k
      if (typeof v === 'string') {
        const clean = v.trim()
        if (
          clean.length >= 2 &&
          clean.length <= 80 &&
          !/[\r\n]/.test(clean) &&
          !/(?:api[_-]?key|password|secret|token|bearer)\s*[:=]/i.test(clean)
        ) {
          const n = normLabel(clean)
          if (n.length >= 2) addLabel.run(file, full, labelHash(n))
        }
      } else if (v && typeof v === 'object') visit(v, full)
    }
  }
  visit(data, m[1])
}
function resolveImportFile(fromFile, spec, present) {
  if (!spec || (!spec.startsWith('@/') && !spec.startsWith('.'))) return null
  const base = spec.startsWith('@/')
    ? path.posix.join('frontend/src', spec.slice(2))
    : path.posix.join(path.posix.dirname(fromFile), spec)
  for (const cand of [base, base + '.js', base + '.mjs', base + '.cjs', base + '/index.js']) {
    if (present.has(cand)) return cand
  }
  return null
}
function createExportLoader(present) {
  const exportCache = new Map()
  return function loadExportFor(fromFile) {
    return function loadExport(spec, exportedName) {
      const target = resolveImportFile(fromFile, spec, present)
      if (!target || !/\.(vue|[cm]?js)$/.test(target)) return null
      if (!exportCache.has(target)) {
        try {
          const src = fs.readFileSync(present.get(target).abs, 'utf8')
          const { ast } = parseFile(target, src)
          exportCache.set(target, ast ? extractModuleExports(ast) : new Map())
        } catch {
          exportCache.set(target, new Map())
        }
      }
      return exportCache.get(target).get(exportedName) || null
    }
  }
}
function fields(ref, txt, file) {
  return [ref, txt, file].map((v) => words(v).join(' '))
}
function refresh(db, root, { seed, checkout, strict = false, rebuild = false } = {}) {
  const then = performance.now(),
    build = version(),
    checkoutJson = checkout ? JSON.stringify(checkout) : null
  const present = list(root)
  if (!rebuild && !strict) {
    const meta = db.prepare('select v from meta where k=?')
    const sameVersion = meta.get('version')?.v === build
    const sameCheckout = !checkoutJson || meta.get('checkout')?.v === checkoutJson
    if (sameVersion && sameCheckout) {
      const existing = db.prepare('select file,stamp from files').all()
      if (
        existing.length === present.size &&
        existing.every((r) => present.get(r.file)?.stamp === r.stamp)
      ) {
        return { files: present.size, updated: 0, parsed: 0, ms: Math.round(performance.now() - then) }
      }
    }
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    const fresh = !rebuild && db.prepare("select v from meta where k='version'").get()?.v === build
    if (!fresh) {
      db.exec('DELETE FROM parsed; DELETE FROM fact; DELETE FROM edge; DELETE FROM files; DELETE FROM meta;')
      db.exec('DROP TABLE IF EXISTS terms; DROP TABLE IF EXISTS ui_label;')
      db.exec(SEARCH_SCHEMA)
    }
    const old = new Map(
      db
        .prepare('select * from files')
        .all()
        .map((row) => [row.file, row]),
    )
    const add = db.prepare('insert into fact(file,ref,line,txt) values (?,?,?,?)')
    const insert = db.prepare('insert into terms(rowid,title,detail,location) values (?,?,?,?)')
    const link = db.prepare('insert or ignore into edge values(?,?)')
    const track = db.prepare('insert or replace into files values(?,?,?)')
    const previousFacts = db.prepare('select id,ref,txt from fact where file=?')
    const forget = db.prepare("insert into terms(terms,rowid,title,detail,location) values('delete',?,?,?,?)")
    const delEdge = db.prepare('delete from edge where id=?')
    const delFact = db.prepare('delete from fact where file=?')
    const delFile = db.prepare('delete from files where file=?')
    const delLabel = db.prepare('delete from ui_label where file=?')
    // Keep reusable parses in the same transaction as the facts they produced.
    const cached = db.prepare('select data from parsed where key=?')
    const save = db.prepare('insert or replace into parsed values (?,?)')
    const importersOf = db.prepare(
      "select distinct f.file from edge e join fact f on f.id=e.id where e.ref=? and f.ref like 'import:%'",
    )
    const loadExportFor = createExportLoader(present)
    const delta = []
    let parsed = 0
    const allFiles = [...new Set([...present.keys(), ...old.keys()])].sort()
    const changedJs = new Set()
    const forceFiles = new Set()
    // First detect directly modified JS/MJS/CJS files so direct importers re-resolve single-hop consts.
    const fileContents = new Map()
    for (const file of allFiles) {
      const info = present.get(file),
        prev = old.get(file)
      if (!strict && info && info.stamp === prev?.stamp) continue
      const src = info ? fs.readFileSync(info.abs, 'utf8') : null
      const digest = info && hash(src)
      if (prev && digest === prev.digest) {
        track.run(file, info.stamp, digest)
        continue
      }
      fileContents.set(file, { src, digest })
      if (/\.(vue|[cm]?js)$/.test(file)) changedJs.add(file)
    }
    if (fresh && changedJs.size) {
      for (const jsFile of changedJs) {
        for (const { file: imp } of importersOf.all('file:' + jsFile)) {
          if (present.has(imp) && !fileContents.has(imp)) {
            forceFiles.add(imp)
            const src = fs.readFileSync(present.get(imp).abs, 'utf8')
            fileContents.set(imp, { src, digest: hash(src) })
          }
        }
      }
    }
    for (const file of [...fileContents.keys()].sort()) {
      const info = present.get(file),
        prev = old.get(file)
      const { src, digest } = fileContents.get(file)
      if (!forceFiles.has(file)) delta.push([prev ? (info ? 'M' : 'D') : 'A', file])
      if (prev) {
        for (const row of previousFacts.all(file)) {
          forget.run(row.id, ...fields(row.ref, row.txt, file))
          delEdge.run(row.id)
        }
        delFact.run(file)
        delFile.run(file)
        delLabel.run(file)
      }
      if (!info) continue
      // Include digests of single-hop imported JS/Vue modules that have named imports in cache key.
      const importSpecs = /\.(vue|[cm]?js|ts)$/.test(file)
        ? [...src.matchAll(/(?:\{[^}]+\}\s+from\s+|require\s*\(\s*)['"]((?:@\/|\.\.?\/)[^'"]+)['"]/g)]
            .map((m) => resolveImportFile(file, m[1], present))
            .filter((t) => t && /\.(vue|[cm]?js)$/.test(t))
        : []
      const depStamps = importSpecs.length
        ? [...new Set(importSpecs)]
            .sort()
            .map((t) => t + ':' + hash(fs.readFileSync(present.get(t).abs, 'utf8')))
            .join('|')
        : ''
      const key = hash(file + '\0' + digest + (depStamps ? '\0' + depStamps : ''))
      let rows
      const record = !rebuild && cached.get(key)
      if (record) {
        try {
          rows = JSON.parse(record.data)
        } catch { /* Rebuild a corrupt entry from source. */ }
      }
      const reused = valid(rows)
      const seeded = !depStamps ? seed?.get(file) : null
      if (!rebuild && !reused && seeded &&
          (digest === seeded.source || hash(src.replaceAll('\r\n', '\n')) === seeded.source))
        rows = seeded.rows
      if (!reused && !valid(rows)) {
        try {
          rows = extract(file, src, { loadExport: loadExportFor(file) }).rows
        } catch (e) {
          throw Error(file + ' ' + e.stack)
        }
        if (!valid(rows)) throw Error('Malformed extraction ' + file)
        parsed++
      }
      if (!reused) save.run(key, JSON.stringify(rows))
      for (const [ref, line, txt, links] of rows) {
        const id = add.run(file, ref, line, txt).lastInsertRowid
        insert.run(id, ...fields(ref, txt, file))
        for (const dst of links) link.run(id, dst)
        if (ref.startsWith('subs:')) link.run(id, 'model:' + ref.slice(5))
      }
      indexUiLabels(db, file, src)
      track.run(file, info.stamp, digest)
    }
    db.prepare("insert or replace into meta values('version',?)").run(build)
    if (delta.length) db.prepare("insert or replace into meta values('change',?)").run(JSON.stringify(delta))
    if (checkoutJson) db.prepare("insert or replace into meta values('checkout',?)").run(checkoutJson)
    db.exec('COMMIT')
    return { files: present.size, updated: delta.length, parsed, ms: Math.round(performance.now() - then) }
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}
module.exports = { open, refresh, version, hash, list, atomic, valid, labelHash, excluded, supported }
