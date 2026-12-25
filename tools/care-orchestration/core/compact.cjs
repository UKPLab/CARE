'use strict'
const fs = require('node:fs'),
  path = require('node:path')
const { plan } = require('../hybrid/route.cjs')
const short = require('../hybrid/short.cjs')
const { hash } = require('../hybrid/indexer.cjs')
const { enrich } = require('../hybrid/behavior/local.cjs')
const { declarations } = require('../hybrid/behavior/notes.cjs')
const build = hash(fs.readFileSync(__filename))
function limits(options = {}, lines = 3, chars = 270) {
  return {
    lines: Math.max(1, Math.min(250, Math.trunc(+options.lines) || lines)),
    chars: Math.max(64, Math.min(14000, Math.trunc(+options.chars) || chars)),
  }
}
function fit(text, { lines, chars }) {
  const all = text.trimEnd().split(/\r?\n/)
  if (all.length <= lines && text.length <= chars) return text
  const result = all.slice(0, lines).join('\n')
  return result.slice(0, chars - 1).trimEnd() + '…'
}
function select(rows, route, input) {
  const ranked = [...rows]
  if (!rows.length) return []
  if (rows[0].reason === 'diagnostic') return rows.filter((r) => r.reason === 'diagnostic')
  if (route === 'path' || route === 'paths') {
    const known = rows.filter((r) =>
      ['identifier', 'path', 'ui-icon', 'ui-label', 'child', 'parent'].includes(r.reason),
    )
    if (known.length && rows.every((r) => known.includes(r) || (r.reason === 'rank' && r.score < 800)))
      return known
    return ranked
  }
  // Preserve exact score ordering from ranker; only promote column/parent for legacy rankers.
  if (route === 'rank' && !ranked.some((r) => r.matchedTitle !== undefined)) {
    const first = ranked[0]
    const column = ranked.find((r) => r.ref.startsWith('column:'))
    const linked = ranked.filter((r) => r.reason === 'parent' || r.reason === 'field use')
    if (linked.length) return [...new Set([first, ...(column ? [column] : []), ...linked, ...ranked])]
  }
  return ranked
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
  const isShort = !text.includes('\n') && text.length <= 220 && !/^[a-z]+:\S+$/i.test(text)
  const base = plan(db, text)
  const fallback = isShort && base.route === 'miss' ? short(db, text) : base
  const all = select(fallback.chosen, fallback.route, text)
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
      : fallback.route === 'path' && !hasMulti
        ? 1
        : hasMulti || fallback.route === 'short' || risk === 'high'
          ? 3
          : 2
  const order = options.more ? [...new Set([...all, ...fallback.chosen])] : all
  const taken = [],
    out = []
  for (const row of order) {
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
      fallbackTerm: base.fallbackTerm || '',
    }
  if (options.notes && options.root && out.length < lines) {
    const header = 'CARE preview ' + base.route
    const items = taken.map((r) => r.file + ':' + r.line + ' ' + (r.ref || ''))
    const extra = enrich(db, options.root, [header, ...items].join('\n'), 1800)
      .split('\n')
      .filter((l) => l.startsWith('Doc '))
    for (const note of extra) {
      if (out.length >= lines) break
      if ([...out, note].join('\n').length <= chars) out.push(note)
    }
  }
  return {
    text: out.join('\n'),
    rows: taken,
    risk,
    route: fallback.route,
    confidence: fallback.confidence || 'medium',
    fallbackTerm: fallback.fallbackTerm || '',
  }
}
function receipt(db, id, key, answer) {
  const files = db.prepare('select file,digest from files order by file').all()
  return hash(JSON.stringify([build, id, key, answer, files])).slice(0, 16)
}
function resolveFile(db, root, file) {
  if (!file || file.startsWith('patterns/') || !db.prepare('select 1 from files where file=?').get(file))
    throw Error('Use an indexed source path')
  const real = fs.realpathSync(path.resolve(root, file)),
    rel = path.relative(root, real)
  if (path.isAbsolute(rel) || rel.startsWith('..')) throw Error('Outside source checkout')
  return real
}
function excerpt(db, root, key, options = {}) {
  const { lines, chars } = limits(options, 16, 1300)
  const m = key.match(/^(.+):([1-9]\d*)(?:-([1-9]\d*))?$/)
  let file, start, end
  if (m) {
    file = m[1]
    start = +m[2]
    end = +m[3] || 0
  } else {
    const name = key.replace(/^symbol:/, '')
    const rows = db
      .prepare('select file,line from fact where ref=? order by file,line limit 8')
      .all('symbol:' + name)
    if (rows.length !== 1)
      return rows.length
        ? fit('Select file:line\n' + rows.map((t) => t.file + ':' + t.line).join('\n'), { lines, chars })
        : 'No exact symbol. Use issue or a file:line.'
    ;({ file, line: start } = rows[0])
  }
  const src = fs.readFileSync(resolveFile(db, root, file), 'utf8'),
    all = src.split(/\r?\n/)
  if (start > all.length || (end && end < start)) throw Error('Invalid source range')
  if (!end && /\.(vue|[cm]?js|ts)$/.test(file)) {
    try {
      const fn = declarations(file, src)
        .filter(
          (n) =>
            n.start <= start &&
            n.end >= start &&
            /Method$|FunctionDeclaration|VariableDeclaration/.test(n.type),
        )
        .sort((a, b) => a.end - a.start - (b.end - b.start))[0]
      if (fn && start === fn.start) end = fn.end
    } catch {}
  }
  end = Math.min(end || start + Math.max(0, lines - 2), all.length)
  if (options.until) end = Math.min(end, +options.until)
  const header = file + ':' + start + '-' + end
  if (lines === 1) return fit(start + ' ' + all[start - 1], { lines, chars })
  const out = [header]
  for (let i = start; i <= end; i++) {
    const line = i + ' ' + all[i - 1]
    const room = chars - out.join('\n').length - 1
    const next = i < end ? '\n… next ' + (i + 1) + '-' + end : ''
    if (i > start && ((out.length === lines - 1 && i < end) || line.length + next.length > room)) {
      out.push('… next ' + i + '-' + end)
      break
    }
    if (line.length + next.length > room) {
      const tail = lines > 2 ? next : ''
      out.push(line.slice(0, Math.max(0, room - tail.length - 1)) + '…' + tail)
      break
    }
    out.push(line)
  }
  return fit(out.join('\n'), { lines, chars })
}
module.exports = { limits, fit, select, locate, receipt, resolveFile, excerpt, effort }
