'use strict'
const test = require('node:test'),
  assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os')
const { spawnSync } = require('node:child_process')
const { open, refresh } = require('../hybrid/indexer.cjs')
const { plan, select } = require('./plan.cjs')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'care-skill-')),
  root = path.join(temp, 'source')
const budget = { root, lines: 8, chars: 740 }
function add(file, text) {
  const f = path.join(root, file)
  fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(f, text)
}
add(
  'example.js',
  '/** @careInvariant Keep the existing selection. */\nfunction rememberSelection(id){\n return id\n}\nfunction other(){}',
)
add(
  'frontend/src/Edit.vue',
  "<script>\nexport default {methods:{\n  submitItem(){this.$socket.emit('itemSave', this.row)}\n}}\n</script>",
)
add(
  'backend/webserver/sockets/item.js',
  'class Socket {\n saveItem(data,options){\n this.models.item.add(data,{transaction:options.transaction})\n }\n init(){this.createSocket("itemSave",this.saveItem,{},true)}\n}',
)
add('backend/tests/item.test.js', "it('saves',()=>client.emit('itemSave'))")
add('backend/tests/unrelated.test.js', "it('other',()=>client.emit('other'))")
const db = open(path.join(temp, 'index.sqlite'))
refresh(db, root, { cache: path.join(temp, 'facts') })
test.after(() => {
  db.close()
  fs.rmSync(temp, { recursive: true, force: true })
})
test('default requests are selective and explicit choices are allowlisted and deduplicated', () => {
  assert.deepEqual(select('rename column', [{}]), ['targets', 'impact'])
  assert.deepEqual(select('bug with broadcast', [{}]), ['targets', 'flow', 'related-tests'])
  assert.deepEqual(select('fix typo', [{}]), ['targets', 'read'])
  assert.deepEqual(select('unclear', []), ['targets'])
  assert.deepEqual(select('x', [], 'targets,flow,flow'), ['targets', 'flow'])
  for (const bad of ['publish', 'branch', 'read;ls', 'flow,', '__proto__'])
    assert.throws(() => select('x', [], bad))
})
test('event context includes a real related test and no unrelated test', () => {
  const r = plan(db, 'event:itemSave', budget, 'flow,related-tests')
  assert.match(r.text, /item\.js/)
  assert.match(r.text, /item\.test\.js/)
  assert.doesNotMatch(r.text, /unrelated/)
  assert.equal(new Set(r.text.split('\n')).size, r.text.split('\n').length)
})
test('optional behavior and source are grounded, missing evidence is explicit', () => {
  const raw = 'example.js rememberSelection'
  const r = plan(db, raw, budget, 'behavior,read,pattern')
  assert.match(r.text, /Keep the existing selection/)
  assert.match(r.text, /return id/)
  assert(r.missing.includes('pattern'))
  assert.doesNotMatch(plan(db, raw, budget, 'targets').text, /return id|Keep the existing/)
  for (const lines of [1, 2, 5])
    for (const chars of [64, 90, 120]) {
      const result = plan(db, raw, { root, lines, chars }, 'read,flow')
      assert(result.text.length <= chars && result.text.split('\n').length <= lines)
    }
  assert.match(plan(db, 'event:absentEvent', budget, 'flow').text, /No reliable/)
})
test('offline CLI supports pasted text and receipts, rejects fetching and unexpected verbs', () => {
  fs.mkdirSync(path.join(root, '.git'), { recursive: true })
  fs.writeFileSync(path.join(root, '.git', 'HEAD'), 'a'.repeat(40))
  const cli = path.resolve(__dirname, '../care.cjs')
  function run(...args) {
    return spawnSync(
      process.execPath,
      [
        '--disable-warning=ExperimentalWarning',
        cli,
        'plan',
        '--root=' + root,
        '--json',
        '--receipt',
        ...args,
      ],
      {
        cwd: root,
        env: { ...process.env, CARE_CONTEXT_CACHE: path.join(root, '..', 'cache'), CARE_OFFLINE: '1' },
        encoding: 'utf8',
        input: 'event:itemSave',
      },
    )
  }
  const result = run('--with=flow')
  assert.equal(result.status, 0, result.stderr)
  const first = JSON.parse(result.stdout)
  assert.deepEqual(first.commands, ['targets', 'flow'])
  const token = first.context.match(/#[a-f0-9]{16}$/)[0]
  assert.match(JSON.parse(run('--with=flow', '--seen=' + token).stdout).context, /^Unchanged/)
  assert.doesNotMatch(JSON.parse(run('--with=targets', '--seen=' + token).stdout).context, /^Unchanged/)
  assert.match(run('450').stderr, /disabled/)
  assert.equal(run('--with=docs').status, 1)
})
test('a URL resolves once into requirements and a combined plan via the real CLI with a stubbed transport', async (t) => {
  const old = process.env.CARE_OFFLINE
  delete process.env.CARE_OFFLINE
  t.after(() => {
    if (old !== undefined) process.env.CARE_OFFLINE = old
  })
  const url = 'https://github.com/UKPLab/CARE/issues/450'
  let n = 0,
    out
  const fixture = {
    title: 'Check user consent broadcast',
    body: 'event:userConsentUpdate in backend/webserver/sockets/user.js',
  }
  t.mock.method(console, 'log', (x) => (out = JSON.parse(x)))
  await require('../core/cli.cjs').main(['plan', url, '--json'], {
    identity: require('../cli/cli.cjs').identity,
    github: (cmd, args) => {
      n++
      assert.equal(cmd, 'gh')
      assert.equal(args.at(-1), 'repos/UKPLab/CARE/issues/450')
      return JSON.stringify({ ...fixture, html_url: url, number: 450 })
    },
  })
  assert.equal(n, 1)
  assert.equal(out.issue.title, fixture.title)
  assert(out.commands.includes('flow'))
  assert.match(out.context, /user\.js/)
})
