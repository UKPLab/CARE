'use strict'
const test = require('node:test'),
  assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os')
const { open, refresh } = require('../hybrid/indexer.cjs')
const { readSelected, sourcePath } = require('./reads.cjs')
const { spawnSync } = require('node:child_process')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'care-selected-'))
const root = path.join(temp, 'repo'),
  dest = path.join(temp, 'db.sqlite')
const src = '// first\nfunction onChange(v){\n  const key = v.id\n  return key\n}\n// end'
for (const file of ['one/config.js', 'two/config.js', 'one/only.js', 'one/other.js']) {
  const f = path.join(root, file)
  fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(f, file.endsWith('only.js') ? src : '// hello\n// second')
}
const db = open(dest)
refresh(db, root, { cache: path.join(temp, 'facts') })
test.after(() => {
  db.close()
  fs.rmSync(temp, { recursive: true, force: true })
})
const read = (keys, opts = {}) =>
  readSelected(db, root, keys, { dir: temp, id: { head: 'test' }, lines: 40, chars: 2900, ...opts })
test('selected reads are literal, merge overlaps and preserve exact source bytes by line', () => {
  assert.equal(
    read(['only.js:ONCHANGE+key', 'only.js:4-6', 'other.js:1-1']),
    'one/only.js:1-6\n' + src + '\none/other.js:1-1\n// hello',
  )
  assert.equal(read(['only.js:.*']), 'No match for only.js:.*')
  assert.match(read(['only.js:missing', 'other.js:1-1']), /^No match for only.js:missing\none\/other.js:1-1/)
})
test('reject ambiguous paths, path escapes, invalid ranges, overlong lists and missing files', () => {
  assert.throws(() => sourcePath(db, 'config.js'), /Ambiguous/)
  assert.equal(sourcePath(db, 'two/config.js'), 'two/config.js')
  for (const s of [
    '../only.js:key',
    'one/../only.js:key',
    'unknown.js:key',
    'only.js:1-100',
    'only.js:0',
    'only.js:3-1',
    'only.js:a++b',
    'only.js:1-2\nx',
    'only.js:' + 'a'.repeat(101),
  ]) {
    assert.throws(() => read([s]))
  }
  assert.throws(() => read(Array(33).fill('only.js:1-2')))
})
test('short budgets signal omitted code and only suppress previously delivered lines in a named session', () => {
  const session = 'unique'
  const limited = read(['only.js:1-6'], { session, lines: 4 })
  assert.match(limited, /more: one\/only.js:3-6/)
  assert.match(read(['only.js:1-6'], { session }), /^one\/only.js:3-6/)
  assert.match(read(['only.js:key'], { session }), /Already shown/)
  assert.match(read(['only.js:key'], { session, refresh: true }), /const key/)
  const f = path.join(root, 'one/only.js')
  try {
    fs.writeFileSync(f, src.replace('v.id', 'v.value'))
    assert.match(read(['only.js:key'], { session }), /v.value/)
  } finally {
    fs.writeFileSync(f, src)
  }
})
test('CLI resolves shorthand and caps output on every call', () => {
  fs.mkdirSync(path.join(root, '.git'), { recursive: true })
  fs.writeFileSync(path.join(root, '.git', 'HEAD'), 'a'.repeat(40))
  const cli = path.resolve(__dirname, '../care.cjs')
  const run = (...args) =>
    spawnSync(
      process.execPath,
      ['--disable-warning=ExperimentalWarning', cli, 'read', '--root=' + root, ...args],
      {
        cwd: root,
        env: { ...process.env, CARE_CONTEXT_CACHE: path.join(root, '..', 'cache'), CARE_OFFLINE: '1' },
        encoding: 'utf8',
      },
    )
  const response = run('only.js:key', 'other.js:1-1')
  assert.equal(response.status, 0, response.stderr)
  assert.match(response.stdout, /one\/other.js:1-1/)
  assert.equal(run('config.js:1-2').status, 1)
  assert.equal(
    run('one/only.js:2-3').stdout.trimEnd(),
    'one/only.js:2-3\nfunction onChange(v){\n  const key = v.id',
  )
  const chars = run('only.js:key', 'other.js:hello', '--chars=80')
  assert(chars.stdout.trimEnd().length <= 80)
})

test('mixed batches keep valid spans with explicit warnings and never permit traversal', () => {
  const mixed = read(['only.js:2-3', 'other.js:8-9', 'config.js:1-1', 'absent.js:2-3'])
  assert.match(mixed, /Invalid source range/)
  assert.match(mixed, /Ambiguous file/)
  assert.match(mixed, /Unknown file/)
  assert.match(mixed, /one\/only.js:2-3/)
  assert.throws(() => read(['only.js:2-3', '../other.js:1-2']))
  assert.throws(() => read(['missing.js:1-2', 'other.js:12-20']))
})
