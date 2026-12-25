'use strict'
const { words } = require('../reviewed/extract.cjs')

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
module.exports = { outline }
