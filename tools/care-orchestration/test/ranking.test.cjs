'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

test.describe('ranking', () => {
  const { open, refresh } = require('../indexer.cjs')
  const { rankFiles, stem, extractSignals } = require('../rank.cjs')
  const { searchFiles } = require('../reads.cjs')
  const { readSelected } = require('../reads.cjs')
  const { plan } = require('../plan.cjs')
  const { generate } = require('../commands/summary.cjs')

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'care-rank-'))
  const root = path.join(temp, 'repo')

  function add(file, text) {
    const f = path.join(root, file)
    fs.mkdirSync(path.dirname(f), { recursive: true })
    fs.writeFileSync(f, text, 'utf8')
  }

  // Mini CARE fixture exercising CSS styles, Vue icons, aliased imports, i18n English UI labels, state writes, and small files
  add(
    'utils/modules/i18n/en/dashboard.json',
    JSON.stringify({
      study: { copySession: 'Copy session', mySessions: 'My Sessions' },
    }),
  )
  add(
    'utils/modules/i18n/de/dashboard.json',
    JSON.stringify({
      study: { copySession: 'DO_NOT_INDEX_DE' },
    }),
  )
  add(
    'frontend/src/basic/table/Pagination.vue',
    [
      '<template><div class="pagination-bar"><button @click="prev">Prev</button></div></template>',
      '<script>',
      'export default {',
      '  name: "Pagination",',
      '  props: { totalPages: Number },',
      '  methods: { prev() { this.$emit("change", 1) } }',
      '}',
      '</script>',
      '<style scoped>.pagination-bar { height: 42px; overflow: hidden; }</style>',
    ].join('\n'),
  )
  add(
    'frontend/src/basic/table/HeaderCell.vue',
    [
      '<template>',
      "  <LoadIcon :icon-name=\"active ? 'funnel-fill' : 'funnel'\" />",
      '  <ul class="dropdown-menu"><li>Role</li></ul>',
      '</template>',
      '<script>export default { name: "HeaderCell", props: { active: Boolean } }</script>',
      '<style scoped>.dropdown-menu { max-height: 10rem; overflow-y: auto; }</style>',
    ].join('\n'),
  )
  add(
    'frontend/src/basic/BackendTable.vue',
    [
      '<template><div><TablePagination :total-pages="5" /><HeaderCell :active="true" /></div></template>',
      '<script>',
      'import TablePagination from "./table/Pagination.vue";',
      'import HeaderCell from "./table/HeaderCell.vue";',
      'export default {',
      '  name: "BackendTable",',
      '  components: { TablePagination, HeaderCell },',
      '  data() { return { isLoading: false, currentPage: 1 } },',
      '  methods: {',
      '    loadRows() { this.isLoading = true; return this.currentPage },',
      '    finishRows() { this.isLoading = false }',
      '  }',
      '}',
      '</script>',
      '<style scoped>.table-infinite-shell { height: 65vh; overflow-y: auto; }</style>',
    ].join('\n'),
  )
  add(
    'frontend/src/components/dashboard/MySessionsView.vue',
    [
      '<template><div><h1>{{ $t("dashboard.study.mySessions") }}</h1><BackendTable /></div></template>',
      '<script>',
      'import BackendTable from "@/basic/BackendTable.vue";',
      'export default { name: "MySessionsView", components: { BackendTable } }',
      '</script>',
    ].join('\n'),
  )
  add(
    'frontend/src/components/editor/smallStore.js',
    'export function makeEditor() {\n  return { quill: null }\n}\n',
  )
  add(
    'frontend/package.json',
    JSON.stringify({ scripts: { 'test:unit': 'node --test' }, devDependencies: { 'happy-dom': '^1' } }),
  )
  add(
    'frontend/tests/table.test.js',
    'import BackendTable from "../src/basic/BackendTable.vue";\ntest("loads", () => {});\n',
  )

  const db = open(':memory:')
  refresh(db, root)
  test.after(() => {
    db.close()
    fs.rmSync(temp, { recursive: true, force: true })
  })

  test('stemmer normalizes paginator/pagination and strips template boilerplate', () => {
    assert.equal(stem('paginator'), 'paginat')
    assert.equal(stem('pagination'), 'paginat')
    assert.equal(stem('highlights'), 'highlight')
    const sig = extractSignals(
      '[BUG] Paginator space\n## System Information\nFirefox Linux\n## Describe the Bug\nSelect **My Sessions**',
    )
    assert(!sig.bodyStems.includes('firefox'))
    assert(sig.titleStems.includes('paginat'))
  })

  test('extractors index CSS style rules, ternary icons, state writes, and English-only ui_label', () => {
    const styles = db
      .prepare(
        "select line, ref, txt from fact where file='frontend/src/basic/BackendTable.vue' and ref like 'style:%'",
      )
      .all()
    assert(styles.some((s) => s.ref === 'style:table-infinite-shell' && s.txt.includes('65vh')))
    const icons = db
      .prepare(
        "select ref from fact where file='frontend/src/basic/table/HeaderCell.vue' and ref='ui:icon:funnel'",
      )
      .all()
    assert.equal(icons.length, 1)
    const writes = db
      .prepare(
        "select ref, txt from fact where file='frontend/src/basic/BackendTable.vue' and ref='write:isLoading'",
      )
      .all()
    assert.equal(writes.length, 2)
    const labels = db.prepare('select key, norm_hash from ui_label').all()
    assert(labels.some((l) => l.key === 'dashboard.study.mySessions'))
    assert(!labels.some((l) => l.key.includes('DO_NOT_INDEX')))
    assert.equal(styles[0].line, 15, 'CSS anchor must point to selector line, not preceding }')
    assert.match(styles[0].txt, /L15-15/)
  })

  test('rankFiles bridges English UI labels, rare visual icons, and aliased Vue parents', () => {
    const funnel = rankFiles(
      db,
      '[BUG] Filter menu is cut off\nClick the funnel dropdown menu and it does not scroll',
    )
    assert.equal(funnel.chosen[0].file, 'frontend/src/basic/table/HeaderCell.vue')
    assert.equal(funnel.confidence, 'high')

    const pag = rankFiles(
      db,
      '[BUG] Paginator takes too much space on My Sessions\nOpen **My Sessions** and check the paginator height',
    )
    const topFiles = pag.chosen.map((c) => c.file)
    assert(topFiles.includes('frontend/src/basic/table/Pagination.vue'))
    assert(topFiles.includes('frontend/src/basic/BackendTable.vue'))
  })

  test('reads resolve full symbol method bodies and search works cross-platform without rg', () => {
    const m = readSelected(db, root, ['BackendTable.vue:loadRows'], { lines: 40, chars: 2000 })
    assert.match(m, /loadRows\(\) \{ this\.isLoading = true; return this\.currentPage \}/)
    const s = searchFiles(db, root, '65vh|overflow-y', { prefix: 'frontend/src/basic' })
    assert.match(s, /BackendTable\.vue:\d+: .*65vh/)
    assert.match(
      searchFiles(db, root, '65vh', { prefix: 'basic' }),
      /^No matches/,
      'prefix must stay strictly scoped to path prefix',
    )
    assert.match(searchFiles(db, root, 'nonexistent_xyz_token'), /^No matches/)
    assert.throws(() => searchFiles(db, root, 'x', { prefix: '../escape' }), /Invalid path prefix/)
  })

  test('rich plan returns full small file, state companions, and concrete test files', () => {
    const small = plan(db, 'smallStore.js makeEditor', { root, lines: 36, chars: 2800 })
    assert.match(small.text, /return \{ quill: null \}/)

    const rich = plan(db, 'BackendTable.vue loadRows', { root, lines: 36, chars: 2800 })
    assert.match(rich.text, /State isLoading: finishRows@/)
    assert.match(rich.text, /existing: frontend\/tests\/table\.test\.js/)
  })

  test('static orchestration generator produces deterministic commit-stamped bundle', () => {
    const outDir = path.join(temp, 'orch')
    const id = { head: 'a'.repeat(40), branch: 'feat/test' }
    const res = generate(db, root, id, { outDir })
    assert.equal(res.care_commit, 'a'.repeat(40))
    for (const name of [
      'architecture.md',
      'features.md',
      'components-map.md',
      'doc-mapping.md',
      'risks-and-invariants.md',
      'manifest.json',
    ]) {
      assert(fs.existsSync(path.join(outDir, name)), name)
    }
    const compMd = fs.readFileSync(path.join(outDir, 'components-map.md'), 'utf8')
    assert.match(compMd, /BackendTable\.vue/)
    assert.match(compMd, /Pagination\.vue/)
  })
})

test.describe('patterns', () => {
  const { open, refresh } = require('../indexer.cjs')
  const { graph } = require('../graph.cjs')
  const { plan } = require('../plan.cjs')
  const { rankFiles } = require('../rank.cjs')

  test('a shared socket phrase identifies both endpoints before unrelated props', (t) => {
    const { db, write, update } = fixture(t)
    write('backend/webserver/sockets/user.js', 'this.createSocket("userConsentUpdate", this.update, {}, true)')
    write(
      'frontend/src/Consent.vue',
      '<script>export default {methods:{save(){this.$socket.emit("userConsentUpdate")}}}</script>',
    )
    write('frontend/src/Links.vue', '<script>export default {props:{linkCollection: String}}</script>')
    update()
    const ranked = rankFiles(db, 'Data collection consent update not broadcast')
    assert.deepEqual(
      new Set(ranked.chosen.slice(0, 2).map((r) => r.file)),
      new Set(['backend/webserver/sockets/user.js', 'frontend/src/Consent.vue']),
    )
    assert.equal(ranked.chosen[0].ref, 'event:userConsentUpdate')
  })

  function fixture(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'care-patterns-'))
    const root = path.join(dir, 'source')
    const db = open(':memory:')
    const write = (file, src) => {
      const target = path.join(root, file)
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, src)
    }
    t.after(() => {
      db.close()
      fs.rmSync(dir, { recursive: true, force: true })
    })
    return {
      root,
      db,
      write,
      update: () => refresh(db, root, { strict: true }),
      lookup: (key) => graph(db, 'pattern', key, { chars: 1200 }),
    }
  }

  test('model edits, renames and deletions update unchanged consumers', (t) => {
    const { root, write, update, lookup } = fixture(t)
    const model = 'backend/db/models/item.js'
    const set = (flag) => write(model, 'class Item { static autoTable = ' + flag + ' }')
    const view = '<script>export default {subscribeTable:["item","other"]}</script>'
    write('frontend/src/A.vue', view)
    write('frontend/src/B.vue', view)
    write('tools/care-orchestration/sample.js', 'this.createSocket("ignoredUpdate", fn, {}, true)')
    set('true')
    assert.equal(update().files, 3)
    assert.equal(update().parsed, 0)
    assert.match(lookup('model:item'), /autoTable true .* in 2 files/)
    assert.doesNotMatch(lookup('model:item'), /other/)
    set('{}')
    assert.equal(update().updated, 1)
    assert.match(lookup('subs:item'), /configured/)
    for (const [value, expected] of [
      ['false', 'false'],
      ['enabled', 'dynamic'],
    ]) {
      set(value)
      update()
      assert.ok(lookup('subs:item').includes('check autoTable (' + expected + ')'))
    }
    fs.renameSync(path.join(root, model), path.join(root, 'backend/db/models/moved.js'))
    update()
    assert.match(lookup('subs:item'), /no declaration/)
    for (const file of ['A', 'B']) fs.unlinkSync(path.join(root, 'frontend/src', file + '.vue'))
    update()
    assert.match(lookup('subs:item'), /^No static/)
  })

  test('incremental ranking matches a clean index after edits and a cached revert', (t) => {
    const { db, root, write, update } = fixture(t)
    const file = 'backend/db/models/team.js'
    const original = 'class Team { static fields = [{key: "maxMembers", default: 4}] }'
    write(file, original)
    write('frontend/src/Teams.vue', '<script>export default { data() { return {key: "maxMembers"} } }</script>')
    update()
    const input = 'Default members in teams\nChange the team member limit'
    const budget = { root, lines: 44, chars: 3400 }
    const before = plan(db, input, budget)
    write(file, 'class Other { static autoTable = true }')
    assert.equal(update().parsed, 1)
    assert.equal(db.prepare("select count(*) n from fact where ref='field:team.maxMembers'").get().n, 0)
    write(file, original)
    assert.equal(update().parsed, 0)
    assert.deepEqual(plan(db, input, budget), before)
    assert.match(before.text, /default: 4/)
    assert.match(plan(db, 'symbol:missingMember', budget).text, /No reliable/)
  })

  test('a corrupt parse is regenerated and a failed refresh cannot advance checkout identity', (t) => {
    const { db, root, write, update } = fixture(t)
    write('a.js', 'function first() {}')
    update()
    db.exec("update parsed set data='invalid'")
    write('a.js', 'function second() {}')
    update()
    write('a.js', 'function first() {}')
    assert.equal(update().parsed, 1)
    const checkout = { head: 'a', branch: 'main', root }
    refresh(db, root, { checkout })
    db.exec("create trigger fail before insert on fact begin select raise(abort,'interrupted'); end")
    write('a.js', 'function changed() {}')
    assert.throws(() => refresh(db, root, { strict: true, checkout: { ...checkout, head: 'b' } }), /interrupted/)
    assert.deepEqual(JSON.parse(db.prepare("select v from meta where k='checkout'").get().v), checkout)
    assert(db.prepare("select 1 from fact where ref='symbol:first'").get())
  })

  test('socket examples distinguish explicit, computed and omitted options and stay scoped', (t) => {
    const { db, root, write, update, lookup } = fixture(t)
    write(
      'backend/webserver/sockets/item.js',
      'class Item { init() {this.createSocket("itemUpdate", this.update, {}, true); this.createSocket("itemGet", this.get)} }',
    )
    write(
      'backend/webserver/sockets/user.js',
      'this.createSocket("userUpdate", fn, {}, true); this.createSocket("userGet", fn, {}, flag)',
    )
    write('backend/webserver/sockets/task.js', 'this.createSocket("taskUpdate", fn, {}, false)')
    update()
    assert.match(lookup('event:itemUpdate'), /true .*1\/2 other .*userUpdate/)
    assert.doesNotMatch(lookup('event:itemUpdate'), /itemGet/)
    assert.match(lookup('event:itemGet'), /useTransaction=default/)
    assert.match(lookup('event:userGet'), /useTransaction=dynamic/)
    const result = plan(db, 'event:itemUpdate', { root, chars: 1800, lines: 22 })
    assert.match(result.text, /Observed .*itemUpdate useTransaction=true/)
    assert.ok(result.commands.includes('pattern'))
    assert.ok(result.text.length <= 1800)
  })

  test('backticked symbols, backend literal UI labels, and calibrated confidence work together', (t) => {
    const { db, write, update } = fixture(t)
    write(
      'utils/modules/i18n/en/errors.json',
      JSON.stringify({ studies: { denied: 'You are not allowed to see this study' } }),
    )
    write(
      'utils/modules/i18n/en/nav.json',
      JSON.stringify({ actions: { openModal: 'Add Bulk Assignments' } }),
    )
    write(
      'backend/webserver/services/ai/chat.js',
      'async function chatCompletion(req) {\n  return req.headers\n}\nmodule.exports = { chatCompletion }\n',
    )
    write(
      'backend/db/models/study_session.js',
      'class StudySession {\n  static fields = []\n  studySessionInfo() { return "study session" }\n}\n',
    )
    write(
      'backend/webserver/sockets/study_session.js',
      'class StudySessionSocket {\n  check() { this.sendToast("errors.studies.denied") }\n}\n',
    )
    write(
      'frontend/src/components/StudyPage.vue',
      '<template><button :title="$t(\'nav.actions.openModal\')">Go</button></template>\n<script>export default { name: "StudyPage" }</script>\n',
    )
    write(
      'backend/webserver/sockets/user.js',
      'class UserSocket {\n  assignRoleRights() { return true }\n}\n',
    )
    update()

    const chat = rankFiles(
      db,
      'Send study session ID to proxy\nIn `chatCompletion()`, add the `x-litellm-session-id` header.',
    )
    assert.equal(chat.chosen[0].file, 'backend/webserver/services/ai/chat.js')

    const dotted = rankFiles(db, 'Rights stay cached\nCheck `UserSocket.assignRoleRights` handling.')
    assert.equal(dotted.chosen[0].file, 'backend/webserver/sockets/user.js')

    const literalErr = rankFiles(
      db,
      'My Sessions shows "You are not allowed to see this study"\nOpening a session shows "You are not allowed to see this study".',
    )
    assert(literalErr.chosen.some((c) => c.file === 'backend/webserver/sockets/study_session.js'))

    const reproOnly = rankFiles(
      db,
      'Remove unrelated field from modal\n1. Click "Add Bulk Assignments" to open the modal.',
    )
    assert.notEqual(reproOnly.confidence, 'high')
  })

  test('warm refresh is read-only and rich plans surface secondary partner excerpts and Next read hints', (t) => {
    const { db, root, write, update } = fixture(t)
    write(
      'backend/webserver/sockets/doc.js',
      [
        'class DocSocket {',
        '  async saveDoc(id) {',
        ...Array.from({ length: 42 }, (_, i) => `    const step${i} = id + ${i};`),
        '    return step41;',
        '  }',
        ...Array.from({ length: 10 }, (_, i) => `  helper${i}() { return ${i}; }`),
        '}',
      ].join('\n'),
    )
    write(
      'frontend/src/DocView.vue',
      '<template><button @click="saveDoc">Save</button></template>\n<script>export default { name: "DocView", methods: { saveDoc() { this.$socket.emit("docSave") } } }</script>\n',
    )
    update()
    const warm = refresh(db, root)
    assert.equal(warm.updated, 0)
    assert.equal(warm.parsed, 0)

    const out = plan(db, 'doc.js saveDoc race condition', { root, lines: 44, chars: 3400 })
    assert.match(out.text, /const step20/)
    assert.match(out.text, /Next: node care\.cjs read backend\/webserver\/sockets\/doc\.js:/)
  })
})
