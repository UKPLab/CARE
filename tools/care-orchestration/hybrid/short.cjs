'use strict'
const { plan } = require('./route.cjs')
const { words } = require('../reviewed/extract.cjs')
const path = require('node:path')
const stop = new Set(
  'fix fixed feat feature bug issue add update change implement support this that with the and when for one from into after before using are has new only can should could not use'.split(
    ' ',
  ),
)
function short(db, text, limit = 520) {
  const base = plan(db, text, { limit })
  if (!['rank', 'miss'].includes(base.route) || text.trim().includes('\n') || text.length > 220) return base
  const keys = words(text)
    .filter((w) => w.length >= 3 && !stop.has(w) && !/^(\d+|pr)$/.test(w))
    .slice(0, 12)
  if (!keys.length) return { route: 'miss', chosen: [], output: '' }
  const stem = (w) => (w.length < 5 ? w : w.replace(/ies$/, 'y').replace(/(?:ing|ed|s)$/, ''))
  const stems = [...new Set(keys.map(stem))]
  const expr = stems.map((w) => '"' + w + '"*').join(' OR ')
  const hits = db
    .prepare(
      'select f.*,bm25(terms,7,2,1) score from terms join fact f on f.id=terms.rowid where terms match ? order by score,f.file,f.line limit 350',
    )
    .all(expr)
  const map = new Map()
  for (const r of hits) {
    const special = /migrat|seed|schema|docum[e]ntation|translation|language|testing|tests?\b/i.test(text)
    const penalty = !special && /\/(migrations|tests?|i18n)\/|^docs\/|^patterns\//.test(r.file) ? 0.12 : 1
    const name = words(path.basename(r.file).split('.')[0]).map(stem)
    const facts = words(r.ref + ' ' + r.txt).map(stem)
    const overlap = stems.filter((w) => facts.includes(w)).length
    const main = stems.filter((w) => name.includes(w)).length
    const strength = /^(symbol|event|field|column|model|component|store|route):/.test(r.ref) ? 1.2 : 1
    const score = penalty * strength * (-r.score + 4 * main + 3 * overlap + 2 * overlap * overlap)
    const saved = map.get(r.file)
    if (!saved || saved.score < score)
      map.set(r.file, { file: r.file, line: r.line, ref: r.ref, score, reason: 'terms' })
  }
  const ranked = [...map.values()].sort((a, b) => b.score - a.score)
  const clean = keys.join(' ')
  const normalized = clean === text.trim() ? base.chosen : plan(db, clean, { limit }).chosen
  const chosen = [],
    lines = []
  const preferred = base.chosen.filter(
    (r) =>
      !/\/(migrations|tests?|i18n)\/|^docs\/|^patterns\//.test(r.file) ||
      /migrat|schema|documentat|translation|testing|tests?\b/i.test(text),
  )
  for (const r of [preferred[0], ranked[0], normalized[0], preferred[1], ...ranked, ...base.chosen]) {
    if (!r || chosen.some((s) => s.file === r.file)) continue
    const line = r.file + ':' + r.line + ' ' + r.ref.slice(0, 65)
    if ([...lines, line].join('\n').length > limit) continue
    lines.push(line)
    chosen.push(r)
    if (chosen.length === 4) break
  }
  return { route: chosen.length ? 'short' : 'miss', chosen, output: lines.join('\n') }
}
module.exports = short
