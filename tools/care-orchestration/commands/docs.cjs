'use strict'
const fs = require('node:fs'),
  path = require('node:path')
const { extract, parseFile, extractModuleExports } = require('../extract.cjs')
const { list, hash, atomic } = require('../indexer.cjs')
const { resolveFile, fit, limits } = require('../reads.cjs')
function sameCode(file, a, b) {
  const left = parseFile(file, a),
    right = parseFile(file, b)
  const strip = (key, value) => (/^(comments|start|end|loc|extra|.*Comments)$/.test(key) ? undefined : value)
  return (
    JSON.stringify(left.ast, strip) === JSON.stringify(right.ast, strip) &&
    (!left.sfc || a.replace(left.code, '') === b.replace(right.code, '')) &&
    JSON.stringify(left.ast?.comments.map((t) => t.value.match(/@care\w+[^\n\r]*/g)).filter(Boolean)) ===
      JSON.stringify(right.ast?.comments.map((t) => t.value.match(/@care\w+[^\n\r]*/g)).filter(Boolean))
  )
}
function inspect(file, src, { sync = false, loadExport = null } = {}) {
  const { rows, proposed } = extract(file, src, { sync, emitMissingMirror: sync, loadExport })
  const problems = rows
    .filter(([ref]) => /^warning:(docs|access|tag-drift|tag-unresolved|parse)$/.test(ref))
    .map(([ref, line, txt]) => ({ line, kind: ref.slice(8), txt }))
  const { declarations } = require('../extract.cjs')
  if (!problems.some((x) => x.kind === 'parse') && src.includes('@care')) {
    const checked = new Set()
    for (const node of declarations(file, src)) {
      const c = node.doc
      if (!c || checked.has(c.start)) continue
      checked.add(c.start)
      const keys = new Set()
      c.value.split(/\r?\n/).forEach((line, i) => {
        const m = line.match(/^\s*\*?\s*@(care(?:Invariant|Access|Edge|Why|SideEffect|Pattern|Test))\b(.*)$/)
        if (!m) return
        const val = m[2].trim()
        if (
          !val ||
          val.length > 140 ||
          keys.has(m[1] + val) ||
          (m[1] === 'careTest' && !/^[\w.-]+$/.test(val))
        )
          problems.push({
            line: c.loc.start.line + i,
            kind: 'docs',
            txt: 'Check length, uniqueness or format of @' + m[1],
          })
        keys.add(m[1] + val)
      })
    }
  }
  let ready = false
  if (proposed && proposed !== src) {
    try {
      ready =
        sameCode(file, src, proposed) &&
        extract(file, proposed, { sync, emitMissingMirror: sync, loadExport }).proposed === proposed
    } catch {}
    if (!ready) problems.push({ line: 1, kind: 'blocked', txt: 'Code, intent or idempotence check failed' })
  }
  return { problems, proposed: ready ? proposed : null }
}
function makeExportLoader(files) {
  const cache = new Map()
  return (fromFile) => (spec, exportedName) => {
    if (!spec || (!spec.startsWith('@/') && !spec.startsWith('.'))) return null
    const base = spec.startsWith('@/')
      ? path.posix.join('frontend/src', spec.slice(2))
      : path.posix.join(path.posix.dirname(fromFile), spec)
    const target = [base, base + '.js', base + '.mjs', base + '.cjs', base + '/index.js'].find((c) => files.has(c))
    if (!target || !/\.(vue|[cm]?js)$/.test(target)) return null
    if (!cache.has(target)) {
      try {
        const { ast } = parseFile(target, fs.readFileSync(files.get(target).abs, 'utf8'))
        cache.set(target, ast ? extractModuleExports(ast) : new Map())
      } catch {
        cache.set(target, new Map())
      }
    }
    return cache.get(target).get(exportedName) || null
  }
}
async function main(root, args, opts = {}) {
  const [op = 'check', ...paths] = args
  if (!['check', 'sync', 'audit'].includes(op)) throw Error('Use docs check|sync|audit [paths]')
  const files = list(root)
  const chosen = paths.length
    ? paths
    : [...files.keys()].filter((f) => /^(backend|frontend)\/.*\.(vue|[cm]?js|ts)$/.test(f))
  const results = [],
    messages = []
  const dir = path.join(require('../care.cjs').cacheRoot(), 'docs', hash(root).slice(0, 14))
  const stage = op === 'sync'
  fs.mkdirSync(dir, { recursive: true })
  const out = stage ? fs.mkdtempSync(path.join(dir, 'preview-')) : dir
  const loadExportFor = makeExportLoader(files)
  for (const file of chosen) {
    const info = files.get(file)
    if (!info || !/\.(vue|[cm]?js|ts)$/.test(file)) throw Error('Expected indexed JS, TS or Vue file')
    const source = fs.readFileSync(info.abs, 'utf8')
    const { problems, proposed } = inspect(file, source, { sync: stage, loadExport: loadExportFor(file) })
    if (stage && proposed) {
      const target = path.join(out, file)
      fs.mkdirSync(path.dirname(target), { recursive: true })
      atomic(target, proposed)
    }
    for (const p of problems) messages.push(file + ':' + p.line + ' ' + p.kind + ' ' + p.txt)
    if (problems.length || proposed)
      results.push({ file, source: hash(source), canSync: !!proposed, problems })
  }
  atomic(path.join(out, 'report.json'), JSON.stringify(results, null, 2))
  const count = results.filter((t) => t.canSync).length
  const blocked = results.some((t) => t.problems.some((p) => ['blocked', 'parse'].includes(p.kind)))
  const budget = limits(opts, 5, 580)
  const summary =
    chosen.length +
    ' files, ' +
    messages.length +
    ' findings, ' +
    count +
    (stage ? ' staged' : ' synchronizable')
  console.log(fit([summary, out, ...messages].join('\n'), budget))
  return blocked || (opts.strict && messages.length) ? 1 : 0
}
module.exports = { main, inspect, sameCode }
