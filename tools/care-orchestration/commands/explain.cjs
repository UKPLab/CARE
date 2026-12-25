'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { sourcePath } = require('../orchestration/reads.cjs')
const { resolveFile } = require('../cli/ranges.cjs')
const { vueContract, baseClassHelpers, testFiles } = require('../orchestration/evidence.cjs')
const { rankFiles } = require('../ranking/rank.cjs')

function explainFile(db, root, input) {
  const file = sourcePath(db, input)
  const src = fs.readFileSync(resolveFile(db, root, file), 'utf8')
  const totalLines = src.split(/\r?\n/).length
  const allSyms = db
    .prepare("select line,ref,txt from fact where file=? and ref like 'symbol:%' order by line")
    .all(file)
  const syms = allSyms.slice(0, 15)
  const rawEvents = db
    .prepare("select line,ref,txt from fact where file=? and ref like 'event:%' order by line")
    .all(file)
  const evSeen = new Map()
  for (const e of rawEvents) {
    const isReg = /\bhandler\b/.test(e.txt)
    if (!evSeen.has(e.ref) || isReg) evSeen.set(e.ref, e)
  }
  const events = [...evSeen.values()].slice(0, 12)
  const callers = db
    .prepare(
      "select distinct f.file from edge e join fact f on f.id=e.id where e.ref=? and f.file<>? and f.file not like 'patterns/%' order by f.file limit 15",
    )
    .all('file:' + file, file)
    .map((r) => r.file)
  const tests = testFiles(db, file)
  const contract = vueContract(db, file)
  const helpers = baseClassHelpers(db, root, file, src, src)

  let sections = null
  if (file.endsWith('.vue')) {
    try {
      const { descriptor: d, errors } = require('@vue/compiler-sfc').parse(src, { filename: file })
      if (!errors.length) {
        const parts = []
        if (d.template?.loc) parts.push(`template@${d.template.loc.start.line}-${d.template.loc.end.line}`)
        if (d.script?.loc) parts.push(`script@${d.script.loc.start.line}-${d.script.loc.end.line}`)
        if (d.scriptSetup?.loc)
          parts.push(`scriptSetup@${d.scriptSetup.loc.start.line}-${d.scriptSetup.loc.end.line}`)
        for (const s of d.styles || []) if (s?.loc) parts.push(`style@${s.loc.start.line}-${s.loc.end.line}`)
        sections = parts.join(' · ')
      }
    } catch {}
  }

  const out = [`CARE explain [file] ${file} (${totalLines} lines)`]
  if (sections) out.push(`  Sections: ${sections}`)
  if (contract) out.push(`  ${contract}`)
  if (helpers) out.push(`  ${helpers}`)
  if (syms.length)
    out.push(
      `  Symbols (${syms.length}${allSyms.length > syms.length ? ' of ' + allSyms.length : ''}): ` +
        syms.map((s) => s.ref.slice(7) + '@' + s.line).join(', '),
    )
  if (events.length)
    out.push(`  Events (${evSeen.size}): ` + events.map((e) => e.ref.slice(6) + '@' + e.line).join(', '))
  if (callers.length) out.push(`  Importers/Callers (${callers.length}): ` + callers.slice(0, 10).join(', '))
  if (tests.length) out.push(`  Unit tests: ` + tests.join(', '))
  let readRef = path.posix.basename(file)
  try {
    if (sourcePath(db, readRef) !== file) readRef = file
  } catch {
    readRef = file
  }
  const firstSym = syms.find((s) => !/^[A-Z]/.test(s.ref.slice(7)))?.ref.slice(7) || syms[0]?.ref.slice(7)
  const readSuggestion = file.endsWith('.vue')
    ? `${readRef}:template ${readRef}:script`
    : totalLines > 220 && firstSym
      ? `${readRef}:${firstSym}`
      : `${readRef}:all`
  out.push(`  Quick reads: node care.cjs read ${readSuggestion}`)
  return out.join('\n')
}

function explainQuery(db, root, text, issueMeta) {
  const res = rankFiles(db, text, { maxFiles: 5 })
  const out = []
  if (issueMeta?.number) {
    out.push(`CARE explain [issue #${issueMeta.number}] ${issueMeta.title}`)
  } else {
    out.push(`CARE explain [query] ${text.split(/\r?\n/)[0].slice(0, 100)}`)
  }
  out.push(
    `  Confidence: ${res.confidence}${res.fallbackTerm ? ` (fallback search: node care.cjs search "${res.fallbackTerm}")` : ''}`,
  )
  if (!res.chosen.length) {
    out.push('  No ranked files found. Try `node care.cjs search "<term>"`.')
    return out.join('\n')
  }
  out.push('  Top ranked candidates:')
  for (let i = 0; i < res.chosen.length; i++) {
    const r = res.chosen[i]
    let lc = ''
    try {
      const n = fs.readFileSync(resolveFile(db, root, r.file), 'utf8').split(/\r?\n/).length
      lc = ` (${n}L)`
    } catch {}
    out.push(
      `    ${i + 1}. ${r.file}:${r.line}${lc} [${r.ref || 'file'}] score=${Math.round((r.score || 0) * 10) / 10}`,
    )
  }
  const top = res.chosen[0]
  let readRef = path.posix.basename(top.file)
  try {
    if (sourcePath(db, readRef) !== top.file) readRef = top.file
  } catch {
    readRef = top.file
  }
  out.push('  Next developer commands:')
  out.push(`    Plan:  node care.cjs plan ${issueMeta?.number || `"${text.split(/\r?\n/)[0].slice(0, 60)}"`}`)
  out.push(
    `    Read:  node care.cjs read ${top.file.endsWith('.vue') ? `${readRef}:template ${readRef}:script` : `${readRef}:all`}`,
  )
  out.push(`    Check: node care.cjs patch-check`)
  return out.join('\n')
}

function explain(db, root, rawKey, opts = {}, hooks = {}) {
  const key = String(rawKey || '').trim()
  if (!key) throw Error('Provide an issue number, URL, file path, or description')
  // Check if key is an indexed file or unique filename first; preserve ambiguous-file errors!
  if (!/\s/.test(key) && /\.[a-z0-9]{1,6}$/i.test(key) && !/^https?:\/\//i.test(key)) {
    try {
      return explainFile(db, root, key)
    } catch (e) {
      if (/^Ambiguous file\./.test(e.message)) throw e
    }
  }
  const req = require('../core/github-issue.cjs').resolve(key, { offline: opts.offline, run: hooks.github })
  return explainQuery(db, root, req.text, req.issue)
}

module.exports = { explain, explainFile, explainQuery }
