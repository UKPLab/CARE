'use strict'
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os')
const { open, refresh, query, hash, atomic, list, version } = require('../hybrid/indexer.cjs')
const { locate, receipt, excerpt, limits, fit } = require('./compact.cjs')
const home = path.resolve(__dirname, '../../..')
const cacheRoot = () =>
  path.resolve(
    process.env.CARE_CONTEXT_CACHE ||
      path.join(os.tmpdir(), 'care-context-' + hash(os.homedir()).slice(0, 12)),
  )
// Hold one read snapshot for the freshness check and the query. A miss
// always goes through the normal transactional refresh, including a rescan.
function unchanged(dest, id, dir) {
  const start = performance.now()
  const db = new (require('node:sqlite').DatabaseSync)(dest, { readOnly: true })
  let keep = false
  try {
    db.exec('PRAGMA busy_timeout=20000; BEGIN')
    const meta = db.prepare('select v from meta where k=?')
    if (meta.get('checkout')?.v !== JSON.stringify(id) || meta.get('version')?.v !== version()) return
    if (!db.prepare("select 1 from sqlite_master where type='table' and name='ui_label'").get()) return
    const present = list(id.root)
    const rows = db.prepare('select file,stamp from files').all()
    if (rows.length !== present.size || rows.some((r) => present.get(r.file)?.stamp !== r.stamp)) return
    keep = true
    return {
      id,
      db,
      dir,
      seeded: 0,
      stats: { files: rows.length, updated: 0, parsed: 0, ms: Math.round(performance.now() - start) },
    }
  } catch (e) {
    if (!/no such table: (meta|files)/.test(e.message)) throw e
  } finally {
    if (!keep) db.close()
  }
}
function connect(root, strict = false, identify = require('../reviewed/context.cjs').identity) {
  const id = { ...identify(root), root }
  const dir = path.join(cacheRoot(), 'workspace', hash(root).slice(0, 24))
  const dest = path.join(dir, 'workspace.sqlite'),
    cache = path.join(dir, 'facts')

  if (!strict && fs.existsSync(dest)) {
    const current = unchanged(dest, id, dir)
    if (current) return current
  }
  const db = open(dest)
  try {
    const prev = db.prepare("select v from meta where k='checkout'").get()?.v
    const changed = prev !== JSON.stringify(id)
    let seeded = 0
    if (changed) {
      try {
        seeded = require('./branches.cjs').seedWorkspace(root, cache)?.seeded || 0
      } catch {
        seeded = 'rejected'
      }
    }
    const stats = refresh(db, root, { strict: strict || changed, cache })
    // A parser upgrade clears all metadata during refresh, even on the same branch.
    db.prepare("insert or replace into meta values('checkout',?)").run(JSON.stringify(id))
    return { id, db, stats, seeded, dir }
  } catch (e) {
    db.close()
    throw e
  }
}
const { flags } = require('./options.cjs')
let tokenizer
function encoder() {
  return (tokenizer ??= require('js-tiktoken').getEncoding('o200k_base'))
}
function tokenLimit(text, cap) {
  if (!cap) return text
  if (!Number.isInteger(+cap) || cap < 12 || cap > 8192) throw Error('Use --tokens=12..8192')
  const enc = encoder()
  const count = (t) => enc.encode(t, [], []).length
  if (count(text) <= cap) return text
  const kept = []
  for (const line of text.split('\n')) {
    if (count([...kept, line].join('\n') + ' …') > cap) break
    kept.push(line)
  }
  return kept.length ? kept.join('\n') + ' …' : 'Increase --tokens for a complete line.'
}
async function main(argv, hooks = {}) {
  const { args, opts } = hooks.parsed || flags(argv)
  let [op = 'help', ...rest] = args
  if (op === 'help') {
    if (hooks.read)
      console.log(
        'read file:term+term | file:template|script|style|all | path:first-last [...] [--session=NAME] | search "pattern" [pathPrefix] [--case] | patch-check [--base=REF] [--md|--json] | explain <issue|file> | doctor [--json] | orchestration [--out=DIR] | --numbered',
      )
    console.log(
      'issue NUMBER or URL fetches UKPLab/CARE on GitHub via gh. Pipe plain text for local lookup.\n--json includes the fetched issue and context. --offline blocks issue fetches.\nplan [--compact|--more] [--with=read,flow,impact,behavior,pattern,related-tests,callers,tests]\nissue | read | search | patch-check | explain | doctor | orchestration | flow | impact | pattern | related-tests | notes | effort\nindex | status | docs | branch | ci | usage\n--more --compact --next --notes --lines=N --chars=N --tokens=N --receipt --seen=ID --session=ID --base=REF --md',
    )
    return 0
  }
  if (op === 'usage') return require('./usage.cjs').main(rest, opts)
  const root = fs.realpathSync(opts.root || home)
  if (op === 'branch' || op === 'ci')
    return require('./branches.cjs').main(['--root=' + root, ...(op === 'ci' ? ['ci'] : []), ...rest])
  if (op === 'docs') return require('./docs.cjs').main(root, rest, opts)
  if (op === 'context') op = rest.length === 1 && rest[0] !== 'issue' ? 'issue' : rest.shift() || 'issue'
  const planning = op === 'plan'
  if (opts.with !== undefined && !planning) throw Error('Use --with on plan')
  if (planning && (opts.notes || opts.next)) throw Error('Use plan --with=behavior or issue --next')
  const issue = ['plan', 'issue', 'auto', 'notes', 'effort'].includes(op)
  // Resolve before opening a database so a failed network request cannot
  // trigger indexing, hold a lock, or reuse yesterday's issue by accident.
  const key = [
    'status',
    'index',
    'counts',
    'duplicates',
    'delta',
    'orchestration',
    'patch-check',
    'doctor',
  ].includes(op)
    ? ''
    : (rest.length ? rest.join(' ') : !process.stdin.isTTY ? fs.readFileSync(0, 'utf8') : '').trim()
  const request = issue
    ? require('./github-issue.cjs').resolve(key, { offline: opts.offline, run: hooks.github })
    : null
  const { id, db, stats, seeded, dir } = connect(root, opts.strict || op === 'index', hooks.identity)
  try {
    if (op === 'index' || op === 'status') {
      console.log(
        JSON.stringify({
          branch: id.branch,
          head: id.head,
          seeded,
          ...stats,
          parseWarnings: db.prepare("select count(*) n from fact where ref='warning:parse'").get().n,
        }),
      )
      return 0
    }
    if (op === 'doctor') {
      const mod = require('../commands/doctor.cjs')
      const res = mod.diagnose(db, root, id, stats, home, opts)
      console.log(opts.json ? JSON.stringify(res, null, 2) : mod.formatDoctor(res))
      return res.status === 'fail' ? 1 : 0
    }
    if (op === 'patch-check') {
      if (opts.base === true) throw Error('Provide a git ref as --base=REF')
      if (opts.head === true) throw Error('Provide a git ref as --head=REF')
      const mod = require('../commands/patch-analyze.cjs')
      const report = mod.analyzePatch(db, root, { base: opts.base, head: opts.head })
      if (opts.json) console.log(JSON.stringify(report, null, 2))
      else if (opts.md || opts.markdown) console.log(mod.formatMarkdown(report))
      else console.log(mod.formatText(report))
      return report.counts.error > 0 || (opts.strict && report.counts.high > 0) ? 1 : 0
    }
    if (op === 'explain') {
      console.log(require('../commands/explain.cjs').explain(db, root, key, opts, hooks))
      return 0
    }
    if (op === 'orchestration') {
      const result = require('../ranking/orchestration-gen.cjs').generate(db, root, id, {
        outDir: opts.out || rest[0],
      })
      console.log(JSON.stringify(result, null, 2))
      return 0
    }
    if (op === 'search') {
      const [pattern, prefix = ''] = rest
      const { lines, chars } = limits(opts, 35, 3200)
      console.log(
        require('../orchestration/search.cjs').searchFiles(db, root, pattern, {
          prefix,
          caseSensitive: !!opts.case,
          lines,
          chars,
        }),
      )
      return 0
    }
    if (!key && !['counts', 'duplicates', 'delta'].includes(op))
      throw Error('Provide an issue, location or key')
    const read = ['read', 'slice'].includes(op)
    const selected = read && hooks.read && require('../orchestration/reads.cjs').batched(rest, db)
    const defaults = planning
      ? opts.compact
        ? [10, 920]
        : opts.more
          ? [64, 5200]
          : [44, 3400]
      : selected && rest.length > 1
        ? [220, 12000]
        : selected
          ? [220, 12000]
          : read && hooks.read
            ? require('../cli/ranges.cjs').rangeBudget(db, rest)
            : read
              ? [16, 1300]
              : opts.more
                ? [8, 900]
                : issue && !(opts.notes || op === 'notes')
                  ? [3, 270]
                  : [5, 520]
    const { lines, chars } = limits(opts, ...defaults)
    const budget = {
      lines,
      chars,
      root,
      next: !!opts.next,
      notes: opts.notes || op === 'notes',
      more: opts.more,
    }
    let answer, details
    if (selected) {
      if (opts.session === true) throw Error('Give the current conversation a unique --session=NAME')
      const session = opts.tokens || opts.receipt || opts.seen ? undefined : opts.session
      answer = require('../orchestration/reads.cjs').readSelected(db, root, rest, {
        ...budget,
        id,
        dir,
        session,
        refresh: opts.refresh,
      })
    } else if (read && hooks.read && !opts.tokens && !opts.receipt && !opts.seen) {
      if (opts.session === true) throw Error('Give the current conversation a unique --session=NAME')
      const keys = rest.length > 1 && rest.every((x) => /:\d+-\d+$/.test(x)) ? rest : [key]
      const output = hooks.read(db, root, keys, {
        ...budget,
        id,
        dir,
        session: opts.session,
        refresh: opts.refresh,
      })
      console.log(output)
      return 0
    } else if (read) answer = excerpt(db, root, key, budget)
    else if (planning) {
      const { text, commands, missing, confidence } = require('../orchestration/plan.cjs').plan(
        db,
        request.text,
        budget,
        opts.with,
      )
      answer = text
      details = { commands, missing, confidence }
      budget.commands = commands
    } else if (issue) {
      const input = request.text
      const result = locate(db, input, budget)
      answer = op === 'effort' ? result.risk + ' (advisory)' : result.text
      if (opts.next) {
        if (op !== 'issue' || opts.notes || opts.more) throw Error('Use --next with a plain issue lookup')
        const seen = new Set(result.rows.map((r) => r.file))
        const expanded = locate(db, input, { more: true, lines: 6, chars: 900 })
        const added = expanded.rows.filter((r) => !seen.has(r.file)).map((r) => r.file + ':' + r.line)
        answer = added.join('\n') || 'No further leads. Use focused search.'
      }
    } else if (['flow', 'impact', 'pattern', 'related-tests'].includes(op))
      answer = require('./graph.cjs').graph(db, op, key, budget)
    else
      answer = query(db, 'rank', [op, ...rest], {
        budget: Math.max(chars, 300),
        offset: Math.max(0, +opts.offset || 0),
      })
    if (db.prepare("select 1 from fact where ref='warning:parse' limit 1").get())
      answer = 'Partial index. ' + answer
    answer = tokenLimit(fit(answer, budget), opts.tokens)
    if (opts.receipt || opts.seen || opts.session) {
      const screen = JSON.stringify([op, request?.issue || key, budget, opts.tokens, opts.offset])
      const stamp = receipt(db, id, screen, answer)
      let reuse = String(opts.seen).replace(/^#/, '') === stamp
      if (opts.session) {
        const location = path.join(dir, 'sessions', hash(String(opts.session)), hash(screen))
        fs.mkdirSync(path.dirname(location), { recursive: true })
        reuse ||= fs.existsSync(location) && fs.readFileSync(location, 'utf8') === stamp
        if (!opts.receipt) atomic(location, stamp)
      }
      if (reuse && !opts.refresh) answer = 'Unchanged. Reuse CARE ' + stamp
      else if (opts.receipt) {
        const suffix = ' #' + stamp
        let part = answer
        const enc = opts.tokens ? encoder() : null
        const fits = () =>
          part.length + suffix.length <= chars &&
          (!enc || enc.encode(part + suffix, [], []).length <= +opts.tokens)
        while (!fits() && part.includes('\n')) part = part.slice(0, part.lastIndexOf('\n'))
        if (fits()) {
          answer = part + suffix
          if (opts.session)
            atomic(path.join(dir, 'sessions', hash(String(opts.session)), hash(screen)), stamp)
        } else answer = 'Increase budget for receipt.'
      }
    }
    const context =
      opts.receipt || opts.seen || opts.session ? tokenLimit(fit(answer, budget), opts.tokens) : answer
    console.log(issue && opts.json ? JSON.stringify({ issue: request.issue, context, ...details }) : context)
    return 0
  } finally {
    db.close()
  }
}
function start() {
  main(process.argv.slice(2))
    .then((n) => {
      process.exitCode = n || 0
    })
    .catch((e) => {
      console.error(String(e.message).split('\n')[0].slice(0, 210))
      process.exitCode = 1
    })
}
module.exports = { start, main, connect, flags, tokenLimit, cacheRoot }

if (require.main === module) start()
