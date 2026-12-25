'use strict'
const test = require('node:test'),
  assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os')
const { spawnSync } = require('node:child_process')
const { open, refresh } = require('../hybrid/indexer.cjs')
const { merge, remaining, readRanges, read } = require('./ranges.cjs')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'care-ranges-')),
  root = path.join(tmp, 'repo')
fs.mkdirSync(root)
const file = 'src.js',
  dest = path.join(root, file),
  source = 'function inc(n){\r\n  return n+1\r\n}\r\n\r\n// last'
fs.writeFileSync(dest, source)
fs.writeFileSync(path.join(root, 'second.js'), '// other')
const db = open(':memory:')
refresh(db, root, { cache: path.join(tmp, 'facts') })
const ask = (keys, opts = {}) => readRanges(db, root, keys, { dir: tmp, id: { head: 'test' }, ...opts })
test.after(() => {
  db.close()
  fs.rmSync(tmp, { recursive: true, force: true })
})
test('overlap, adjacency, disjoint and duplicate intervals', () => {
  assert.deepEqual(
    merge([
      [10, 13],
      [1, 2],
      [5, 7],
      [2, 4],
      [5, 5],
    ]),
    [
      [1, 7],
      [10, 13],
    ],
  )
  assert.deepEqual(
    remaining(
      [[1, 10]],
      [
        [2, 3],
        [6, 7],
        [9, 12],
      ],
    ),
    [
      [1, 1],
      [4, 5],
      [8, 8],
    ],
  )
  assert.equal(ask(['src.js:2-4', 'src.js:1-3', 'src.js:5-5']), 'src.js:1-5\n' + source.replaceAll('\r', ''))
  assert.equal(ask(['src.js:2-2', 'second.js:1-1']), 'src.js:2-2\n  return n+1\nsecond.js:1-1\n// other')
})
test('bounded output only accounts for delivered lines, even across files', () => {
  const session = 'a'
  const a = ask(['src.js:1-5'], { session, lines: 4 })
  assert.match(a, /src.js:1-2/)
  assert.match(a, /more: src.js:3-5/)
  assert.match(ask(['src.js:1-5'], { session }), /^src.js:3-5/)
  assert.match(ask(['src.js:1-3'], { session }), /Already shown/)
  assert.match(ask(['src.js:1-3'], { session, refresh: true }), /function inc/)
  assert.match(ask(['src.js:1-3'], { session: 'b' }), /function inc/)
  assert.match(ask(['src.js:1-3'], { session, id: { head: 'other' } }), /function inc/)
  assert.match(ask(['src.js:1-3', 'second.js:1-1'], { lines: 5 }), /remaining ranges/)
})
test('current bytes invalidate coverage even if index metadata has not changed', (t) => {
  t.after(() => fs.writeFileSync(dest, source))
  const session = 'edit'
  ask(['src.js:1-3'], { session })
  fs.writeFileSync(dest, source.replace('n+1', 'n+2'))
  assert.match(ask(['src.js:1-3'], { session }), /n\+2/)
  fs.unlinkSync(dest)
  assert.throws(() => ask(['src.js:1-3'], { session }))
})
test('rejects invalid paths, out-of-bounds requests and reversed ranges', () => {
  for (const key of [
    '../src.js:1-1',
    'src.js:4-1',
    'src.js:0-1',
    'src.js:1-6',
    'patterns/x:1-2',
    'src.js:1-2\nx',
  ])
    assert.throws(() => ask([key]))
  assert.throws(() => ask(Array(33).fill('src.js:1-1')))
})
test('single position and symbol keep method boundaries', () => {
  for (const k of ['inc', 'src.js:1'])
    assert.equal(read(db, root, [k], {}), 'src.js:1-3\nfunction inc(n){\n  return n+1\n}')
})
test('entry point preserves legacy numbering, rejects invalid paths and matches the core receipt', () => {
  const cli = (v, ...args) =>
    spawnSync(
      process.execPath,
      [
        '--disable-warning=ExperimentalWarning',
        path.join(__dirname, v === 2 ? '../core/cli.cjs' : './cli.cjs'),
        ...args,
      ],
      { encoding: 'utf8' },
    )
  const issue = (v) => cli(v, 'issue', 'event:userConsentUpdate', '--offline', '--receipt')
  const a = issue(2),
    b = issue(3)
  assert.equal(a.status, 0)
  assert.equal(b.status, 0)
  assert.equal(a.stdout, b.stdout)
  const k = 'backend/webserver/sockets/user.js:390-394'
  assert.equal(cli(2, 'read', k).stdout, cli(3, 'read', k, '--numbered').stdout)
  assert.equal(cli(3, 'read', '../x:1-2').status, 1)
  assert.equal(cli(3, 'read', k, '--session').status, 1)
})
