'use strict'
const { words } = require('./extract.cjs')
const stop = new Set(
  'the and with when not from are for how into does should after only error before than during this that bug feature use its have cannot has but one two under while can new'.split(
    ' ',
  ),
)
function orientation(db, mode, text, limit = 600) {
  const title = text.split(/\r?\n/)[0].replace(/^\[[^\]]+\]/, '')
  const terms = words(title)
    .filter((t) => t.length >= 3 && !stop.has(t))
    .slice(0, 12)
  const paths = new Map(),
    explicit = new Set()
  const add = (file, score, row) => {
    if (/\/(?:tests?|__tests__)\//.test(file)) score *= 0.35
    const item = paths.get(file) || { file, score: 0, top: 0 }
    item.score += score
    if (row && score > item.top) Object.assign(item, { top: score, line: row.line, ref: row.ref })
    paths.set(file, item)
  }
  const lookup = db.prepare(
    "select file from files where file=? or substr(file,-length(?)-1)='/'||? order by file limit 5",
  )
  const diagnostic = db.prepare(
    "select line,ref from fact where file=? and ref in ('warning:yaml','warning:parse') order by line limit 1",
  )
  const files =
    text.replaceAll('\\', '/').match(/\b(?:[\w.-]+\/)*[\w.-]+\.(?:vue|[cm]?js|py|ya?ml|rst)\b/g) || []
  for (const name of new Set(files.slice(0, 20))) {
    for (const { file } of lookup.all(name, name, name)) {
      explicit.add(file)
      const warning = diagnostic.get(file)
      add(file, 1000, warning)
      if (!warning && file !== name && !name.includes('/')) add(file, 1, { line: 1, ref: 'file' })
    }
  }
  const ids = [
    ...new Set(text.match(/\b(?:[a-zA-Z][\w]*[A-Z][a-zA-Z0-9]+|[a-z]+(?:[-_][a-z0-9]+)+)\b/g) || []),
  ]
    .filter((x) => /[a-z]/.test(x))
    .slice(0, 36)
  const symbols = db.prepare(
    'select file,line,ref,txt from fact where ref in (?,?,?,?,?,?,?,?) order by file,line',
  )
  for (const id of ids) {
    const hits = symbols.all(
      ...['symbol', 'event', 'component', 'model', 'literal', 'callback', 'skill', 'setting'].map(
        (k) => k + ':' + id,
      ),
    )
    const files = new Set(hits.map((r) => r.file)),
      best = new Map()
    for (const r of hits) {
      if (files.size > 12 && !explicit.has(r.file)) continue
      const def = /^(symbol|skill):/.test(r.ref) || /createSocket |Vue component/.test(r.txt)
      const w = ((def ? 85 : 32) + (explicit.has(r.file) ? 95 : 0)) / Math.sqrt(files.size)
      if ((best.get(r.file)?.w || 0) < w) best.set(r.file, { w, r })
    }
    for (const { r, w } of best.values()) add(r.file, w, r)
  }
  if (!explicit.size && terms.length && mode === 'rank') {
    const expr = terms.map((w) => '"' + w + '"*').join(' OR ')
    const hits = db
      .prepare(
        'select f.*,bm25(terms,9,2,1) score from terms join fact f on f.id=terms.rowid where terms match ? order by score,f.file,f.line limit 100',
      )
      .all(expr)
    const counts = new Map()
    for (const r of hits) {
      const n = counts.get(r.file) || 0
      if (n >= 3) continue
      const w = /^(model|symbol|component|event|field|file):/.test(r.ref)
        ? 1.5
        : /^(warning|i18n|doc|call):/.test(r.ref)
          ? 0.55
          : 1
      add(r.file, (-r.score * w) / (1 + n * 2), r)
      counts.set(r.file, n + 1)
    }
  }
  return [...paths.values()]
    .filter((x) => x.line && (explicit.has(x.file) || !explicit.size || x.score >= 60))
    .sort((a, b) => b.score - a.score || a.file.localeCompare(b.file))
    .slice(0, 4)
    .map((x) => x.file + ':' + x.line + ' ' + x.ref.slice(0, 88))
    .join('\n')
    .slice(0, limit)
}
module.exports = orientation
