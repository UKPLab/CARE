'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { sourcePath, resolveFile } = require('../reads.cjs')
const { vueContract, vueSections, baseClassHelpers, testFiles } = require('../evidence.cjs')
const { rankFiles } = require('../rank.cjs')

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

  const sections = vueSections(file, src, '')?.trim() || null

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
  const req = require('../github-issue.cjs').resolve(key, { offline: opts.offline, run: hooks.github })
  return explainQuery(db, root, req.text, req.issue)
}

const cp = require('node:child_process')

function checkCmd(cmd, args) {
  try {
    const out = cp.execFileSync(cmd, args, { encoding: 'utf8', windowsHide: true, timeout: 8000 }).trim()
    return { ok: true, detail: out.split(/\r?\n/)[0].slice(0, 120) }
  } catch (e) {
    return {
      ok: false,
      detail: String(e.stderr || e.message || 'failed')
        .split(/\r?\n/)[0]
        .slice(0, 120),
    }
  }
}

function diagnose(db, root, id, stats, home, opts = {}) {
  const checks = []
  const [nodeMajor] = process.versions.node.split('.').map(Number)
  const nodeOk = nodeMajor >= 24
  checks.push({
    name: 'Node.js runtime',
    status: nodeOk ? 'ok' : 'warn',
    detail: `v${process.versions.node} (CARE Orchestration requires Node 24+)`,
  })

  checks.push({
    name: 'CARE checkout',
    status:
      fs.existsSync(path.join(root, 'frontend')) && fs.existsSync(path.join(root, 'backend')) ? 'ok' : 'fail',
    detail: `${root} (${id.branch} @ ${id.head.slice(0, 12)})`,
  })

  const fileCount = db.prepare('select count(*) n from files').get().n
  const factCount = db.prepare('select count(*) n from fact').get().n
  const uiLabels = db.prepare('select count(*) n from ui_label').get().n
  const parseWarnings = db.prepare("select count(*) n from fact where ref='warning:parse'").get().n
  checks.push({
    name: 'Static SQLite index',
    status: fileCount > 0 && parseWarnings === 0 ? 'ok' : fileCount > 0 ? 'warn' : 'fail',
    detail: `${fileCount} files, ${factCount} facts, ${uiLabels} hashed UI labels, ${parseWarnings} parse warnings (${stats.ms}ms check, ${stats.parsed} reparsed)`,
  })

  if (opts.offline || process.env.CARE_OFFLINE === '1') {
    checks.push({
      name: 'GitHub CLI (gh)',
      status: 'ok',
      detail: 'Skipped (--offline mode enabled)',
    })
  } else {
    const gh = checkCmd('gh', ['auth', 'status'])
    checks.push({
      name: 'GitHub CLI (gh)',
      status: gh.ok ? 'ok' : 'warn',
      detail: gh.ok
        ? 'Authenticated (live issue fetch enabled)'
        : `Unavailable (${gh.detail}) — use --offline for local queries`,
    })
  }

  // Test runners check
  const fePkg = path.join(root, 'frontend/package.json')
  const bePkg = path.join(root, 'backend/package.json')
  checks.push({
    name: 'Test suites',
    status: fs.existsSync(fePkg) && fs.existsSync(bePkg) ? 'ok' : 'warn',
    detail: `frontend/package.json=${fs.existsSync(fePkg) ? 'ok' : 'missing'}, backend/package.json=${fs.existsSync(bePkg) ? 'ok' : 'missing'}`,
  })

  const overall = checks.some((c) => c.status === 'fail')
    ? 'fail'
    : checks.some((c) => c.status === 'warn')
      ? 'warn'
      : 'ok'
  return { status: overall, checks }
}

function formatDoctor(result) {
  const lines = [`CARE doctor [${result.status.toUpperCase()}]`]
  for (const c of result.checks) {
    const tag = c.status === 'ok' ? 'OK  ' : c.status === 'warn' ? 'WARN' : 'FAIL'
    lines.push(`  [${tag}] ${c.name}: ${c.detail}`)
  }
  return lines.join('\n')
}

function summarizeUsage(rows, rates) {
  if (!rows.length) throw Error('Missing provider usage')
  const seen = new Set(),
    totals = { requests: rows.length, input: 0, cached: 0, output: 0, reasoning: 0 }
  for (const row of rows) {
    if (typeof row.id !== 'string' || !row.id.trim() || seen.has(row.id))
      throw Error('Missing or duplicate request id')
    seen.add(row.id)
    for (const k of ['input', 'cached', 'output', 'reasoning']) {
      const v = row[k]
      if (v == null && ['cached', 'reasoning'].includes(k)) {
        totals[k] = null
        continue
      }
      if (!Number.isSafeInteger(v) || v < 0) throw Error('Invalid ' + k)
      if (totals[k] !== null) totals[k] += v
    }
    if (row.cached > row.input || row.reasoning > row.output)
      throw Error('Breakdown larger than inclusive total')
  }
  totals.uncached = totals.cached === null ? null : totals.input - totals.cached
  totals.nonReasoningOutput = totals.reasoning === null ? null : totals.output - totals.reasoning
  if (rates !== undefined) {
    if (typeof rates !== 'string' || !/^(\d+(\.\d+)?,){2}\d+(\.\d+)?$/.test(rates))
      throw Error('Expected --rate=uncached,cached,output per million')
    const [u, c, o] = rates.split(',').map(Number)
    if (![u, c, o].every(Number.isFinite)) throw Error('Non-finite rate')
    totals.estimatedCost =
      totals.cached === null ? null : (totals.uncached * u + totals.cached * c + totals.output * o) / 1e6
  }
  return totals
}
function usage(args, opts) {
  if (args.length !== 1) throw Error('Provide one local JSONL file with per-request usage')
  const rows = fs
    .readFileSync(args[0], 'utf8')
    .split(/\r?\n/)
    .filter((s) => s.trim())
    .map((s) => JSON.parse(s))
  console.log(JSON.stringify(summarizeUsage(rows, opts.rate)))
  return 0
}

module.exports = { explain, diagnose, formatDoctor, summarizeUsage, usage }
