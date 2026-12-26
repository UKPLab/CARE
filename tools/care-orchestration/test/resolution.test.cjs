'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

const { open, refresh } = require('../indexer.cjs')
const { rankFiles } = require('../rank.cjs')
const { plan } = require('../plan.cjs')
const { extract } = require('../extract.cjs')
const { inspect: inspectDocs } = require('../commands/docs.cjs')
const { checkSyntax, auditRisks } = require('../commands/patch-analyze.cjs')

function makeFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'care-orch-'))
  const root = path.join(dir, 'repo')
  fs.mkdirSync(root, { recursive: true })
  const db = open(':memory:')
  const write = (rel, content) => {
    const full = path.join(root, rel)
    fs.mkdirSync(path.dirname(full), { recursive: true })
    fs.writeFileSync(full, content, 'utf8')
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
  }
}

test.describe('static value & imported-const propagation', () => {
  test('resolves const lookup tables, ternaries, template literals over data(), call-site params, and destructuring safety', (t) => {
    const { db, write, update } = makeFixture(t)
    write(
      'frontend/src/components/study/GitHubStarModal.vue',
      [
        '<template><div/></template>',
        '<script>',
        'export const GITHUB_STAR_PROMPT_DISMISSED_KEY = "github.starPrompt.dismissed";',
        'export const GITHUB_STAR_PROMPT_ENABLED_KEY = "app.study.githubStarPrompt.enabled";',
        'export default { name: "GitHubStarModal" };',
        '</script>',
      ].join('\n'),
    )
    write(
      'frontend/src/components/Study.vue',
      [
        '<template><div/></template>',
        '<script>',
        'import GitHubStarModal, { GITHUB_STAR_PROMPT_DISMISSED_KEY, GITHUB_STAR_PROMPT_ENABLED_KEY } from "./study/GitHubStarModal.vue";',
        'export default {',
        '  name: "StudyRoute",',
        '  components: { GitHubStarModal },',
        '  computed: {',
        '    dismissed() { return this.$store.getters["settings/getValue"](GITHUB_STAR_PROMPT_DISMISSED_KEY); },',
        '    enabled() { return this.$store.getters["settings/getValue"](GITHUB_STAR_PROMPT_ENABLED_KEY); },',
        '  }',
        '};',
        '</script>',
      ].join('\n'),
    )
    write(
      'frontend/src/components/dashboard/ManageStudiesModal.vue',
      [
        '<template><div/></template>',
        '<script>',
        'const BULK_ACTIONS = {',
        '  bulkClose: { event: "studyCloseBulk", doneKey: "studies.closed" },',
        '  bulkOpen: { event: "studyOpenBulk", doneKey: "studies.opened" },',
        '  bulkDelete: { event: "studyDeleteBulk", doneKey: "studies.deleted" },',
        '};',
        'export default {',
        '  name: "ManageStudiesModal",',
        '  data() { return { tabDefs: [{ key: "models" }, { key: "hooks" }] }; },',
        '  computed: {',
        '    tabs() { return this.tabDefs.map((tab) => ({ key: tab.key, label: this.$t(`ai.budgets.tabs.${tab.key}`) })); },',
        '    buttons() { return this.actions.map(({ socketEvent, ...btn }) => btn); },',
        '  },',
        '  methods: {',
        '    submit(mode) { const action = BULK_ACTIONS[mode]; this.runBulk(action); },',
        '    runBulk(action) {',
        '      this.$socket.emit(action.event, {}, () => { this.$t(action.doneKey); });',
        '    },',
        '    save(editing) {',
        '      this.$socket.emit(editing ? "triggerUpdate" : "triggerCreate", {});',
        '    }',
        '  }',
        '};',
        '</script>',
      ].join('\n'),
    )
    write(
      'frontend/src/assets/problemReport.js',
      [
        'const CHOICE_LABEL_KEYS = {',
        '  problemTypes: { error: "problemReport.types.error", stuck: "problemReport.types.stuck" },',
        '};',
        'export function choiceLabel(t, kind, value) {',
        '  const key = CHOICE_LABEL_KEYS[kind][value];',
        '  return key ? t(key) : value;',
        '}',
      ].join('\n'),
    )

    update()

    const studySettings = db
      .prepare("SELECT ref FROM fact WHERE file='frontend/src/components/Study.vue' AND ref LIKE 'setting:%'")
      .all()
      .map((r) => r.ref)
    assert.deepEqual(
      new Set(studySettings),
      new Set(['setting:github.starPrompt.dismissed', 'setting:app.study.githubStarPrompt.enabled']),
    )
    const studyUnresolved = db
      .prepare("SELECT * FROM fact WHERE file='frontend/src/components/Study.vue' AND ref='warning:tag-unresolved'")
      .all()
    assert.equal(studyUnresolved.length, 0)

    const modalEvents = db
      .prepare("SELECT ref FROM fact WHERE file='frontend/src/components/dashboard/ManageStudiesModal.vue' AND ref LIKE 'event:%'")
      .all()
      .map((r) => r.ref)
    assert.deepEqual(
      new Set(modalEvents),
      new Set([
        'event:studyCloseBulk',
        'event:studyOpenBulk',
        'event:studyDeleteBulk',
        'event:triggerUpdate',
        'event:triggerCreate',
      ]),
    )
    assert(!modalEvents.some((e) => e.includes('?')), 'No dynamic event:? should remain')

    const modalI18n = db
      .prepare("SELECT ref FROM fact WHERE file='frontend/src/components/dashboard/ManageStudiesModal.vue' AND ref LIKE 'i18n:%'")
      .all()
      .map((r) => r.ref)
    for (const key of ['i18n:ai.budgets.tabs.models', 'i18n:ai.budgets.tabs.hooks', 'i18n:studies.closed', 'i18n:studies.opened', 'i18n:studies.deleted']) {
      assert(modalI18n.includes(key), 'Missing resolved i18n ' + key)
    }

    const reportI18n = db
      .prepare("SELECT ref FROM fact WHERE file='frontend/src/assets/problemReport.js' AND ref LIKE 'i18n:%'")
      .all()
      .map((r) => r.ref)
    assert.deepEqual(new Set(reportI18n), new Set(['i18n:problemReport.types.error', 'i18n:problemReport.types.stuck']))

    // Incremental invalidation: editing an imported const updates the importing file's indexed setting!
    write(
      'frontend/src/components/study/GitHubStarModal.vue',
      [
        '<template><div/></template>',
        '<script>',
        'export const GITHUB_STAR_PROMPT_DISMISSED_KEY = "github.starPrompt.v2";',
        'export const GITHUB_STAR_PROMPT_ENABLED_KEY = "app.study.githubStarPrompt.enabled";',
        'export default { name: "GitHubStarModal" };',
        '</script>',
      ].join('\n'),
    )
    update()
    const updatedSettings = db
      .prepare("SELECT ref FROM fact WHERE file='frontend/src/components/Study.vue' AND ref LIKE 'setting:%'")
      .all()
      .map((r) => r.ref)
    assert(updatedSettings.includes('setting:github.starPrompt.v2'))
    assert(!updatedSettings.includes('setting:github.starPrompt.dismissed'))
  })

  test('ignores local test helper createSocket and framework-base Socket.js dynamic dispatch warnings', (t) => {
    const { db, write, update } = makeFixture(t)
    write(
      'backend/webserver/Socket.js',
      [
        'class Socket {',
        '  createSocket(eventName, fn) { this.socket.on(eventName, fn); }',
        '  hasAccess(right) { return this.models["user_role"].hasAccessByUserRoles(this.roles, right); }',
        '  sendTable(tableName) { return this.models[tableName].getAll(); }',
        '}',
        'module.exports = Socket;',
      ].join('\n'),
    )
    write(
      'backend/tests/unit/socket.doc.test.js',
      [
        'function createSocket(opts) { return opts; }',
        'const s = createSocket({ userId: 1 });',
      ].join('\n'),
    )
    update()
    const warnings = db.prepare("SELECT file, ref FROM fact WHERE ref LIKE 'warning:%'").all()
    assert.equal(warnings.length, 0, 'Unexpected warnings: ' + JSON.stringify(warnings))
  })
})

test.describe('security idioms, semantic-first docs, and @careAccess surfacing', () => {
  test('recognizes CARE access guards, self-scoped writes, and flags genuine unprotected writes', (t) => {
    const { db, root, write, update } = makeFixture(t)
    write(
      'backend/webserver/sockets/study.js',
      [
        'const Socket = require("../Socket.js");',
        'class StudySocket extends Socket {',
        '  /** @careAccess Requires manageStudies permission for bulk mutations. */',
        '  /** @careInvariant Closed timestamp is cleared on reopen. */',
        '  async closeBulk(data, options) {',
        '    await this.hasManageStudiesPermission();',
        '    await this.models["study"].updateById(data.id, { closed: true }, { transaction: options.transaction });',
        '  }',
        '  async updateCollab(data, options) {',
        '    await this.assertWriteAccess("collab", data.id, options);',
        '    await this.models["collab"].updateById(data.id, { ts: 1 }, { transaction: options.transaction });',
        '  }',
        '  async deleteTemplate(data, options) {',
        '    const tpl = await this.models["template"].getById(data.id);',
        '    if (tpl.userId !== this.userId) throw new Error("denied");',
        '    await this.models["template"].deleteById(data.id, { transaction: options.transaction });',
        '  }',
        '  async addStat(data) {',
        '    const entry = { userId: this.userId, action: data.action };',
        '    await this.models["statistic"].create(entry);',
        '  }',
        '  async unsafeWrite(data, options) {',
        '    await this.models["study"].updateById(data.id, { name: data.name }, { transaction: options.transaction });',
        '  }',
        '  init() {',
        '    this.createSocket("studyCloseBulk", this.closeBulk, {}, true);',
        '    this.createSocket("collabUpdate", this.updateCollab, {}, true);',
        '    this.createSocket("templateDelete", this.deleteTemplate, {}, true);',
        '    this.createSocket("statsAdd", this.addStat, {}, false);',
        '    this.createSocket("studyUnsafeWrite", this.unsafeWrite, {}, true);',
        '  }',
        '}',
        'module.exports = StudySocket;',
      ].join('\n'),
    )
    update()

    const accessWarnings = db
      .prepare("SELECT line, txt FROM fact WHERE file='backend/webserver/sockets/study.js' AND ref='warning:access'")
      .all()
    assert.equal(accessWarnings.length, 1, 'Expected only unsafeWrite to trigger warning:access')
    assert.equal(accessWarnings[0].line, 23)

    // Semantic-first: no tag-drift warnings for absent mirrored tags!
    const driftWarnings = db
      .prepare("SELECT * FROM fact WHERE file='backend/webserver/sockets/study.js' AND ref='warning:tag-drift'")
      .all()
    assert.equal(driftWarnings.length, 0)

    // But a STALE explicit mirrored tag is still caught!
    const staleSrc = [
      'class S extends Socket {',
      '  /** @socketEvent oldWrongName */',
      '  async run() {}',
      '  init() { this.createSocket("realEventName", this.run, {}, false); }',
      '}',
    ].join('\n')
    const docsRes = inspectDocs('backend/webserver/sockets/stale.js', staleSrc)
    assert(docsRes.problems.some((p) => p.kind === 'tag-drift' && /Stale/.test(p.txt)))

    // plan() surfaces @careInvariant and @careAccess prominently!
    const p = plan(db, 'study.js closeBulk', { root, lines: 36, chars: 2800 })
    assert.match(p.text, /Access Requires manageStudies permission/)

    // patch-analyze recognizes hasManageStudiesPermission & assertWriteAccess
    const src = fs.readFileSync(path.join(root, 'backend/webserver/sockets/study.js'), 'utf8')
    const { asts } = checkSyntax('backend/webserver/sockets/study.js', src)
    const findings = auditRisks(
      'backend/webserver/sockets/study.js',
      src,
      { added: src.split('\n').map((text, i) => ({ line: i + 1, text })) },
      asts,
    )
    const advisories = findings.filter((f) => f.code === 'socket-access-advisory')
    assert(!advisories.some((f) => /closeBulk|updateCollab/.test(f.message)))
    assert(advisories.some((f) => /unsafeWrite/.test(f.message)))
  })
})

test.describe('ranking, hub de-biasing, Vue composition, and intent routing', () => {
  test('damps high-in-degree basic/ primitives, routes stepper modal -> child step, and uses import+call synergy', (t) => {
    const { db, write, update } = makeFixture(t)
    write(
      'frontend/src/basic/Table.vue',
      '<template><table><Pagination /></table></template><script>import Pagination from "./table/Pagination.vue"; export default { name: "BasicTable", components: { Pagination }, props: { columns: Array } }</script>',
    )
    write(
      'frontend/src/basic/table/Pagination.vue',
      '<template><div class="pagination-nav"><button>Next</button></div></template><script>export default { name: "Pagination", props: { totalPages: Number } }</script>',
    )
    // Make BasicTable a high-in-degree hub (>= 6 importers)
    for (let i = 1; i <= 7; i++) {
      write(
        `frontend/src/components/dashboard/List${i}.vue`,
        '<template><BasicTable /></template><script>import BasicTable from "@/basic/Table.vue"; export default { components: { BasicTable } }</script>',
      )
    }
    write(
      'frontend/src/basic/modal/StepperModal.vue',
      '<template><div class="stepper"><slot name="step"/></div></template><script>export default { name: "StepperModal" }</script>',
    )
    for (let i = 1; i <= 6; i++) {
      write(
        `frontend/src/components/dashboard/Wizard${i}.vue`,
        '<template><StepperModal /></template><script>import StepperModal from "@/basic/modal/StepperModal.vue"; export default { components: { StepperModal } }</script>',
      )
    }
    write(
      'frontend/src/components/dashboard/study/AssignmentModal.vue',
      [
        '<template><StepperModal><AssignmentSelectionStep /><ConfirmationStep /></StepperModal></template>',
        '<script>',
        'import StepperModal from "@/basic/modal/StepperModal.vue";',
        'import AssignmentSelectionStep from "./assignment/AssignmentSelectionStep.vue";',
        'import ConfirmationStep from "./assignment/ConfirmationStep.vue";',
        'export default { name: "AssignmentModal", components: { StepperModal, AssignmentSelectionStep, ConfirmationStep } };',
        '</script>',
      ].join('\n'),
    )
    write(
      'frontend/src/components/dashboard/study/assignment/AssignmentSelectionStep.vue',
      [
        '<template><BasicTable :columns="submissionColumns" /></template>',
        '<script>',
        'import BasicTable from "@/basic/Table.vue";',
        'export default {',
        '  name: "AssignmentSelectionStep",',
        '  components: { BasicTable },',
        '  computed: { submissionColumns() { return [{ name: "Group ID", key: "groupId" }, { name: "Name", key: "name" }]; } }',
        '};',
        '</script>',
      ].join('\n'),
    )
    write(
      'frontend/src/components/dashboard/study/assignment/ConfirmationStep.vue',
      '<template><div>Confirm</div></template><script>export default { name: "ConfirmationStep" }</script>',
    )
    // Package import + call synergy vs unrelated namesake method
    write(
      'frontend/src/components/dashboard/documents/UploadModal.vue',
      [
        '<template><div/></template>',
        '<script>',
        'import * as pdfjsLib from "pdfjs-dist";',
        'export default { name: "UploadModal", methods: { async upload(f) { const buf = await f.arrayBuffer(); return pdfjsLib.getDocument(buf); } } };',
        '</script>',
      ].join('\n'),
    )
    write(
      'backend/webserver/sockets/document.js',
      [
        'class DocumentSocket {',
        '  async getDocument(data) { return data; }',
        '  init() { this.createSocket("documentAdd", this.getDocument, {}, true); }',
        '}',
        'module.exports = DocumentSocket;',
      ].join('\n'),
    )
    // Generic `search` icon vs domain-qualified pdfViewer
    write(
      'frontend/src/basic/table/Search.vue',
      '<template><i class="bi-search" /></template><script>export default { name: "TableSearch" }</script>',
    )
    write(
      'frontend/src/components/annotator/pdfViewer/Highlights.vue',
      '<template><div class="pdf-highlight"/></template><script>export default { name: "Highlights", props: { pageId: Number } }</script>',
    )
    update()

    // 1. Pagination.vue beats high-in-degree BasicTable.vue!
    const pag = rankFiles(db, '[BUG] Hide pagination buttons when there is only one page')
    assert.equal(pag.chosen[0].file, 'frontend/src/basic/table/Pagination.vue')

    // 2. StepperModal host routes to AssignmentSelectionStep.vue (and ui:column:groupId is indexed!)
    const colFact = db
      .prepare("SELECT * FROM fact WHERE file='frontend/src/components/dashboard/study/assignment/AssignmentSelectionStep.vue' AND ref='ui:column:groupId'")
      .get()
    assert(colFact, 'ui:column:groupId should be indexed')
    const step = rankFiles(
      db,
      '[BUG] Remove Group ID from Create Assignment Modal\nIn submission selection step, remove groupId column.',
    )
    assert(
      step.chosen.slice(0, 2).some((c) => c.file.endsWith('AssignmentSelectionStep.vue')),
      'Expected AssignmentSelectionStep.vue in top-2, got ' + step.chosen.map((c) => c.file).join(', '),
    )

    // 3. Import + call synergy (`pdfjs-dist` + `getDocument` + `arrayBuffer`) beats unrelated `symbol:getDocument`
    const pdfUpload = rankFiles(
      db,
      '[BUG] PDF upload fails after pdfjs-dist 6 because getDocument no longer accepts a raw ArrayBuffer\nReads file with `arrayBuffer()` before `documentAdd` is sent.',
    )
    assert.equal(pdfUpload.chosen[0].file, 'frontend/src/components/dashboard/documents/UploadModal.vue')

    // 4. Domain-qualified `pdfviewer` + `highlights` beats generic `basic/table/Search.vue`
    const hl = rankFiles(db, '[BUG] Pdfviewer search highlights mismatch\nSearch highlight overlay in PDF viewer.')
    assert.equal(hl.chosen[0].file, 'frontend/src/components/annotator/pdfViewer/Highlights.vue')
  })

  test('deduplicates repeated explicit file paths and prioritizes title-named config files', (t) => {
    const { db, write, update } = makeFixture(t)
    write(
      'backend/webserver/Server.js',
      'class Server { handleShutdown() { return true; } }\nmodule.exports = Server;\n',
    )
    write(
      'backend/webserver/sockets/statistic.js',
      'class StatisticSocket { _flushStats() { return true; } }\nmodule.exports = StatisticSocket;\n',
    )
    write('files/sdf/skill_eic.yaml', 'name: skill_eic\noutput:\n  example: {}\n')
    write('backend/webserver/services/nlp.js', 'const yaml = require("js-yaml");\nclass NLPService { loadFallbacks() { return yaml; } }\n')
    update()

    const stats = rankFiles(
      db,
      '[BUG] Statistics lost on reconnect\nSee backend/webserver/Server.js and backend/webserver/Server.js and backend/webserver/sockets/statistic.js (`_flushStats`, `handleShutdown`).',
    )
    assert.equal(stats.chosen[0].file, 'backend/webserver/sockets/statistic.js')

    const yamlIssue = rankFiles(
      db,
      '[BUG] NLP fallback skill skill_eic fails to load after js-yaml 5 update\n`files/sdf/skill_eic.yaml` fails in `services/nlp.js:2`.',
    )
    assert.equal(yamlIssue.chosen[0].file, 'files/sdf/skill_eic.yaml')
  })
})
