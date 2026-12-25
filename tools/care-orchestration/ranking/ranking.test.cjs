'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { open, refresh } = require('../reviewed/indexer.cjs')
const { rankFiles, stem, extractSignals } = require('./rank.cjs')
const { searchFiles } = require('../orchestration/search.cjs')
const { readSelected } = require('../orchestration/reads.cjs')
const { plan } = require('../orchestration/plan.cjs')
const { generate } = require('./orchestration-gen.cjs')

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
refresh(db, root, { cache: path.join(temp, 'facts') })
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
