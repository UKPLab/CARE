'use strict'
const fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto')
const { DatabaseSync } = require('node:sqlite')
const { words, extract } = require('./extract.cjs')
const hash = (x) => crypto.createHash('sha256').update(x).digest('hex')
const version = () =>
  hash(
    [
      '../package.json',
      '../package-lock.json',
      'extract.cjs',
      'ui.cjs',
      'backend.cjs',
      'tags.cjs',
      'support.cjs',
      'rpc.py',
      'indexer.cjs',
    ]
      .map((f) => hash(fs.readFileSync(path.join(__dirname, f))))
      .join(),
  )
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
function list(root) {
  const found = new Map()
  function scan(base, dir = '') {
    for (const entry of fs.readdirSync(path.join(base, dir), { withFileTypes: true })) {
      const rel = dir ? dir + '/' + entry.name : entry.name
      if (rel === 'tools/care-orchestration') continue
      if (
        entry.isSymbolicLink() ||
        /^(\.git|node_modules|\.claude|\.agents|\.env.*|\.cache|coverage|dist|build|\.vite|__pycache__)$/.test(
          entry.name,
        )
      )
        continue
      if (entry.isDirectory()) {
        scan(base, rel)
        continue
      }
      if (
        !entry.isFile() ||
        !/(\.(vue|[cm]?js|ts|css|py|rst|ya?ml)$|(^|\/)(Dockerfile|Makefile|package.json)$|^(utils\/modules\/i18n|backend\/tests\/regression_stories)\/.*\.json$)/.test(
          rel,
        )
      )
        continue
      const abs = path.join(base, rel),
        s = fs.statSync(abs, { bigint: true })
      found.set(rel, { abs, stamp: [s.mtimeNs, s.ctimeNs, s.size].join('.') })
    }
  }
  scan(root)
  return found
}
function open(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec(
    'PRAGMA busy_timeout=20000;CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY,v TEXT);CREATE TABLE IF NOT EXISTS files(file TEXT PRIMARY KEY,stamp TEXT,digest TEXT);CREATE TABLE IF NOT EXISTS fact(id INTEGER PRIMARY KEY, file TEXT,ref TEXT COLLATE NOCASE,line INTEGER,txt TEXT);CREATE INDEX IF NOT EXISTS lookup ON fact(ref);CREATE INDEX IF NOT EXISTS byFile ON fact(file);CREATE TABLE IF NOT EXISTS edge(id INTEGER,ref TEXT COLLATE NOCASE,PRIMARY KEY(id,ref)) WITHOUT ROWID;CREATE INDEX IF NOT EXISTS incoming ON edge(ref);CREATE VIRTUAL TABLE IF NOT EXISTS terms USING fts5(title,detail,location,content="");',
  )
  const cols = db
    .prepare("pragma table_info('ui_label')")
    .all()
    .map((c) => c.name)
  if (cols.length && !cols.includes('norm_hash')) db.exec('DROP TABLE ui_label')
  db.exec(
    'CREATE TABLE IF NOT EXISTS ui_label(file TEXT,key TEXT,norm_hash TEXT);CREATE INDEX IF NOT EXISTS ui_label_file ON ui_label(file);CREATE INDEX IF NOT EXISTS ui_label_hash ON ui_label(norm_hash);',
  )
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
function fields(ref, txt, file) {
  return [ref, txt, file].map((v) => words(v).join(' '))
}
function refresh(db, root, { cache = path.join(__dirname, 'parsed'), strict = false, rebuild = false } = {}) {
  const then = performance.now(),
    build = version()
  db.exec('BEGIN IMMEDIATE')
  try {
    const fresh = !rebuild && db.prepare("select v from meta where k='version'").get()?.v === build
    if (!fresh)
      db.exec(
        "DELETE FROM fact;DELETE FROM edge;DELETE FROM files;DELETE FROM meta;DROP TABLE IF EXISTS ui_label;CREATE TABLE ui_label(file TEXT,key TEXT,norm_hash TEXT);CREATE INDEX ui_label_file ON ui_label(file);CREATE INDEX ui_label_hash ON ui_label(norm_hash);INSERT INTO terms(terms) VALUES('delete-all')",
      )
    const present = list(root),
      old = new Map(
        db
          .prepare('select * from files')
          .all()
          .map((row) => [row.file, row]),
      )
    const add = db.prepare('insert into fact(file,ref,line,txt) values (?,?,?,?)')
    const insert = db.prepare('insert into terms(rowid,title,detail,location) values (?,?,?,?)')
    const link = db.prepare('insert or ignore into edge values(?,?)')
    const track = db.prepare('insert or replace into files values(?,?,?)')
    const forget = db.prepare("insert into terms(terms,rowid,title,detail,location) values('delete',?,?,?,?)")
    const del = db.prepare('delete from edge where id=?')
    const delLabel = db.prepare('delete from ui_label where file=?')
    const dir = path.join(cache, build)
    fs.mkdirSync(dir, { recursive: true })
    const delta = []
    let parsed = 0
    for (const file of [...new Set([...present.keys(), ...old.keys()])].sort()) {
      const info = present.get(file),
        prev = old.get(file)
      if (!strict && info && info.stamp === prev?.stamp) continue
      const src = info ? fs.readFileSync(info.abs, 'utf8') : null
      const digest = info && hash(src)
      if (prev && digest === prev.digest) {
        track.run(file, info.stamp, digest)
        continue
      }
      delta.push([prev ? (info ? 'M' : 'D') : 'A', file])
      if (prev) {
        for (const row of db.prepare('select * from fact where file=?').all(file)) {
          forget.run(row.id, ...fields(row.ref, row.txt, file))
          del.run(row.id)
        }
        db.prepare('delete from fact where file=?').run(file)
        db.prepare('delete from files where file=?').run(file)
        delLabel.run(file)
      }
      if (!info) continue
      const item = path.join(dir, hash(file + '\0' + digest) + '.json')
      let rows
      if (!rebuild && fs.existsSync(item))
        try {
          rows = JSON.parse(fs.readFileSync(item, 'utf8'))
        } catch {}
      if (!valid(rows)) {
        try {
          rows = extract(file, src).rows
        } catch (e) {
          throw Error(file + ' ' + e.stack)
        }
        if (!valid(rows)) throw Error('Malformed extraction ' + file)
        atomic(item, JSON.stringify(rows))
        parsed++
      }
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
    db.exec('COMMIT')
    return { files: present.size, updated: delta.length, parsed, ms: Math.round(performance.now() - then) }
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}
function query(db, arm, q, { budget = 1200, offset = 0 } = {}) {
  const [op, ...rest] = q,
    key = rest.join(' ').trim()
  if (op === 'counts')
    return db
      .prepare("select substr(ref,1,instr(ref,':')-1) as k,count(*) n from fact group by k order by k")
      .all()
      .map((r) => r.k + '=' + r.n)
      .join(' ')
  if (op === 'duplicates')
    return (
      db
        .prepare(
          "select substr(file,23,14) prefix,group_concat(file) files from files where file glob 'backend/db/migrations/[0-9]*.js' group by prefix having count(*)>1",
        )
        .all()
        .map((x) => x.files)
        .join('\n') || 'No duplicate prefixes.'
    )
  if (op === 'delta')
    return (db.prepare("select v from meta where k='change'").get()?.v || '[]').slice(0, budget)
  const ranked = arm === 'rank',
    rows = [],
    seen = new Set()
  const put = (r, why = '') => {
    if (!seen.has(r.id)) {
      rows.push({ ...r, why })
      seen.add(r.id)
    }
  }
  const byRef = db.prepare(
    "select * from fact where ref=? order by case when txt like '%createSocket %' or txt like '%Vue component%' then 0 when file like '%/tests/%' then 2 else 1 end,file,line limit 300",
  )
  const related = db.prepare(
    'select f.* from edge e join fact f on f.id=e.id where e.ref=? order by case when f.ref like "event:%" then 0 else 1 end, f.file,f.line limit 25'.replace(
      '"event:%"',
      "'event:%'",
    ),
  )
  const edges = db.prepare('select ref from edge where id=? limit 12')
  if (op === 'find') {
    const terms = words(key)
      .filter((x) => !['the', 'when', 'and', 'with', 'from', 'not', 'for', 'that'].includes(x))
      .slice(0, 12)
    if (!terms.length) return 'Use a symbol, file name or phrase.'
    const expr = terms.map((w) => '"' + w + '"' + (ranked ? '*' : '')).join(ranked ? ' OR ' : ' AND ')
    const results = db
      .prepare(
        'select f.*,bm25(terms,9,2,1) score from terms join fact f on f.id=terms.rowid where terms match ? order by score,f.file,f.line limit 250',
      )
      .all(expr)
    if (!ranked) results.forEach((r) => put(r))
    else {
      const weight = {
        symbol: 1.55,
        event: 1.6,
        component: 1.45,
        model: 1.4,
        file: 1.2,
        field: 1.3,
        call: 0.72,
        literal: 0.85,
        i18n: 0.48,
        warning: 0.3,
        flow: 0.6,
      }
      for (const r of results) {
        const [type, ...id] = r.ref.split(':')
        r.s = -r.score * (weight[type] || 1) * (id.join(':').toLowerCase() === key.toLowerCase() ? 4 : 1)
      }
      results.sort((a, b) => b.s - a.s)
      const count = new Map()
      for (const max of [2, 6, 250])
        for (const r of results) {
          if (seen.has(r.id) || (count.get(r.file) || 0) >= max) continue
          put(r)
          count.set(r.file, (count.get(r.file) || 0) + 1)
        }
    }
  } else if (op === 'outline' || op === 'file') {
    const matches = db
      .prepare('select file from files where file=? or file like ? order by file limit 12')
      .all(key, '%/' + key)
    for (const { file } of matches) {
      const more = db
        .prepare(
          "select * from fact where file=? and (?='file' or ref like 'symbol:%' or ref like 'callback:%' or ref like 'model:%' or ref like 'event:%' or ref like 'rpc:%') order by line,ref limit 500",
        )
        .all(file, op)
      more.forEach((r) => put(r))
    }
  } else if (op === 'impact' || op === 'trace') {
    byRef.all(key).forEach((r) => put(r))
    related.all(key).forEach((r) => put(r, '← '))
  } else if (op === 'area') {
    db.prepare(
      "select * from fact where ref=? or (file like ? and (ref like 'file:%' or ref like 'event:%' or ref like 'model:%')) order by file,line limit 300",
    )
      .all('area:' + key, '%/' + key + '%')
      .forEach((r) => put(r))
  } else {
    byRef.all(op + ':' + key).forEach((r) => put(r))
  }
  if (ranked && op !== 'outline' && op !== 'file' && rows.length) {
    const initial = rows.splice(0),
      start = initial.slice(0, op === 'find' ? 4 : 6)
    rows.push(...start)
    for (const r of start) {
      const linked = edges.all(r.id).flatMap((e) => byRef.all(e.ref).slice(0, 2))
      const back = related.all(r.ref)
      for (const x of [...linked, ...back].filter((x) => x.file !== r.file && !seen.has(x.id)).slice(0, 2))
        put(x, '↳ ')
    }
    rows.push(...initial.slice(start.length))
  }
  if (!rows.length) return 'No static match. Search source, including dynamic expressions.'
  let output = '',
    last = '',
    consumed = 0
  for (const r of rows.slice(offset)) {
    const s = (last === r.file ? '' : r.file + '\n') + r.why + r.line + ' ' + r.ref + ' ' + r.txt + '\n'
    if (output && output.length + s.length > budget - 75) break
    output += s.slice(0, budget - 75)
    last = r.file
    consumed++
  }
  if (offset + consumed < rows.length) output += 'More matches. Use --offset=' + (offset + consumed)
  return output.trim()
}
module.exports = { open, refresh, query, version, hash, list, atomic, valid, labelHash }
