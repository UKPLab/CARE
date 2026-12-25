'use strict'
const fs = require('node:fs')
const { resolveFile, merge, readRanges } = require('../cli/ranges.cjs')

// A filename is a shortcut only when it identifies a single indexed file.
function sourcePath(db, key) {
  if (
    !key ||
    key.includes('\\') ||
    key.split('/').some((s) => !s || s === '.' || s === '..') ||
    key.startsWith('patterns/')
  )
    throw Error('Use an indexed source path')
  if (db.prepare('select 1 from files where file=?').get(key)) return key
  const paths = db
    .prepare(
      "select file from files where substr(file,-length(?))=? and file not like 'patterns/%' order by file limit 4",
    )
    .all('/' + key, '/' + key)
  if (!paths.length) throw Error('Unknown file ' + key)
  if (paths.length > 1)
    throw Error('Ambiguous file. Specify a longer path. ' + paths.map((r) => r.file).join(', '))
  return paths[0].file
}
function batched(keys, db) {
  if (keys.length > 1 || /^.+\.[\w]+:[^0-9]/.test(keys[0]) || /^[^/:]+\.[\w]+:\d/.test(keys[0])) return true
  if (db && /^.+\.[\w]+:\d/.test(keys[0])) {
    const f = keys[0].slice(0, keys[0].lastIndexOf(':'))
    if (!db.prepare('select 1 from files where file=?').get(f)) return true
  }
  return false
}
function collect(db, root, key, loaded) {
  // Accept common LLM typo `file:start:end` cleanly as `file:start-end`.
  const normalized = key.replace(/^([^:\r\n]+):([1-9]\d*):([1-9]\d*)$/, '$1:$2-$3')
  const parts = normalized.match(/^([^:\r\n]+):([^:\r\n]+)$/)
  if (!parts) throw Error('Use file:line-line, file:template|script|style|all, or file:word+word')
  const file = sourcePath(db, parts[1]),
    selector = parts[2]
  if (!loaded.has(file)) loaded.set(file, fs.readFileSync(resolveFile(db, root, file), 'utf8'))
  const lines = loaded.get(file).split(/\r?\n/)
  const m = selector.match(/^([1-9]\d*)(?:-([1-9]\d*))?$/)
  if (m) {
    const n = +m[1],
      end = m[2] ? +m[2] : Math.min(n + 12, lines.length)
    if (n > end || end > lines.length)
      throw Error(
        'Invalid source range ' +
          key +
          ' (last line ' +
          lines.length +
          '; use ' +
          parts[1] +
          ':1-' +
          lines.length +
          ' or ' +
          parts[1] +
          ':all)',
      )
    return { ranges: [file + ':' + n + '-' + end], missing: [] }
  }
  if (selector === 'all') {
    return { ranges: [file + ':1-' + lines.length], missing: [] }
  }
  const terms = selector.split('+').map((s) => s.trim())
  if (terms.length > 8 || terms.some((s) => !s || s.length > 100 || /^\d/.test(s)))
    throw Error('Use up to eight literal terms per file')
  const spans = [],
    found = new Set(),
    missingNotes = []
  const symStmt = db.prepare(
    'select line,ref,txt from fact where file=? and ref=? COLLATE BINARY order by line limit 4',
  )
  const literalTerms = []
  let sfcBlocks
  const getSfcBlocks = () => {
    if (sfcBlocks !== undefined) return sfcBlocks
    sfcBlocks = null
    if (!file.endsWith('.vue')) return null
    try {
      const { descriptor: d, errors } = require('@vue/compiler-sfc').parse(loaded.get(file), {
        filename: file,
      })
      if (!errors.length) {
        const scripts = [d.script, d.scriptSetup]
          .filter((b) => b?.loc)
          .map((b) => [b.loc.start.line, b.loc.end.line])
        sfcBlocks = {
          template: d.template?.loc ? [[d.template.loc.start.line, d.template.loc.end.line]] : [],
          script: scripts,
          style: (d.styles || []).filter((s) => s?.loc).map((s) => [s.loc.start.line, s.loc.end.line]),
        }
      }
    } catch {}
    return sfcBlocks
  }
  for (const raw of terms) {
    const lower = raw.toLowerCase()
    if (file.endsWith('.vue') && (lower === 'template' || lower === 'script' || lower === 'style')) {
      const allBlocks = getSfcBlocks()
      const blocks = allBlocks?.[lower]
      if (blocks?.length) {
        for (const [a, b] of blocks) spans.push([a, Math.min(lines.length, b)])
        found.add(lower)
      } else {
        found.add(lower)
        missingNotes.push('No <' + lower + '> block in ' + parts[1])
      }
      continue
    }
    // If term matches an exact-case indexed symbol with Lstart-end in this file, return its complete method span (let readRanges paginate if >220L)!
    if (/^[a-zA-Z_$][\w$]{0,64}$/.test(raw)) {
      const symHits = symStmt.all(file, 'symbol:' + raw)
      let resolved = false
      for (const h of symHits) {
        const sm = h.txt.match(/\bL(\d+)-(\d+)/)
        if (sm) {
          const a = Number(sm[1]),
            b = Math.min(lines.length, Number(sm[2]))
          if (a >= 1 && b >= a) {
            spans.push([a, b])
            found.add(lower)
            resolved = true
          }
        }
      }
      if (resolved) continue
    }
    literalTerms.push(lower)
  }
  if (literalTerms.length) {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].toLowerCase()
      const matches = literalTerms.filter((t) => line.includes(t))
      if (!matches.length) continue
      matches.forEach((t) => found.add(t))
      spans.push([Math.max(1, i), Math.min(lines.length, i + 3)])
    }
  }
  return {
    ranges: merge(spans).map(([a, b]) => file + ':' + a + '-' + b),
    missing: terms
      .map((t) => t.toLowerCase())
      .filter((t) => !found.has(t))
      .map((t) => parts[1] + ':' + t),
    notes: missingNotes,
  }
}
function readSelected(db, root, keys, opts = {}) {
  if (!keys.length || keys.length > 32) throw Error('Request 1 to 32 sources')
  const ranges = [],
    warnings = [],
    loaded = new Map()
  for (const key of keys) {
    try {
      const x = collect(db, root, key, loaded)
      ranges.push(...x.ranges)
      if (x.notes?.length) warnings.push(...x.notes)
      if (x.missing.length) warnings.push('No match for ' + x.missing.join(', '))
    } catch (e) {
      if (keys.length === 1 || !/^Invalid source range |^Unknown file |^Ambiguous file\./.test(e.message))
        throw e
      warnings.push(e.message)
    }
  }
  if (ranges.length > 32) warnings.push('Over 32 spans. Narrow the terms.')
  const note = warnings.slice(0, 3).join(' · ') + (warnings.length > 3 ? ' …' : '')
  if (!ranges.length) {
    if (warnings.some((w) => !w.startsWith('No match for ') && !w.startsWith('No <'))) throw Error(note)
    return note
  }
  const lines = (opts.lines ?? 80) - (note ? 1 : 0),
    chars = (opts.chars ?? 5000) - (note ? note.length + 1 : 0)
  if (lines < 2 || chars < 32) return 'Increase --lines or --chars for source and unmatched terms.'
  return [note, readRanges(db, root, ranges.slice(0, 32), { ...opts, lines, chars }, loaded)]
    .filter(Boolean)
    .join('\n')
}
module.exports = { readSelected, sourcePath, batched }
