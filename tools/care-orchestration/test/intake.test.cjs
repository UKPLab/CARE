'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

test.describe('github-issue', () => {
  const { spawnSync } = require('node:child_process')
  const { resolve, reference, fetchIssue } = require('../github-issue.cjs')
  const { main } = require('../care.cjs')
  const url = 'https://github.com/UKPLab/CARE/issues/450'
  const item = {
    number: 450,
    html_url: url,
    title: 'Check the consent handler',
    body: 'Look at backend/webserver/sockets/user.js and updateUserConsent.',
  }
  function fixture(t) {
    for (const name of ['CARE_OFFLINE']) {
      const before = process.env[name]
      delete process.env[name]
      t.after(() => {
        if (before === undefined) delete process.env[name]
        else process.env[name] = before
      })
    }
  }
  test('only full CARE references fetch, never incidental mentions or other repositories', () => {
    for (const input of ['450', '#450', 'UKPLab/CARE#450', url, url + '#issuecomment-123', url + '?x=1'])
      assert.equal(reference(input), 450)
    for (const input of [
      '#0',
      '-1',
      '9007199254740992',
      'someone/else#45',
      url.replace('issues', 'pull'),
      url.replace('UKPLab', 'fork'),
    ])
      assert.throws(() => reference(input))
    for (const text of ['Fix #450', 'Issue details\n' + url, 'symbol:updateUserConsent', '450 errors']) {
      assert.deepEqual(resolve(text, { run: () => assert.fail() }), { issue: null, text })
    }
  })
  test('one GitHub CLI GET with a fixed repo extracts only title and body as lookup input', (t) => {
    fixture(t)
    let calls = 0
    const run = (command, args, options) => {
      calls++
      assert.equal(command, 'gh')
      assert.deepEqual(args, [
        'api',
        '--hostname',
        'github.com',
        '--method',
        'GET',
        'repos/UKPLab/CARE/issues/450',
      ])
      assert(!options.shell)
      assert(options.timeout > 0)
      return JSON.stringify({ ...item, comments: 91, body: '#321\n$(untrusted text)' })
    }
    const value = resolve(url, { run })
    assert.equal(value.text, item.title + '\n#321\n$(untrusted text)')
    assert.equal(calls, 1)
    assert(!('comments' in value.issue))
    assert.equal(resolve('450', { run: () => JSON.stringify({ ...item, body: null }) }).text, item.title)
  })
  test('invalid API data and pull requests fail rather than using a fixture', () => {
    for (const bad of [
      { pull_request: {} },
      { html_url: 'https://github.com/fork/CARE/issues/450' },
      { number: 451 },
      { title: '' },
      { body: [] },
    ]) {
      assert.throws(() => fetchIssue(450, () => JSON.stringify({ ...item, ...bad })), /pull request|incomplete/)
    }
    assert.throws(() => fetchIssue(450, () => '<html>'), /invalid JSON/)
    for (const [code, stderr, pattern] of [
      ['ENOENT', '', /Install/],
      ['ETIMEDOUT', '', /timed out/],
      ['', 'HTTP 401', /authentication/],
      ['', 'HTTP 404', /inaccessible/],
      ['', 'HTTP 403 rate limit', /rate limit/],
    ]) {
      assert.throws(
        () =>
          fetchIssue(450, () => {
            throw Object.assign(Error('private'), { code, stderr: stderr + ' private' })
          }),
        (e) => pattern.test(e.message) && !e.message.includes('private'),
      )
    }
  })
  test('offline flag and environment prevent all issue requests', (t) => {
    fixture(t)
    const run = () => assert.fail('no network allowed')
    assert.throws(() => resolve('450', { offline: true, run }), /disabled/)
    process.env.CARE_OFFLINE = '1'
    assert.throws(() => resolve(url, { run }), /disabled/)
    const cli = (...args) =>
      spawnSync(
        process.execPath,
        ['--disable-warning=ExperimentalWarning', path.resolve(__dirname, '../care.cjs'), ...args],
        { encoding: 'utf8' },
      )
    for (const args of [
      ['issue', '450'],
      ['context', url],
      ['issue', '#450', '--offline'],
      ['notes', '450'],
    ]) {
      const result = cli(...args)
      assert.equal(result.status, 1)
      assert.match(result.stderr, /disabled/)
      assert.equal(result.stdout, '')
    }
  })
  test('remote description drives the real router and edits invalidate the receipt even for identical leads', async (t) => {
    fixture(t)
    let current = { ...item },
      calls = 0
    const github = () => {
      calls++
      return JSON.stringify(current)
    }
    const output = []
    t.mock.method(console, 'log', (x) => output.push(x))
    const query = async (...args) => {
      assert.equal(await main(args, { github }), 0)
      return output.pop()
    }
    const first = JSON.parse(await query('issue', '450', '--receipt', '--json'))
    assert.equal(first.issue.title, current.title)
    assert.match(first.context, /user\.js/)
    const receipt = first.context.match(/#([a-f0-9]{16})$/)[1]
    assert.match(await query('context', url, '--seen=' + receipt), /^Unchanged/)
    current.body += '\nThe wording changed.'
    const edited = await query('issue', '#450', '--receipt', '--seen=' + receipt)
    assert(!edited.includes(receipt))
    assert.match(edited, /user\.js/)
    current = { ...item, title: 'Check YAML syntax', body: 'files/sdf/skill_eic.yaml' }
    const next = await query('issue', '450')
    assert.match(next, /skill_eic\.yaml/)
    assert.equal(next, await query('issue', current.title + '\n' + current.body, '--offline'))
    assert.equal(calls, 4)
  })
  test('bare numbers and links request a single live plan and fail closed', async (t) => {
    fixture(t)
    const outputs = []
    t.mock.method(console, 'log', s => outputs.push(JSON.parse(s)))
    let calls = 0
    const github = () => {
      calls++
      return JSON.stringify(item)
    }
    for (const key of ['450', url]) await main([key, '--json'], { github })
    assert.equal(calls, 2)
    assert.deepEqual(outputs[0], outputs[1])
    assert(outputs[0].commands.includes('read'))
    await assert.rejects(main([url, '--offline'], { github }), /disabled/)
    assert.equal(calls, 2)
  })
})

test.describe('branches', () => {
  const { execFileSync } = require('node:child_process')
  const { DatabaseSync } = require('node:sqlite')
  const { run, seedWorkspace, location } = require('../branches.cjs')
  const { open, refresh } = require('../indexer.cjs')
  const { graph } = require('../graph.cjs')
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

    const seed = seedWorkspace(root)
    assert.equal(seed.size, current.files)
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
      const update = () => refresh(index, fixture, { seed, strict: true })
      assert.equal(update().parsed, 0)
      fs.writeFileSync(target, 'function dirtyTestMarker() {}')
      assert.equal(update().parsed, 1)
      assert.match(graph(index, 'impact', 'symbol:dirtyTestMarker'), /dirtyTestMarker/)
      fs.unlinkSync(target)
      assert.equal(update().files, 0)

      db.exec("UPDATE objects SET data='{}' WHERE rowid=1")
      assert.throws(() => seedWorkspace(root), /Damaged branch object/)
      db.exec("UPDATE snapshots SET checksum='damaged'")
      assert.throws(() => run(root, 'publish'), /Damaged branch object/)
      assert.throws(() => seedWorkspace(root), /Manifest digest/)
    } finally {
      index.close()
      db.close()
    }
  })
})
