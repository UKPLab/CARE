'use strict'
const { hash, limits } = require('./reads.cjs')
const { graph } = require('./graph.cjs')
const { words } = require('./extract.cjs')
const { rankFiles } = require('./rank.cjs')
const { behavior } = require('./evidence.cjs')

// A typed key is an exact request. Never silently broaden a miss into prose.
function lookup(db, text) {
  const typed =
    /^(symbol|event|model|setting|access|component|call|subs|literal|command|service|area|doc|flow|tag|tx|migration|test|skill|column|store|pattern|rpc|route|intent|field|style|ui|state):[^\r\n]+$/i.test(
      text,
    )
  if (!typed && !/^[\w-]{3,}$/.test(text)) return rankFiles(db, text)
  const exact = db.prepare(`
    SELECT file,line,ref FROM fact WHERE ref=?
    ORDER BY CASE WHEN txt LIKE '%createSocket %' OR txt LIKE '%Vue component%' THEN 0
                  WHEN file LIKE '%/tests/%' THEN 2 ELSE 1 END, file,line LIMIT 30`)
  const keys = typed
    ? [text]
    : 'symbol event model component setting service rpc skill'.split(' ').map((kind) => kind + ':' + text)
  const files = new Map()
  for (const key of keys)
    for (const row of exact.all(key))
      if (!files.has(row.file)) files.set(row.file, row)
  if (!typed && !files.size) return rankFiles(db, text)
  return { route: 'key', chosen: [...files.values()], confidence: files.size === 1 ? 'high' : 'medium' }
}
function effort(text, rows) {
  if (
    /transaction|permission|consent|migration|rollback|concurren|authori[zs]|credential|unmount|session\s+store|race condition/i.test(
      text,
    )
  )
    return 'high'
  if (!rows.length || rows.length > 1) return 'medium'
  return /\byaml\b|typo|indentation|translation/i.test(text) ? 'low' : 'medium'
}
function locate(db, raw, options = {}) {
  const text = raw.trim().slice(0, 24000)
  if (!text) throw Error('Missing issue or identifier')
  const result = lookup(db, text)
  let all = result.chosen
  if (all[0]?.reason === 'diagnostic') all = all.filter((r) => r.reason === 'diagnostic')
  else if (!options.more && result.route.startsWith('path')) {
    const known = all.filter((r) => r.reason !== 'rank')
    if (known.length && all.every((r) => r.reason !== 'rank' || r.score < 800)) all = known
  }
  const { lines, chars } = limits(options, options.more ? 6 : 3, options.more ? 700 : 270)
  const risk = effort(text, all)
  const hasMulti =
    all.length > 1 &&
    (text.includes('\n') ||
      all.some((r) =>
        ['parent', 'child', 'field use', 'ui-icon', 'ui-label', 'model-link', 'style-owner'].includes(
          r.reason,
        ),
      ))
  const max = options.more
    ? 4
    : risk === 'low'
      ? 1
      : result.route === 'path' && !hasMulti
        ? 1
        : hasMulti || risk === 'high'
          ? 3
          : 2
  const taken = [],
    out = []
  for (const row of all) {
    if (taken.length >= Math.min(max, lines)) break
    const ref = row.ref || ''
    const loc = row.file + ':' + row.line
    const name = ref.replace(/^(symbol|component):/, '')
    const show =
      ref.startsWith('warning:') || options.more || (/^(symbol|event):/.test(ref) && !text.includes(name))
    const detail = show && name && !['file', 'location'].includes(name) ? ' ' + name.slice(0, 62) : ''
    if ([...out, loc].join('\n').length > chars) continue
    out.push([...out, loc + detail].join('\n').length <= chars ? loc + detail : loc)
    taken.push(row)
  }
  if (!taken.length)
    return {
      text: 'No reliable location. Use focused search.',
      rows: [],
      risk,
      route: 'miss',
      confidence: 'low',
      fallbackTerm: result.fallbackTerm || '',
    }
  if (options.notes && options.root && out.length < lines) {
    const extra = behavior(db, options.root, taken)
    for (const note of extra) {
      if (out.length >= lines) break
      if ([...out, note].join('\n').length <= chars) out.push(note)
    }
  }
  return {
    text: out.join('\n'),
    rows: taken,
    risk,
    route: result.route,
    confidence: result.confidence || 'medium',
    fallbackTerm: result.fallbackTerm || '',
  }
}
function receipt(db, id, key, answer) {
  const files = db.prepare('select file,digest from files order by file').all()
  return hash(JSON.stringify([id, key, answer, files])).slice(0, 16)
}
function inspectIndex(db, op, budget = 1200) {
  if (op === 'counts')
    return db
      .prepare("select substr(ref,1,instr(ref,':')-1) as k,count(*) n from fact group by k order by k")
      .all()
      .map((r) => r.k + '=' + r.n)
      .join(' ')
  if (op === 'duplicates')
    return (
      db
        .prepare(
          "select substr(file,23,14) prefix,group_concat(file) files from files where file glob 'backend/db/migrations/[0-9]*.js' group by prefix having count(*)>1",
        )
        .all()
        .map((x) => x.files)
        .join('\n') || 'No duplicate prefixes.'
    )
  if (op === 'delta')
    return (db.prepare("select v from meta where k='change'").get()?.v || '[]').slice(0, budget)
  return 'Unknown command.'
}

// A small location map lets the reader batch just the relevant units.
function outline(db, text, row) {
  const topic = words(text.split(/\r?\n/)[0]).filter((w) => w.length >= 4)
  const terms = new Set([...topic, ...words(row.ref?.split(':').slice(1).join(':') || '')])
  const lifecycle = /\b(mount|unmount|load|open|close|resize|scroll|listener|observer)\w*/i.test(text)
  const rows = db
    .prepare("select line,ref,txt from fact where file=? and ref like 'symbol:%' order by line,ref")
    .all(row.file)
  const hits = []
  for (const r of rows) {
    const name = r.ref.slice(7)
    const end = Number(r.txt.match(/\bL\d+-(\d+)/)?.[1] || r.line)
    if (end - r.line > 240) continue
    const owner = r.line <= row.line && row.line <= end && end - r.line <= 120
    const overlap = words(name).filter((w) => terms.has(w)).length
    const hook = lifecycle && /^(mounted|beforeUnmount|unmounted|created)$/.test(name)
    const exact = /[A-Z_]/.test(name) && text.includes(name)
    const score = 10 * Number(owner) + 6 * Number(exact) + 3 * (overlap >= 2 ? overlap : 0) + 5 * Number(hook)
    if (!score || !/^[$\w]{1,48}$/.test(name)) continue
    hits.push({ score, line: r.line, label: name + '@' + r.line + (end > r.line ? '-' + end : '') })
  }
  return hits
    .sort((a, b) => b.score - a.score || a.line - b.line)
    .slice(0, 4)
    .sort((a, b) => a.line - b.line)
    .map((r) => r.label)
    .join(' ')
}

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
    const words = require('./extract.cjs').words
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
  const rows = leading.rows.slice()
  // CARE forms get their defaults from model fields. Only follow a literal
  // to a unique definition in an already ranked model, never a global namesake.
  if (/^.*\bdefaults?\b/i.test(text) && /^(literal|ui):/.test(rows[0]?.ref || '')) {
    const key = rows[0].ref.split(':').pop().split('.').pop()
    const fields = db.prepare("select file, line, ref from fact where file=? and ref like 'field:%'")
    const matches = rows.filter(r => r.file.startsWith('backend/db/models/'))
      .flatMap(r => fields.all(r.file)).filter(r => r.ref.split('.').pop() === key)
    if (matches.length === 1 && leading.route === 'rank') {
      rows.splice(rows.findIndex(r => r.file === matches[0].file), 1)
      rows.unshift(matches[0])
    }
  }
  const ops = select(text, rows, requested, budget.lines >= 18)
  if (!rows.length) return { text: leading.text, commands: ['targets'], missing: ops.slice(1), confidence: 'low' }
  const first = anchor(db, rows[0], text)
  if (first !== rows[0]) rows[0] = first
  const loc = (r) => r.file + ':' + r.line
  const out = [],
    seen = new Set(),
    missing = []
  const auto = requested === undefined
  const focused = auto && !budget.more && budget.lines >= 18
  const uncertain = focused && leading.confidence === 'low'
  const highConf = leading.confidence === 'high'
  const info =
    auto || ops.includes('tests') || ops.includes('callers')
      ? require('./evidence.cjs').evidence(db, budget.root, text, rows, { ...budget, focused, highConf })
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
    if (auto && info.docs?.length) {
      for (const d of info.docs) add('behavior', d)
    } else if (auto && info.doc) {
      add('behavior', info.doc)
    }
    if (auto && info.sections) add('sections', info.sections)
    if (auto && info.sections2) add('sections', info.sections2)
    if (auto && info.contract && (!focused || info.contract.length <= 220)) add('contract', info.contract)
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
  if (auto && budget.lines >= 18 && !first.file.startsWith('patterns/') &&
      (!focused || /^(event|model|subs):/.test(first.ref) || /transaction|subscribeTable|autoTable/i.test(text))) {
    const subject = /^(event|model|subs):/.test(first.ref) ? first.ref : first.file
    const hint = graph(db, 'pattern', subject, { lines: 1, chars: 240 })
    if (hint && !hint.startsWith('No static') && put('Observed ' + hint)) ops.push('pattern')
  }
  if (auto && leading.confidence === 'low') {
    const hint = leading.fallbackTerm ? ' · try: node care.cjs search "' + leading.fallbackTerm + '"' : ''
    put('Confidence: low' + hint)
  }
  if (auto) {
    for (const r of rows.slice(0, highConf ? 1 : 2)) {
      const i = out.findIndex((l) => l.split(' ')[0] === loc(r))
      if (i < 0) continue
      const map = outline(db, text, r)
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
  const primaryExcerpt = []
  const secondaryExcerpt = []
  let restTarget = null
  for (const op of ops.slice(1)) {
    if (
      ['tests', 'callers', 'state', 'sections', 'contract', 'helpers'].includes(op) ||
      (auto && ['behavior', 'pattern'].includes(op))
    )
      continue
    const before = out.length + primaryExcerpt.length
    if (op === 'read') {
      const key = loc(first)
      if (out[0].startsWith(key) && !first.file.startsWith('patterns/')) {
        const isTemplateAnchor = /^(literal|ui|i18n):/.test(first.ref || '')
        const start = isTemplateAnchor ? Math.max(1, first.line - 3) : first.line
        const field = first.ref.startsWith('field:')
        const defaultWin = field ? 16 : budget.lines >= 18 && !uncertain ? 11 : 5
        const lines =
          info?.snippet ||
          require('./reads.cjs').excerpt(db, budget.root, first.file + ':' + start + '-' + (start + defaultWin), {
              chars: budget.lines >= 18 ? 1400 : 620,
              lines: field ? 19 : budget.lines >= 18 ? 15 : 8,
            })
            .split('\n')
            .slice(1)
        const takeLines = uncertain && !field ? lines.slice(0, 6) : lines
        for (const line of takeLines) {
          if (!/^(?:\d+ |… rest: )/.test(line)) break
          const formatted = '  ' + (info?.snippet ? line : line.replace(/^(\d+)\s+/, '$1 '))
          if (seen.has(formatted) || out.length + primaryExcerpt.length >= budget.lines) break
          if ([...out, ...primaryExcerpt, formatted].join('\n').length > cap) break
          seen.add(formatted)
          primaryExcerpt.push(formatted)
          const rm = line.match(/^… rest: (\S+)$/)
          if (rm) restTarget = rm[1]
        }
        // Include compact secondary target excerpt when budget has comfortable room.
        if (
          auto &&
          !uncertain &&
          budget.lines >= 18 &&
          info?.snippet2?.length &&
          rows[1] &&
          budget.lines - (out.length + primaryExcerpt.length) >= info.snippet2.length + 1
        ) {
          for (const line of info.snippet2) {
            const formatted = '  ' + line
            if (seen.has(formatted) || out.length + primaryExcerpt.length + secondaryExcerpt.length >= budget.lines) break
            if ([...out, ...primaryExcerpt, ...secondaryExcerpt, formatted].join('\n').length > cap) break
            seen.add(formatted)
            secondaryExcerpt.push(formatted)
          }
        }
      }
    } else if (op === 'behavior') {
      for (const line of require('./evidence.cjs').behavior(db, budget.root, rows)) put(line)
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
        if (out.length + primaryExcerpt.length >= before + 2) break
      }
    }
    if (before === out.length + primaryExcerpt.length) missing.push(op)
  }
  // Attach each excerpt directly under its owning target line.
  const secondLoc = rows[1] ? loc(rows[1]) : null
  const body = []
  for (let i = 0; i < out.length; i++) {
    body.push(out[i])
    if (i === 0 && primaryExcerpt.length) body.push(...primaryExcerpt)
    else if (secondLoc && secondaryExcerpt.length && out[i].startsWith(secondLoc))
      body.push(...secondaryExcerpt)
  }
  // When code was truncated, offer one exact batch read command for the remaining lines.
  if (auto && budget.lines >= 18 && body.length < budget.lines) {
    const readArgs = []
    if (restTarget) readArgs.push(restTarget)
    else if (!highConf && first.file.endsWith('.vue') && (info?.lineCounts?.[first.file] || 0) > 45)
      readArgs.push(first.file + ':template', first.file + ':script')
    if (readArgs.length) {
      const hint = 'Next: node care.cjs read ' + readArgs.slice(0, 2).join(' ')
      if ([...body, hint].join('\n').length <= budget.chars) body.push(hint)
    }
  }
  return {
    text: body.join('\n'),
    commands: ops,
    missing,
    confidence: leading.confidence || 'high',
    fallbackTerm: leading.fallbackTerm || '',
  }
}
module.exports = { plan, select, locate, receipt, inspectIndex }
