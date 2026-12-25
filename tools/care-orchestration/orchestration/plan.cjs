'use strict'
const { locate } = require('../core/compact.cjs')
const { graph } = require('../core/graph.cjs')
const choices = [
  'targets',
  'read',
  'flow',
  'impact',
  'pattern',
  'related-tests',
  'behavior',
  'callers',
  'tests',
]

function select(text, rows, requested, rich = false) {
  if (requested !== undefined) {
    const list = String(requested).split(',')
    if (list.some((x) => !choices.includes(x))) throw Error('Use --with=' + choices.join(','))
    return [...new Set(['targets', ...list])]
  }
  const ops = ['targets']
  if (!rows.length) return ops
  const topic = text.split(/\r?\n/)[0]
  if (rich) ops.push('read')
  if (rows[0]?.ref?.startsWith('event:') || /\b(?:broadcast|socket|transaction|sync)\b/i.test(topic))
    ops.push('flow')
  else if (/schema|migration|rename|column|permission/i.test(topic)) ops.push('impact')
  else if (!rich) ops.push('read')
  if (/bug|regress|test\b/i.test(topic)) ops.push('related-tests')
  return ops
}

// Prefer a literal named in the issue inside the top file over its component header.
function anchor(db, row, text) {
  // A longer identifier may share words while implementing a different action.
  if (row.ref?.startsWith('literal:')) {
    const title =
      ' ' +
      text
        .split(/\r?\n/)[0]
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ') +
      ' '
    const words = require('../reviewed/extract.cjs').words
    const phrase = (ref) => words(ref.slice(8)).join(' ')
    const current = phrase(row.ref)
    if (!title.includes(' ' + current + ' ')) {
      const candidates = db
        .prepare(
          "select file,line,ref from fact where file=? and ref like 'literal:%' and line between ? and ? order by line",
        )
        .all(row.file, row.line - 45, row.line + 45)
      const matches = candidates.filter((r) => {
        const name = phrase(r.ref)
        return (
          name.includes(' ') &&
          name.split(' ').every((w) => current.split(' ').includes(w)) &&
          title.includes(' ' + name + ' ')
        )
      })
      if (matches.length)
        return matches.sort(
          (a, b) =>
            phrase(b.ref).length - phrase(a.ref).length ||
            Math.abs(a.line - row.line) - Math.abs(b.line - row.line),
        )[0]
    }
  }
  if (!row.ref?.startsWith('component:')) return row
  const lookup = db.prepare(
    'select file,line,ref from fact where file=? and ref in (?,?,?) order by line limit 1',
  )
  for (const [, name] of [...text.matchAll(/`([a-zA-Z_$][\w$]{3,70})`/g)].slice(0, 12)) {
    const hit = lookup.get(row.file, 'event:' + name, 'symbol:' + name, 'literal:' + name)
    if (hit) return hit
  }
  return row
}

function plan(db, input, budget, requested) {
  const text = input.trim().slice(0, 24000)
  const leading = locate(db, text, { lines: 3, chars: 270 })
  const ops = select(text, leading.rows, requested, budget.lines >= 18)
  const rows = leading.rows.slice()
  if (!rows.length) return { text: leading.text, commands: ['targets'], missing: ops.slice(1) }
  const first = anchor(db, rows[0], text)
  if (first !== rows[0]) rows[0] = first
  const loc = (r) => r.file + ':' + r.line
  const out = [],
    seen = new Set(),
    missing = []
  const auto = requested === undefined
  const info =
    auto || ops.includes('tests') || ops.includes('callers')
      ? require('./evidence.cjs').evidence(db, budget.root, text, rows, budget)
      : null
  const cap = auto && budget.chars >= 128 ? budget.chars - 20 : budget.chars
  function put(line, id = line) {
    if (seen.has(id) || out.length >= budget.lines || [...out, line].join('\n').length > cap) return false
    seen.add(id)
    out.push(line)
    return true
  }
  for (const r of rows) {
    const label = /^(symbol|event|field|literal|style|ui|state):/.test(r.ref) ? ' ' + r.ref.slice(0, 64) : ''
    const lc = budget.lines >= 18 && info?.lineCounts?.[r.file] ? ' (' + info.lineCounts[r.file] + 'L)' : ''
    if (!put(loc(r) + lc + label, loc(r))) if (!put(loc(r) + label, loc(r))) put(loc(r), loc(r))
  }
  if (!out.length) return { text: 'Increase context budget.', commands: ops, missing: ops }
  if (info) {
    const add = (name, line, id) => {
      if (!line || !put(line, id)) return false
      if (!ops.includes(name)) ops.push(name)
      return true
    }
    if (auto && info.doc) add('behavior', info.doc)
    if (auto && info.sections) add('sections', info.sections)
    if (auto && info.sections2) add('sections', info.sections2)
    if (auto && info.contract) add('contract', info.contract)
    if (auto && info.helpers) add('helpers', info.helpers)
    if (auto && info.state) add('state', info.state)
    if (auto ? ops.includes('read') : ops.includes('callers')) {
      let included = false
      for (const r of info.callers) {
        const index = out.findIndex((l) => l.split(' ')[0] === loc(r))
        if (index >= 0) {
          const suffix = ' renders' + r.suffix
          if (out.join('\n').length + suffix.length <= cap) {
            out[index] += suffix
            included = true
            if (!ops.includes('callers')) ops.push('callers')
          }
        } else if (add('callers', 'renders ' + loc(r) + r.suffix, loc(r))) included = true
      }
      if (auto && included && info.guard && out.join('\n').length + info.guard.length + 3 <= cap)
        out[0] += ' · ' + info.guard
      if (!auto && !included) missing.push('callers')
    }
    if ((auto || ops.includes('tests')) && !add('tests', info.tests) && !auto) missing.push('tests')
  }
  if (auto && budget.lines >= 18 && !first.file.startsWith('patterns/')) {
    const subject = /^(event|model|subs):/.test(first.ref) ? first.ref : first.file
    const hint = graph(db, 'pattern', subject, { lines: 1, chars: 240 })
    if (hint && !hint.startsWith('No static') && put('Observed ' + hint)) ops.push('pattern')
  }
  if (auto && leading.confidence === 'low') {
    const hint = leading.fallbackTerm ? ' · try: node care.cjs search "' + leading.fallbackTerm + '"' : ''
    put('Confidence: low' + hint)
  }
  if (auto) {
    for (const r of rows.slice(0, 2)) {
      const i = out.findIndex((l) => l.split(' ')[0] === loc(r))
      if (i < 0) continue
      const map = require('./outline.cjs').outline(db, text, r)
      if (!map) continue
      const suffix = ' · ' + map
      if (out.join('\n').length + suffix.length + 20 <= budget.chars) out[i] += suffix
    }
  }
  const keys = rows.filter((r) => /^(event|symbol|field|column|model|component):/.test(r.ref))
  const best =
    (first.ref?.startsWith('event:') ? first : null) ||
    keys.find((r) => r.file === first.file) ||
    keys[0] ||
    first
  for (const op of ops.slice(1)) {
    if (
      ['tests', 'callers', 'state', 'sections', 'contract', 'helpers'].includes(op) ||
      (auto && ['behavior', 'pattern'].includes(op))
    )
      continue
    const before = out.length
    if (op === 'read') {
      const key = loc(first)
      if (out[0].startsWith(key) && !first.file.startsWith('patterns/')) {
        const start =
          first.ref.startsWith('literal:') || first.ref.startsWith('ui:')
            ? Math.max(1, first.line - 3)
            : first.line
        const defaultWin = budget.lines >= 18 ? 12 : 5
        const lines =
          info?.snippet ||
          require('../core/compact.cjs')
            .excerpt(db, budget.root, first.file + ':' + start + '-' + (start + defaultWin), {
              chars: budget.lines >= 18 ? 1400 : 620,
              lines: budget.lines >= 18 ? 16 : 8,
            })
            .split('\n')
            .slice(1)
        for (const line of lines) {
          if (
            !/^(?:\d+ |… rest: )/.test(line) ||
            !put('  ' + (info?.snippet ? line : line.replace(/^(\d+)\s+/, '$1 ')))
          )
            break
        }
      }
    } else if (op === 'behavior') {
      const raw = ['CARE preview ' + leading.route, ...rows.map((r) => loc(r) + ' ' + r.ref)].join('\n')
      const extra = require('../hybrid/behavior/local.cjs').enrich(db, budget.root, raw, 1800)
      for (const line of extra.split('\n')) if (line.startsWith('Doc ')) put(line)
    } else {
      const key = op === 'pattern' && !/^(event|model|subs):/.test(first.ref) ? first.file : best.ref
      const hits = graph(db, op, key, { lines: 6, chars: 900 })
      for (const line of hits.split('\n')) {
        const match = line.match(/^(.+?:\d+) /)
        if (!match || seen.has(match[1])) continue
        // Shared model access alone does not establish a regression test for an event.
        if (
          op === 'related-tests' &&
          !key.startsWith('model:') &&
          line.slice(match[0].length).startsWith('model:')
        )
          continue
        put(op + ' ' + line, match[1])
        if (out.length >= before + 2) break
      }
    }
    if (before === out.length) missing.push(op)
  }
  // Keep excerpt lines directly under their source location.
  const excerpt = out.filter((line) => line.startsWith('  '))
  const body = [out[0], ...excerpt, ...out.slice(1).filter((line) => !line.startsWith('  '))]
  return {
    text: body.join('\n'),
    commands: ops,
    missing,
    confidence: leading.confidence || 'high',
    fallbackTerm: leading.fallbackTerm || '',
  }
}
module.exports = { plan, select }
