'use strict'
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { execFileSync } = require('node:child_process')
const { DatabaseSync } = require('node:sqlite')
const { hash, version, atomic, valid } = require('../reviewed/indexer.cjs')
const { extract } = require('../reviewed/extract.cjs')

function git(root, args, input) {
  return execFileSync('git', ['--no-optional-locks', '-C', root, ...args], {
    input,
    maxBuffer: 128 << 20,
    windowsHide: true,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1', GIT_ALLOW_PROTOCOL: '' },
  })
}

function identity(root, branch, revision = 'HEAD') {
  const head = git(root, ['rev-parse', '--verify', '--end-of-options', revision + '^{commit}'])
    .toString()
    .trim()
  branch ??= git(root, ['branch', '--show-current']).toString().trim() || 'detached/' + head
  if (!branch || /[\x00-\x1f]/.test(branch)) throw Error('Invalid branch')
  return { branch, head, build: version() }
}

// Keep in sync with reviewed/indexer.list. Ignore links and submodules.
function tree(root, head) {
  const entries = []
  for (const entry of git(root, ['ls-tree', '-rz', head]).toString().split('\0')) {
    const match = /^100(?:644|755) blob ([a-f0-9]+)\t(.+)$/s.exec(entry)
    if (!match || match[2].startsWith('tools/care-orchestration/')) continue
    const [, oid, file] = match
    if (
      /(^|\/)(\.git|node_modules|\.claude|\.agents|\.env[^/]*|\.cache|coverage|dist|build|\.vite|__pycache__)(\/|$)/.test(
        file,
      )
    )
      continue
    if (
      /(\.(vue|[cm]?js|ts|css|py|rst|ya?ml)$|(^|\/)(Dockerfile|Makefile|package.json)$|^(utils\/modules\/i18n|backend\/tests\/regression_stories)\/.*\.json$)/.test(
        file,
      )
    )
      entries.push({ file, oid })
  }
  if (!entries.length) throw Error('No tracked source files')
  return entries
}

function sources(root, entries) {
  if (!entries.length) return []
  const data = git(root, ['cat-file', '--batch'], entries.map((e) => e.oid + '\n').join(''))
  let start = 0
  return entries.map(({ oid }) => {
    const end = data.indexOf(10, start)
    const [id, type, length] = data.toString('ascii', start, end).split(' ')
    start = end + 1 + Number(length)
    if (id !== oid || type !== 'blob' || data[start++] !== 10) throw Error('Missing Git blob ' + oid)
    return data.toString('utf8', end + 1, start - 1)
  })
}

function location(root) {
  const common = git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir']).toString().trim()
  const dir =
    process.env.CARE_CONTEXT_CACHE ||
    path.join(os.tmpdir(), 'care-context-' + hash(os.homedir()).slice(0, 12))
  return path.join(dir, 'branch-cache', hash(fs.realpathSync(common)) + '.sqlite')
}

function transaction(filename, write, fn) {
  if (!write && !fs.existsSync(filename)) return null
  if (write) fs.mkdirSync(path.dirname(filename), { recursive: true })
  const db = new DatabaseSync(filename, { readOnly: !write })
  try {
    db.exec('PRAGMA busy_timeout=60000')
    if (write)
      db.exec(`
      CREATE TABLE IF NOT EXISTS objects(key TEXT PRIMARY KEY, digest TEXT, data TEXT);
      CREATE TABLE IF NOT EXISTS snapshots(branch TEXT, head TEXT, build TEXT, manifest TEXT, checksum TEXT,
        PRIMARY KEY(branch,head,build));
      CREATE TABLE IF NOT EXISTS tips(branch TEXT PRIMARY KEY, head TEXT, build TEXT);`)
    db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN')
    const result = fn(db)
    db.exec('COMMIT')
    return result
  } finally {
    db.close()
  }
}

function readObject(record, key, digest) {
  if (!record || record.digest !== digest || hash(key + '\0' + record.data) !== digest)
    throw Error('Damaged branch object')
  const item = JSON.parse(record.data)
  if (!valid(item.rows) || !/^[a-f0-9]{64}$/.test(item.source)) throw Error('Invalid facts')
  return item
}

const keyFor = (build, { file, oid }) => hash(JSON.stringify([build, file, oid]))
function publish(db, root, id) {
  const { branch, head, build } = id
  const entries = tree(root, head)
  const get = db.prepare('SELECT * FROM objects WHERE key=?')
  const add = db.prepare('INSERT INTO objects VALUES(?,?,?)')
  const missing = []
  for (const entry of entries) {
    entry.key = keyFor(build, entry)
    const record = get.get(entry.key)
    if (!record) missing.push(entry)
    else {
      readObject(record, entry.key, record.digest)
      entry.digest = record.digest
    }
  }
  const blobs = sources(root, missing)
  missing.forEach((entry, i) => {
    const rows = extract(entry.file, blobs[i]).rows
    if (!valid(rows)) throw Error('Malformed extraction ' + entry.file)
    const data = JSON.stringify({ source: hash(blobs[i]), rows })
    entry.digest = hash(entry.key + '\0' + data)
    add.run(entry.key, entry.digest, data)
  })
  const manifest = JSON.stringify({ ...id, entries })
  const checksum = hash(manifest)
  db.prepare('INSERT OR IGNORE INTO snapshots VALUES(?,?,?,?,?)').run(branch, head, build, manifest, checksum)
  const snapshot = lookup(db, id)
  if (snapshot.checksum !== checksum) throw Error('Immutable snapshot conflict')
  db.prepare('INSERT OR REPLACE INTO tips VALUES(?,?,?)').run(branch, head, build)
  return {
    ...id,
    checksum,
    files: entries.length,
    parsed: missing.length,
    reused: entries.length - missing.length,
  }
}

function lookup(db, { branch, head, build }) {
  const row = db
    .prepare('SELECT * FROM snapshots WHERE branch=? AND head=? AND build=?')
    .get(branch, head, build)
  if (row && hash(row.manifest) !== row.checksum) throw Error('Manifest digest mismatch')
  return row
}

function verify(db, root, id, ci = false) {
  const row = lookup(db, id)
  if (!row) return null
  const snapshot = JSON.parse(row.manifest)
  const entries = tree(root, id.head)
  if (Object.keys(id).some((k) => snapshot[k] !== id[k]) || entries.length !== snapshot.entries.length)
    throw Error('Snapshot identity mismatch')
  const get = db.prepare('SELECT * FROM objects WHERE key=?')
  const blobs = ci && sources(root, entries)
  return entries.map((entry, i) => {
    const { file, oid, key, digest } = snapshot.entries[i]
    if (file !== entry.file || oid !== entry.oid || key !== keyFor(id.build, entry))
      throw Error('Git tree mismatch')
    const item = readObject(get.get(key), key, digest)
    if (
      ci &&
      (item.source !== hash(blobs[i]) ||
        JSON.stringify(item.rows) !== JSON.stringify(extract(file, blobs[i]).rows))
    )
      throw Error('Clean extraction mismatch ' + file)
    return { file, ...item }
  })
}

function seedWorkspace(root, cache) {
  return transaction(location(root), false, (db) => {
    const id = identity(root)
    const items = verify(db, root, id)
    if (!items) return null
    const dir = path.join(cache, id.build)
    fs.mkdirSync(dir, { recursive: true })
    let normalized = 0
    for (const { file, source, rows } of items) {
      const store = (digest) =>
        atomic(path.join(dir, hash(file + '\0' + digest) + '.json'), JSON.stringify(rows))
      store(source)
      // Git may expand LF to CRLF on checkout. Facts contain line numbers, never byte offsets.
      const target = path.resolve(root, file)
      if (!fs.existsSync(target)) continue
      const rel = path.relative(root, fs.realpathSync(target))
      if (path.isAbsolute(rel) || rel.startsWith('..') || !fs.statSync(target).isFile()) continue
      const text = fs.readFileSync(target, 'utf8')
      if (text.includes('\r\n') && hash(text.replaceAll('\r\n', '\n')) === source) {
        store(hash(text))
        normalized++
      }
    }
    return { ...id, seeded: items.length, normalized }
  })
}

function drop(db, branch, head) {
  if (!branch || !head || !db.prepare('DELETE FROM tips WHERE branch=? AND head=?').run(branch, head).changes)
    throw Error('Missing branch or stale expected head')
  db.prepare('DELETE FROM snapshots WHERE branch=?').run(branch)
  for (const row of db.prepare('SELECT manifest,checksum FROM snapshots').iterate()) {
    if (hash(row.manifest) !== row.checksum) throw Error('Cannot collect objects with a damaged manifest')
  }
  const removed = db
    .prepare(
      `DELETE FROM objects WHERE key NOT IN
    (SELECT json_extract(e.value,'$.key') FROM snapshots, json_each(manifest,'$.entries') e)`,
    )
    .run().changes
  return { deleted: branch, removed }
}

function simulate(root) {
  const [merge, base, topic] = git(root, ['log', '--merges', '-1', '--format=%H %P'])
    .toString()
    .trim()
    .split(' ')
  if (!topic) throw Error('Simulation requires local merge history')
  return transaction(':memory:', true, (db) => {
    const initial = publish(db, root, identity(root, 'base', base))
    const fork = publish(db, root, identity(root, 'topic', base))
    const change = publish(db, root, identity(root, 'topic', topic))
    const target = identity(root, 'base', merge)
    const merged = publish(db, root, target)
    const cleanup = drop(db, 'topic', topic)
    const checked = verify(db, root, target, true).length
    return { initial, fork, change, merged, cleanup, checked }
  })
}

function run(root, command = 'list', branch, revision) {
  if (command === 'simulate') return simulate(root)
  const result = transaction(location(root), ['publish', 'delete'].includes(command), (db) => {
    if (command === 'list') return db.prepare('SELECT * FROM tips ORDER BY branch').all()
    if (command === 'delete') return drop(db, branch, revision)
    const id = identity(root, branch, revision)
    if (command === 'publish') return publish(db, root, id)
    if (command === 'ci') {
      const items = verify(db, root, id, true)
      if (items) return { ...id, checked: items.length }
    }
  })
  if (!result && command !== 'list') throw Error('Unknown command or missing snapshot')
  return result || []
}

async function main(args) {
  try {
    const root = args.find((arg) => arg.startsWith('--root='))?.slice(7)
    if (!root || !path.isAbsolute(root)) throw Error('Specify --root=<absolute path>')
    console.log(JSON.stringify(run(root, ...args.filter((arg) => !arg.startsWith('--root=')))))
    return 0
  } catch (error) {
    console.error(error.message)
    return 1
  }
}

module.exports = { main, run, seedWorkspace, location }
if (require.main === module)
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code
  })
