'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { open, refresh } = require('../reviewed/indexer.cjs')
const { graph } = require('./graph.cjs')
const { plan } = require('../orchestration/plan.cjs')
const { rankFiles } = require('../ranking/rank.cjs')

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
    update: () => refresh(db, root, { cache: path.join(dir, 'cache'), strict: true }),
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
