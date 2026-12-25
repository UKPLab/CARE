'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { DatabaseSync } = require('node:sqlite')
const { run, seedWorkspace, location } = require('./branches.cjs')
const { open, refresh, query } = require('../reviewed/indexer.cjs')
const root = path.resolve(__dirname, '../../..')

test('local branch lifecycle uses committed history and preserves dirty overlays', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'branch-test-'))
  const previous = process.env.CARE_CONTEXT_CACHE
  process.env.CARE_CONTEXT_CACHE = tmp
  t.after(() => {
    if (previous === undefined) delete process.env.CARE_CONTEXT_CACHE
    else process.env.CARE_CONTEXT_CACHE = previous
    fs.rmSync(tmp, { recursive: true, force: true })
  })
  assert.deepEqual(run(root, 'list'), [])
  const current = run(root, 'publish')
  const other = 'test/second-' + current.branch
  const fork = run(root, 'publish', other)
  assert.equal(fork.parsed, 0)
  assert.equal(fork.reused, current.files)
  assert.equal(run(root, 'publish').checksum, current.checksum)
  assert.throws(() => run(root, 'delete', other, 'stale'), /stale/)
  assert.equal(run(root, 'delete', other, current.head).removed, 0)
  assert.equal(run(root, 'list').length, 1)
  assert.equal(run(root, 'ci').checked, current.files)

  const cache = path.join(tmp, 'parsed')
  assert.equal(seedWorkspace(root, cache).seeded, current.files)
  const fixture = path.join(tmp, 'workspace')
  fs.mkdirSync(fixture)
  const db = new DatabaseSync(location(root))
  const index = open(':memory:')
  try {
    const { entries } = JSON.parse(db.prepare('SELECT manifest FROM snapshots').get().manifest)
    const { file, oid } = entries.find((e) => e.file.endsWith('.js'))
    const target = path.join(fixture, file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(
      target,
      execFileSync('git', ['--no-optional-locks', '-C', root, 'cat-file', 'blob', oid], {
        env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' },
      }),
    )
    const update = () => refresh(index, fixture, { cache, strict: true })
    assert.equal(update().parsed, 0)
    fs.writeFileSync(target, 'function dirtyTestMarker() {}')
    assert.equal(update().parsed, 1)
    assert.match(query(index, 'rank', ['impact', 'symbol:dirtyTestMarker']), /dirtyTestMarker/)
    fs.unlinkSync(target)
    assert.equal(update().files, 0)

    db.exec("UPDATE objects SET data='{}' WHERE rowid=1")
    const badCache = path.join(tmp, 'bad')
    assert.throws(() => seedWorkspace(root, badCache), /Damaged branch object/)
    assert.equal(fs.existsSync(badCache), false)
    db.exec("UPDATE snapshots SET checksum='damaged'")
    assert.throws(() => run(root, 'publish'), /Damaged branch object/)
    assert.throws(() => seedWorkspace(root, badCache), /Manifest digest/)
  } finally {
    index.close()
    db.close()
  }
})
