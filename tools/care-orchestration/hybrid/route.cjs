'use strict'
const prior = require('../reviewed/route.cjs')
const { words } = require('../reviewed/extract.cjs')
const { hash, version } = require('./indexer.cjs')
const fs = require('node:fs')
const { rankFiles } = require('../ranking/rank.cjs')
const routerVersion = hash(
  [
    version(),
    fs.readFileSync(__filename),
    fs.readFileSync(require.resolve('../reviewed/route.cjs')),
    fs.readFileSync(require.resolve('../ranking/rank.cjs')),
  ].join('\0'),
)
const keyType =
  /^(symbol|event|model|setting|access|component|call|subs|literal|command|service|area|doc|flow|tag|tx|migration|test|skill|column|store|pattern|rpc|route|intent):(.+)$/i
function plan(db, input, { variant = 'hybrid', limit = 520 } = {}) {
  const text = String(input).trim().slice(0, 24000),
    title = text.split(/\r?\n/)[0],
    candidates = []
  const exact = db.prepare(
    "select file,line,ref,txt from fact where ref=? order by case when txt like '%createSocket %' or txt like '%Vue component%' then 0 when file like '%/tests/%' then 2 else 1 end,file,line limit 30",
  )
  const suffix = db.prepare(
    "select file from files where file=? or substr(file,-length(?)-1)='/'||? order by file limit 8",
  )
  const warning = db.prepare(
    "select * from fact where file=? and ref in ('warning:yaml','warning:parse') order by line limit 1",
  )
  const add = (r, score, reason) => {
    if (!r || !r.file || !Number.isInteger(r.line) || /[\r\n]/.test(r.file + r.ref)) return
    candidates.push({ file: r.file, line: r.line, ref: r.ref, score, reason })
  }
  const files = new Set(),
    ids = [...new Set(text.match(/\b(?:[a-zA-Z][\w]*[A-Z][a-zA-Z0-9]+|[a-z]+(?:[-_][a-z0-9]+)+)\b/g) || [])]
      .filter((x) => /[a-z]/.test(x))
      .slice(0, 36)
  for (const [_, p, n] of [
    ...text
      .replaceAll('\\', '/')
      .matchAll(/\b((?:[\w.@-]+\/)*[\w.-]+\.(?:vue|[cm]?js|ts|css|py|ya?ml|rst|json))\b(?::(\d+))?/gi),
  ].slice(0, 16)) {
    const found = suffix.all(p, p, p)
    for (const { file } of found) {
      files.add(file)
      const diag = warning.get(file)
      if (diag) add(diag, 2000, 'diagnostic')
      const valid =
        n &&
        Number(n) > 0 &&
        Number(n) <=
          Number(
            db
              .prepare("select txt from fact where file=? and ref like 'file:%'")
              .get(file)
              ?.txt.match(/(\d+) lines$/)?.[1],
          )
      add({ file, line: valid ? +n : 1, ref: valid ? 'location' : 'file' }, valid ? 1800 : 800, 'path')
    }
  }
  const typed = text.match(keyType)
  const shortDirect =
    !text.includes('\n') && text.split(/\s+/).length <= 3 && (files.size > 0 || /^[\w.-]+$/.test(text))
  if (variant === 'hybrid' && !typed && !shortDirect) {
    return rankFiles(db, text, { limit })
  }
  let route = files.size ? 'path' : typed ? 'key' : 'rank'
  if (typed) {
    for (const r of exact.all(text)) add(r, 1000, 'key')
  } else {
    if (/^[\w.-]+$/.test(text) && text.length > 2) {
      for (const kind of ['symbol', 'event', 'model', 'component', 'setting', 'service', 'rpc', 'skill']) {
        for (const r of exact.all(kind + ':' + text)) add(r, 950, 'key')
      }
      if (candidates.length && !files.size) route = 'key'
    }
    for (const file of files) {
      const rows = db
        .prepare(
          "select ref,line,file from fact where file=? and (ref like 'symbol:%' or ref like 'event:%' or ref like 'callback:%') order by line",
        )
        .all(file)
      for (const r of rows) {
        const id = r.ref.split(':')[1]
        if (ids.includes(id))
          add(r, 1200 + (r.ref.startsWith('symbol:') ? 30 : 0) - ids.indexOf(id), 'identifier')
      }
    }
    if (variant !== 'direct' && route !== 'key') {
      const seeds = prior(db, 'rank', text, 2000)
      for (const [i, l] of seeds.split('\n').entries()) {
        const m = l.match(/^(.+):(\d+) (.+)$/)
        if (!m) continue
        const [, file, num, ref] = m
        if (files.size && !files.has(file) && !/^event:/.test(ref)) continue
        add({ file, line: +num, ref }, files.has(file) ? 1050 - i : 500 - 40 * i, 'rank')
      }
    }
  }
  const ordered = () => {
    const out = new Map()
    for (const r of [...candidates].sort((a, b) => b.score - a.score))
      if (!out.has(r.file)) out.set(r.file, r)
    return [...out.values()]
  }
  if (variant === 'hybrid' && route === 'rank') {
    const seeds = ordered().slice(0, 3)
    const terms = words(title)
    for (const [i, r] of seeds.entries()) {
      if (r.file.endsWith('.vue')) {
        const comp = db
          .prepare(
            "select ref from fact where file=? and ref like 'component:%' and txt like '%Vue component%' limit 1",
          )
          .get(r.file)?.ref
        if (!comp || !words(comp.slice(10)).some((x) => terms.includes(x))) continue
        const uses = exact.all(comp).filter((x) => x.file !== r.file && x.txt.includes(' renders '))
        if (uses.length && uses.length <= 8) {
          const freq = new Map()
          for (const u of uses) freq.set(u.file, 1 + (freq.get(u.file) || 0))
          for (const u of uses) add(u, 405 - i * 7 + Math.min(freq.get(u.file), 4) * 5, 'parent')
        }
      }
      if (r.ref.startsWith('column:')) {
        const k = r.ref.split('.').at(-1)
        if (k.length < 5) continue
        const ui = exact.all('literal:' + k).filter((x) => x.file.endsWith('.vue'))
        if (ui.length < 6) for (const u of ui) add(u, 431, 'field use')
      }
    }
  }
  if (files.size > 1) route = 'paths'
  const chosen = [],
    lines = []
  const cap = route === 'path' ? 2 : 4
  for (const r of ordered()) {
    if (chosen.length >= cap) break
    const ref = r.ref === 'file' || r.ref === 'location' ? '' : ' ' + r.ref.slice(0, 75)
    const line = r.file + ':' + r.line + ref
    if ([...lines, line].join('\n').length > limit) continue
    lines.push(line)
    chosen.push(r)
  }
  return { route: chosen.length ? route : 'miss', chosen, output: lines.join('\n') }
}
function issue(db, input, id, { seen = '', limit = 520 } = {}) {
  // A receipt is useful only when the caller already has the earlier result.
  const stamps = db.prepare('select file,digest from files order by file').all()
  const receipt = hash(
    JSON.stringify([routerVersion, id?.branch, id?.head, id?.root, input.trim(), limit, stamps]),
  ).slice(0, 24)
  if (seen === receipt) return 'Unchanged. Reuse CARE ' + receipt
  const result = plan(db, input, { limit })
  return result.output
    ? 'CARE ' + receipt + ' ' + result.route + '\n' + result.output
    : 'No reliable location. Use targeted source search.'
}
module.exports = (db, mode, text) => issue(db, text, null)
module.exports.plan = plan
module.exports.issue = issue
module.exports.routerVersion = routerVersion
