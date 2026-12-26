'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

test.describe('ranges', () => {
  const { spawnSync } = require('node:child_process')
  const { open, refresh } = require('../indexer.cjs')
  const { merge, remaining, readRanges, read } = require('../reads.cjs')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'care-ranges-')),
    root = path.join(tmp, 'repo')
  fs.mkdirSync(root)
  const file = 'src.js',
    dest = path.join(root, file),
    source = 'function inc(n){\r\n  return n+1\r\n}\r\n\r\n// last'
  fs.writeFileSync(dest, source)
  fs.writeFileSync(path.join(root, 'second.js'), '// other')
  const db = open(':memory:')
  refresh(db, root)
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
          path.join(__dirname, '../care.cjs'),
          ...(v === 2 ? ['--numbered'] : []),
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
    const numbered = cli(2, 'read', k)
    assert.equal(numbered.status, 0)
    assert.match(numbered.stdout, /\n390 /)
    assert.equal(numbered.stdout.replace(/^\d+ /gm, ''), cli(3, 'read', k).stdout)
    assert.equal(cli(3, 'read', '../x:1-2').status, 1)
    assert.equal(cli(3, 'read', k, '--session').status, 1)
  })
})

test.describe('reads', () => {
  const { open, refresh } = require('../indexer.cjs')
  const { readSelected, sourcePath } = require('../reads.cjs')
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
  refresh(db, root)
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
})
