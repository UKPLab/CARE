'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const cp = require('node:child_process')

const { open, refresh } = require('../indexer.cjs')
const { readSelected } = require('../reads.cjs')
const { evidence, vueContract, baseClassHelpers } = require('../evidence.cjs')
const { plan } = require('../plan.cjs')
const { analyzePatch, formatText, formatMarkdown, checkSyntax, auditRisks } = require('../commands/patch-analyze.cjs')
const { diagnose, formatDoctor } = require('../commands/diagnostics.cjs')
const { explain } = require('../commands/diagnostics.cjs')

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'care-commands-'))
const root = path.join(temp, 'repo')
fs.mkdirSync(root, { recursive: true })

function add(rel, content) {
  const full = path.join(root, rel)
  fs.mkdirSync(path.dirname(full), { recursive: true })
  fs.writeFileSync(full, content)
}

add(
  'frontend/package.json',
  JSON.stringify({ scripts: { 'test:unit': 'node --test' }, devDependencies: { 'happy-dom': '^1.0.0' } }),
)
add('backend/package.json', JSON.stringify({ scripts: { test: 'jest' } }))
add(
  'frontend/src/basic/Panel.vue',
  [
    '<template>',
    '  <div class="panel-box" v-if="isShown">{{ label }}</div>',
    '</template>',
    '<script>',
    'export default {',
    '  name: "BasicPanel",',
    '  props: { isShown: Boolean, label: String },',
    '  emits: ["panel-toggle"],',
    '  data() { return { open: false } },',
    '  methods: {',
    '    toggle() { this.open = !this.open; this.$emit("panel-toggle", this.open) }',
    '  }',
    '}',
    '</script>',
    '<style scoped>',
    '.panel-box { max-height: 200px; overflow-y: auto; }',
    '</style>',
  ].join('\n'),
)
add(
  'frontend/src/views/Host.vue',
  [
    '<template><BasicPanel :is-shown="true" /></template>',
    '<script>',
    'import BasicPanel from "../basic/Panel.vue"',
    'export default { name: "HostView", components: { BasicPanel } }',
    '</script>',
  ].join('\n'),
)
add(
  'frontend/tests/panel.test.js',
  'import BasicPanel from "../src/basic/Panel.vue"\nconsole.log(BasicPanel)\n',
)
add(
  'backend/webserver/Socket.js',
  [
    'class Socket {',
    '  async hasAccess(right, userId = this.userId) {',
    '    return Boolean(right && userId)',
    '  }',
    '  async checkUserAccess(userId) {',
    '    return userId === this.userId',
    '  }',
    '}',
    'module.exports = Socket',
  ].join('\n'),
)
add(
  'backend/webserver/sockets/item.js',
  [
    'const Socket = require("../Socket.js")',
    'class ItemSocket extends Socket {',
    '  async uploadItem(data, options) {',
    '    if (!(await this.hasAccess("items.upload"))) throw new Error("denied")',
    '    if (data.userId && !(await this.checkUserAccess(data.userId))) throw new Error("owner")',
    '    return this.models["item"].add(data, { transaction: options.transaction })',
    '  }',
    '  init() { this.createSocket("itemUpload", this.uploadItem, {}, true) }',
    '}',
    'module.exports = ItemSocket',
  ].join('\n'),
)
add('backend/db/models/item.js', 'class Item { static publicTable = false }\nmodule.exports = Item\n')
add('backend/db/migrations/20260101-create-item.js', '// migration touching item\n')

// Initialize git repo for patch-check tests
const git = (...args) =>
  cp.execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true })
git('init')
git('add', '.')
// Use a temporary tree for HEAD in the fixture. No author, hook or commit is needed.
const tree = git('write-tree').trim()

const db = open(path.join(temp, 'index.sqlite'))
refresh(db, root)

test.after(() => {
  db.close()
  fs.rmSync(temp, { recursive: true, force: true })
})

test('SFC block shortcuts and :all return exact bounded spans without guessing lines', () => {
  const opts = { dir: temp, id: { head: 'fixture' }, lines: 220, chars: 12000 }
  const tpl = readSelected(db, root, ['Panel.vue:template'], opts)
  assert.match(tpl, /^frontend\/src\/basic\/Panel\.vue:1-3\n<template>/)
  const st = readSelected(db, root, ['Panel.vue:style'], opts)
  assert.match(st, /^frontend\/src\/basic\/Panel\.vue:15-17\n<style scoped>/)
  const combo = readSelected(db, root, ['Panel.vue:template+style'], opts)
  assert.match(combo, /<template>/)
  assert.match(combo, /\.panel-box/)
  assert.doesNotMatch(combo, /export default/)
  const all = readSelected(db, root, ['Panel.vue:all'], opts)
  assert.match(all, /^frontend\/src\/basic\/Panel\.vue:1-17\n/)
  const colonRange = readSelected(db, root, ['Panel.vue:1:3'], opts)
  assert.match(colonRange, /^frontend\/src\/basic\/Panel\.vue:1-3\n<template>/)
  const jsAll = readSelected(db, root, ['Socket.js:all'], opts)
  assert.match(jsAll, /^backend\/webserver\/Socket\.js:1-9\n/)
})

test('Vue contract, base-class helpers, and rich plan line counts work statically', () => {
  const contract = vueContract(db, 'frontend/src/basic/Panel.vue')
  assert.match(contract, /Contract props:.*isShown.*label/)
  assert.match(contract, /emits:.*panel-toggle/)
  assert.match(contract, /data:.*open/)

  const itemSrc = fs.readFileSync(path.join(root, 'backend/webserver/sockets/item.js'), 'utf8')
  const helpers = baseClassHelpers(db, root, 'backend/webserver/sockets/item.js', itemSrc, itemSrc)
  assert.match(
    helpers,
    /async Socket\.hasAccess\(right, userId = this\.userId\)@backend\/webserver\/Socket\.js:2-4/,
  )
  assert.match(helpers, /async Socket\.checkUserAccess\(userId\)@backend\/webserver\/Socket\.js:5-7/)

  const p = plan(db, 'BasicPanel panel-box toggle', { root, lines: 40, chars: 3200 })
  assert.match(p.text, /frontend\/src\/basic\/Panel\.vue:\d+ \(17L\)/)
  assert.match(p.text, /Sections template@1-3 · script@4-14 · style@15-17/)
  assert.match(p.text, /Contract props:/)
})

test('patch-check detects syntax errors, CARE risks, blast radius, and rejects unsafe --base refs', (t) => {
  const exec = cp.execFileSync
  t.mock.method(cp, 'execFileSync', (cmd, args, opts) =>
    exec(cmd, args.map(arg => arg === 'HEAD' ? tree : arg), opts))
  assert.equal(checkSyntax('bad.json', '{oops').errors.length, 1)
  assert.equal(checkSyntax('bad.js', 'function (').errors.length, 1)
  assert.equal(
    checkSyntax('bad.vue', '<template><div></div></template><script>export default {</script>').errors.length,
    1,
  )
  assert(checkSyntax('bad-tpl.vue', '<template><div v-if=""></div></template>').errors.length >= 1)
  assert.equal(checkSyntax('bad-ts.js', 'const x: number = 1').errors.length, 1)
  assert.equal(checkSyntax('good.ts', 'const x: number = 1').errors.length, 0)

  // Verify `+++ ` inside a hunk (`++ n`) never creates a phantom file!
  const { parseUnifiedDiff } = require('../commands/patch-analyze.cjs')
  const parsed = parseUnifiedDiff(
    'diff --git a/a.js b/a.js\n+++ b/a.js\n@@ -1,0 +1,2 @@\n+++ n\n+const ok = 1\n',
  )
  assert.equal(parsed.size, 1)
  assert(parsed.has('a.js'))

  const riskyCode = [
    'const x = data["userid"]',
    'await sequelize.query(`SELECT *\n FROM users WHERE id = ${x}`)',
    'await this.models["item"].updateById(1, { a: 2 })',
    'if (el.innerHTML === "ok") console.log(x)',
    'el.innerHTML = x',
  ].join('\n')
  const ast = checkSyntax(
    'backend/webserver/sockets/item.js',
    'async function f(data, el) {\n' + riskyCode + '\n}',
  ).asts
  const risks = auditRisks(
    'backend/webserver/sockets/item.js',
    'async function f(data, el) {\n' + riskyCode + '\n}',
    {
      added: ('async function f(data, el) {\n' + riskyCode + '\n}')
        .split('\n')
        .map((text, i) => ({ line: i + 1, text })),
    },
    ast,
  )
  const codes = new Set(risks.map((r) => r.code))
  assert(codes.has('userid-case-typo'))
  assert(codes.has('raw-sql-interpolation'))
  assert(codes.has('missing-transaction-opt'))
  assert(codes.has('debug-statement'))
  // innerHTML === must NOT trigger, only innerHTML = assignment!
  const xssHits = risks.filter((r) => r.code === 'unsafe-html-sink')
  assert.equal(xssHits.length, 1)

  assert.throws(() => analyzePatch(db, root, { base: '--upload-pack=evil' }), /Invalid git ref/)

  // Modify Panel.vue with a listener-without-cleanup and verify live patch-check + blast radius
  const panelPath = path.join(root, 'frontend/src/basic/Panel.vue')
  const origPanel = fs.readFileSync(panelPath, 'utf8')
  try {
    fs.writeFileSync(
      panelPath,
      origPanel.replace('toggle() {', 'toggle() { window.addEventListener("resize", () => {});'),
    )
    const rep = analyzePatch(db, root)
    assert.equal(rep.filesChanged, 1)
    assert.equal(rep.files[0].syntaxOk, true)
    assert(rep.findings.some((f) => f.code === 'listener-without-cleanup'))
    assert(rep.impact.callers.includes('frontend/src/views/Host.vue'))
    assert(rep.impact.tests.includes('frontend/tests/panel.test.js'))
    assert.match(formatText(rep), /CARE patch-check/)
    assert.match(formatMarkdown(rep), /<!-- care-patch-check -->/)
  } finally {
    fs.writeFileSync(panelPath, origPanel)
  }
})

test('doctor and explain produce accurate grounded output', () => {
  const doc = diagnose(db, root, { branch: 'main', head: '1234567890abcdef' }, { ms: 5, parsed: 0 }, temp)
  assert.match(formatDoctor(doc), /CARE doctor/)
  const exFile = explain(db, root, 'Panel.vue', { offline: true })
  assert.match(exFile, /CARE explain \[file\] frontend\/src\/basic\/Panel\.vue \(17 lines\)/)
  assert.match(exFile, /Quick reads: node care\.cjs read Panel\.vue:template Panel\.vue:script/)
  const exQuery = explain(db, root, 'BasicPanel toggle', { offline: true })
  assert.match(exQuery, /CARE explain \[query\]/)
  assert.match(exQuery, /Panel\.vue/)
})
