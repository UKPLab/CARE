'use strict'
const path = require('node:path').posix
const { patterns } = require('./patterns.cjs')

const tests = (r) =>
  /^(test|flow):/.test(r.ref) || /(?:^|\/)(?:__tests__|tests?)(?:\/|$)|\.(test|spec)\./.test(r.file)
const socket = (r) => r.ref.startsWith('event:') && /\bcreateSocket .* handler /.test(r.txt)
const value = (ref) => ref.slice(ref.indexOf(':') + 1)
const clip = (s, n) => (s.length <= n ? s : s.slice(0, n - 1) + '…')

function graph(db, op, key, { root, lines = 5, chars = 500 } = {}) {
  key = String(key).trim().replaceAll('\\', '/')
  const candidates = []
  function put(rank, row, label) {
    candidates.push({ rank, loc: row.file + ':' + row.line, label: label.replace(/\s+/g, ' ') })
  }
  const exact = db.prepare('SELECT * FROM fact WHERE ref=? ORDER BY file,line,id LIMIT 400')
  const incoming = db.prepare(
    'SELECT f.* FROM edge e JOIN fact f ON f.id=e.id WHERE e.ref=? ORDER BY f.file,f.line,f.id LIMIT 500',
  )
  const out = db.prepare('SELECT ref FROM edge WHERE id=? ORDER BY ref')
  const range = db.prepare(
    "SELECT * FROM fact WHERE file=? AND line BETWEEN ? AND ? AND ref LIKE 'event:%' ORDER BY line,id LIMIT 12",
  )
  const typed = key.includes(':')
  const ref = typed
    ? key
    : key.includes('/')
      ? 'file:' + key
      : ['event', 'symbol', 'model', 'field', 'column', 'component', 'callback']
          .map((k) => k + ':' + key)
          .find((k) => exact.get(k)) || 'symbol:' + key
  const name = value(ref)
  const field = /^(field|column):/.test(ref)
  const symbol = /^(symbol|callback):/.test(ref)
  const defs = field ? [...exact.all('field:' + name), ...exact.all('column:' + name)] : exact.all(ref)
  const files = new Set(),
    events = new Set(),
    models = new Set()
  const impact = op === 'impact'
  const testMode = op === 'related-tests'
  const addEvent = (k) => {
    if (!k.startsWith('event:?') && events.size < 12) events.add(k)
  }
  const links = (r) => out.all(r.id).map((x) => x.ref)

  if (op === 'pattern') {
    const paths = defs.filter((r) => !tests(r)).map((r) => r.file)
    if (ref.startsWith('file:')) paths.push(name)
    patterns(db, key, paths, put)
  } else {
    if (ref.startsWith('event:')) addEvent(ref)
    if (ref.startsWith('model:')) models.add(ref)
    if (field && defs.length) models.add('model:' + name.split('.')[0])
    for (const r of defs.filter((r) => !tests(r))) {
      if (/^(event|model):/.test(ref)) continue
      files.add(r.file)
      if (!testMode) put(0, r, symbol ? r.ref : r.ref + ' ' + clip(r.txt, 60))
      if (symbol || ref.startsWith('component:') || ref.startsWith('file:')) {
        const end = symbol ? Number(r.txt.match(/\bL\d+-(\d+)/)?.[1] || r.line) : 1e9
        if (!symbol && !ref.startsWith('file:') && !r.txt.includes('Vue component')) continue
        for (const e of range.all(r.file, r.line, end)) addEvent(e.ref)
      }
    }
    function detail(r, rank) {
      if (r.ref.startsWith('model:')) {
        if (models.size < 8) models.add(r.ref)
        const method = r.txt.match(/models(?:\.\w+|\[[^\]]+\])\.(\w+)/)?.[1]
        const tx = /\btransaction\b/.test(r.txt) ? ' transaction' : ''
        if (!testMode)
          put(
            rank + (method && /^(?:get|find|count)/i.test(method) ? 1 : 0),
            r,
            r.ref + (method ? '.' + method + tx : ' ' + r.txt),
          )
      } else if (!testMode && /^(access|tx|warning):/.test(r.ref)) {
        put(
          rank + (r.ref.startsWith('warning:') ? 4 : r.ref.startsWith('tx:') ? 2 : 0),
          r,
          r.ref.startsWith('access:') ? r.ref : r.ref + ' ' + r.txt,
        )
      }
    }
    if (symbol) {
      const owners = new Set(files)
      for (const r of incoming.all('symbol:' + name)) {
        if (tests(r)) continue
        if (r.ref.toLowerCase() === 'call:' + name.toLowerCase()) {
          if (!testMode) put(impact ? 1 : 8, r, 'caller? ' + r.txt)
          if (owners.has(r.file)) {
            const caller = r.txt.split(' ')[0]
            for (const e of incoming.all('symbol:' + caller)) {
              if (socket(e) && e.file === r.file) addEvent(e.ref)
            }
          }
        } else if (owners.has(r.file)) {
          if (socket(r) && r.txt.includes(' handler ' + name + ' ')) addEvent(r.ref)
          else if (r.txt.startsWith(name + ' ')) detail(r, 3)
        }
      }
    }
    function test(r, via, rank) {
      if (!tests(r)) return
      const title = r.ref.startsWith('test:')
        ? value(r.ref)
        : r.ref.startsWith('flow:')
          ? r.txt.match(/#\d+/)?.[0] || ''
          : r.ref
      put(rank + (r.ref.startsWith('test:') ? 0 : r.ref.startsWith('flow:') ? 1 : 2), r, via + ' ' + title)
    }
    function modelRows(model, reverse) {
      for (const r of exact.all(model)) {
        if (tests(r)) {
          if (testMode) test(r, model, 4)
        } else if (r.txt.includes('.init tableName=')) {
          files.add(r.file)
          if (!testMode) put(reverse ? 1 : 4, r, model + ' schema')
        } else if (reverse && !r.file.includes('/db/models/')) {
          const via = links(r).filter((x) => x.startsWith('event:'))
          via.forEach(addEvent)
          if (!testMode)
            put(via.length ? 2 : 6, r, (field ? 'model only? ' : '') + (via.join(' ') || model) + ' ' + r.txt)
        }
      }
      if (reverse && !testMode) {
        for (const r of incoming.all(model)) {
          if (/^(subs|migration):/.test(r.ref)) put(3, r, (field ? 'model only? ' : '') + r.ref + ' ' + r.txt)
        }
      }
    }
    for (const m of models) modelRows(m, field || ref.startsWith('model:'))
    const known = new Set(models)
    for (const event of events) {
      const rows = exact.all(event)
      const emitters = rows.filter((r) => !tests(r) && r.file.startsWith('frontend/'))
      for (const r of rows) {
        if (tests(r)) {
          if (testMode) test(r, event, 0)
          continue
        }
        files.add(r.file)
        if (socket(r)) {
          const handler = r.txt.split(' handler ')[1].replace('useTransaction=', 'tx=')
          if (!testMode) put(1, r, (field ? 'model only? ' : '') + event + ' → ' + handler)
          // A local helper may contain the actual write. Require a same-file definition.
          const method = handler.split(' ')[0]
          for (const call of incoming
            .all('symbol:' + method)
            .filter(
              (c) => c.file === r.file && c.ref.startsWith('call:') && c.txt.startsWith(method + ' → this.'),
            )
            .slice(0, 12)) {
            const helper = value(call.ref)
            if (!exact.all('symbol:' + helper).some((h) => h.file === r.file)) continue
            const facts = incoming
              .all('symbol:' + helper)
              .filter(
                (h) =>
                  h.file === r.file && h.txt.startsWith(helper + ' ') && /^(model|access|tx):/.test(h.ref),
              )
            if (facts.length && !testMode) put(3, call, 'via? ' + helper)
            for (const h of facts) detail(h, 4)
          }
        } else if (testMode) continue
        else if (emitters.includes(r)) {
          put(impact || emitters[0] === r ? 2 : 8, r, event + ' ' + r.txt.split(' this.$socket')[0])
        } else put(6, r, event + ' ' + r.txt)
      }
      for (const r of incoming.all(event)) {
        if (tests(r)) {
          if (testMode || impact) test(r, event, testMode ? 0 : 5)
        } else if (r.ref.startsWith('event:')) {
          if (!testMode) put(5, r, 'emits? ' + r.ref)
        } else detail(r, 3)
      }
    }
    for (const m of models) if (!known.has(m)) modelRows(m, false)
    if (testMode) {
      if (symbol) for (const r of exact.all('call:' + name)) test(r, 'call? ' + name, 2)
      for (const file of [...files].slice(0, 32)) {
        for (const r of incoming.all('file:' + file)) test(r, 'import? ' + path.basename(file), 6)
      }
    }
  }
  const seen = new Set(),
    result = []
  let left = Math.max(0, Math.floor(chars))
  for (const { loc, label } of candidates.sort((a, b) => a.rank - b.rank)) {
    const id = testMode ? loc.slice(0, loc.lastIndexOf(':')) : loc + ' ' + label.split(' ')[0]
    if (seen.has(id) || result.length >= lines) continue
    const width = Math.min(110, left - loc.length - 1)
    if (width < Math.min(label.length, 15)) continue
    const line = loc + ' ' + clip(label, width)
    result.push(line)
    left -= line.length + 1
    seen.add(id)
  }
  return (
    result.join('\n') ||
    (lines > 0
      ? 'No static lead in budget. Check source for dynamic references.'.slice(0, Math.max(0, chars))
      : '')
  )
}

module.exports = { graph }
