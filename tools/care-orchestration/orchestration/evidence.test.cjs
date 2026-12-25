'use strict'
const test = require('node:test'),
  assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os')
const { open, refresh } = require('../hybrid/indexer.cjs')
const { rangeBudget, readRanges } = require('../cli/ranges.cjs')
const { resolve } = require('../core/github-issue.cjs')
const { plan } = require('./plan.cjs')
const { testing, evidence } = require('./evidence.cjs')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'care-facts-')),
  root = path.join(temp, 'src')
function add(file, text) {
  const f = path.join(root, file)
  fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(f, text)
}
const form = 'frontend/src/shared/Card.vue'
add(
  form,
  '<template>\n<!-- <form invalid> -->\n<form v-if="open"></form>\n</template>\n<script>\nexport default {\nname: "MyCard",\nmethods:{show(){return this.visible}}\n}\n</script>',
)
for (const [name, target] of [
  ['Parent', './shared/Card.vue'],
  ['Decoy', './other/Card.vue'],
  ['Admin', '@/shared/Card.vue'],
]) {
  add(
    'frontend/src/' + name + '.vue',
    '<template><MyCard :visible="true" @submit.prevent="save" /></template>\n<script>\nimport MyCard from "' +
      target +
      '";\nexport default {name:"' +
      name +
      '",components:{MyCard}}\n</script>',
  )
}
add(
  'frontend/package.json',
  JSON.stringify({
    scripts: { 'test:unit': 'node --test tests/*.test.js' },
    devDependencies: { 'happy-dom': '^1' },
  }),
)
add('backend/package.json', JSON.stringify({ scripts: { test: 'jest', pretest: 'reset-private-db' } }))
add(
  'only.js',
  '/** @careInvariant Keep pending changes. */\nfunction rememberChoice(){\n return 1\n}\nfunction stranger(){}',
)
add('long.js', 'function paint(){\n' + Array.from({ length: 21 }, (_, n) => '  // ' + n).join('\n') + '\n}\n')
add(
  'frontend/src/Menu.vue',
  [
    '<template><div/></template>',
    '<script>',
    'export default {name:"ChoiceMenu", methods:{',
    'buttons(){',
    'if(!this.showAll){',
    'this.showDetails()',
    '}',
    'this.action("copyRow")',
    '}',
    '}}',
    '</script>',
  ].join('\n'),
)
add(
  'frontend/src/Panel.vue',
  '<template><ChoiceMenu :show-all="true"/></template>\n<script>\nimport ChoiceMenu from "./Menu.vue";\nexport default {components:{ChoiceMenu}}\n</script>',
)
const db = open(':memory:')
refresh(db, root, { cache: path.join(temp, 'facts') })
test.after(() => {
  db.close()
  fs.rmSync(temp, { recursive: true, force: true })
})
const budget = { root, lines: 10, chars: 920 }
test('only actual parent imports are surfaced with relevant attributes', () => {
  const e = evidence(db, root, 'Check Parent submit and <form>', [
    { file: form, line: 7, ref: 'literal:MyCard' },
  ])
  assert.equal(e.callers.length, 2)
  assert.equal(e.callers[0].file, 'frontend/src/Parent.vue')
  assert(e.callers.every((c) => c.suffix.includes(':visible="true"') && !c.file.includes('Decoy')))
  assert.match(e.callers[0].suffix, /@submit.prevent="save"/)
  assert.doesNotMatch(e.callers[1].suffix, /submit/)
  assert.deepEqual(e.snippet, ['3 <form v-if="open"></form>'])
  assert.match(e.tests, /test:unit \(node --test\), happy-dom/)
})
test('test hints never echo or execute hook bodies and stale manifests are omitted', () => {
  const hint = testing(db, root, 'backend/job.js')
  assert.match(hint, /inspect hooks/)
  assert.doesNotMatch(hint, /reset-private-db/)
  const f = path.join(root, 'backend/package.json'),
    old = fs.readFileSync(f)
  try {
    add('backend/package.json', '{}')
    assert.equal(testing(db, root, 'backend/job.js'), undefined)
  } finally {
    fs.writeFileSync(f, old)
  }
})
test('automatic source notes stay local to the target, explicit requests remain selective', () => {
  const r = plan(db, 'only.js rememberChoice', budget)
  assert.match(r.text, /Keep pending changes/)
  assert.match(r.text, /return 1/)
  assert.doesNotMatch(r.text, /stranger/)
  assert(!plan(db, 'only.js rememberChoice', budget, 'targets').text.includes('Keep pending'))
  const other = plan(db, 'only.js rememberChoice', budget, 'tests,callers')
  assert.deepEqual(other.missing.sort(), ['callers', 'tests'])
  const caller = plan(db, form + ' MyCard Parent submit', budget, 'callers,tests')
  assert.match(caller.text, /Parent.vue/)
  assert.match(caller.text, /test:unit/)
  assert(!caller.text.includes('Decoy'))
  for (const lines of [1, 2, 4, 10])
    for (const chars of [64, 125, 920]) {
      const result = plan(db, form + ' MyCard Parent submit', { root, lines, chars })
      assert(result.text.length <= chars && result.text.split('\n').length <= lines)
    }
})
test('an exact bounded method range finishes in one read while unrelated and explicit limits stay small', () => {
  const keys = ['long.js:1-23']
  const [lines, chars] = rangeBudget(db, keys)
  assert.equal(lines, 24)
  assert.deepEqual(rangeBudget(db, ['long.js:2-23']), [23, 2900])
  assert.deepEqual(rangeBudget(db, ['long.js:1-10']), [16, 1300])
  assert.equal(
    readRanges(db, root, keys, { lines, chars }),
    'long.js:1-23\n' + fs.readFileSync(path.join(root, 'long.js'), 'utf8').trimEnd(),
  )
  assert.match(readRanges(db, root, keys, { lines: 6, chars }), /more:/)
})
test('issue requests retrieve fresh data, abort on errors and honor offline', (t) => {
  const old = process.env.CARE_OFFLINE
  delete process.env.CARE_OFFLINE
  t.after(() => {
    if (old === undefined) delete process.env.CARE_OFFLINE
    else process.env.CARE_OFFLINE = old
  })
  let n = 0
  const run = (_, args) => {
    const number = Number(args.at(-1).split('/').at(-1))
    return JSON.stringify({
      number,
      html_url: 'https://github.com/UKPLab/CARE/issues/' + number,
      title: 'revision ' + ++n,
      body: '',
    })
  }
  assert.equal(resolve('12', { run }).issue.title, 'revision 1')
  assert.equal(resolve('12', { run }).issue.title, 'revision 2')
  assert.throws(
    () =>
      resolve('12', {
        run: () => {
          throw Error('network')
        },
      }),
    /Cannot read/,
  )
  assert.throws(() => resolve('12', { offline: true, run }), /disabled/)
  assert.equal(n, 2)
})
test('an adjacent conditional has explicit boundaries and is separate from the target', () => {
  const row = { file: 'frontend/src/Menu.vue', line: 8, ref: 'literal:copyRow' }
  const e = evidence(db, root, 'copyRow', [row])
  assert.match(e.guard, /adjacent if \(!this.showAll\)@5-7 .*statement@8-8/)
  assert.equal(evidence(db, root, 'copyRow', [{ ...row, line: 6 }]).guard, undefined)
})
