'use strict'
const fs = require('node:fs'),
  path = require('node:path')
const os = require('node:os')
const home = path.resolve(__dirname, '../..')
const { hash, limits, fit, excerpt } = require('./reads.cjs')

const options = new Set(
  'root lines chars tokens offset session seen next receipt more compact case notes log strict refresh json rate out offline numbered help all with base head md markdown'.split(' '),
)
function flags(argv) {
  const stop = argv.indexOf('--'),
    raw = stop < 0 ? argv : argv.slice(0, stop)
  const args = raw.filter((t) => !t.startsWith('--')).concat(stop < 0 ? [] : argv.slice(stop + 1))
  const opts = {}
  for (const t of raw.filter((t) => t.startsWith('--'))) {
    const [, k, v] = t.match(/^--([\w-]+)(?:=(.*))?$/) || []
    if (!k || !options.has(k))
      throw Error('Unknown option ' + t)
    opts[k] = v ?? true
  }
  return { args, opts }
}

// Fast path only for standard loose local refs. Let Git resolve packed refs,
// symbolic chains, environment overrides and nonstandard checkout layouts.
function looseHead(root) {
  if (process.env.GIT_DIR || process.env.GIT_COMMON_DIR || process.env.GIT_WORK_TREE) return
  const read = (f) => fs.readFileSync(f, 'utf8').trim()
  const sha = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
  try {
    let dir = path.join(root, '.git')
    if (fs.statSync(dir).isFile()) {
      const pointer = read(dir).match(/^gitdir: (.+)$/)
      if (!pointer) return
      dir = path.resolve(root, pointer[1])
    }
    const ref = read(path.join(dir, 'HEAD'))
    if (sha.test(ref)) return { head: ref, branch: 'detached/' + ref }
    const name = ref.match(/^ref: refs\/heads\/([\w./-]+)$/)
    if (!name || name[1].split('/').some((s) => !s || s.startsWith('.'))) return
    const common = path.join(dir, 'commondir')
    if (fs.existsSync(common)) dir = path.resolve(dir, read(common))
    const head = read(path.join(dir, 'refs', 'heads', name[1]))
    if (sha.test(head)) return { head, branch: name[1] }
  } catch {
    /* Missing or packed refs go through Git. */
  }
}
function identity(root) {
  const cheap = looseHead(root)
  if (cheap) return cheap
  const [head, ref] = require('node:child_process')
    .execFileSync(
      'git',
      ['--no-optional-locks', '-C', root, 'rev-parse', 'HEAD', '--symbolic-full-name', 'HEAD'],
      {
        encoding: 'utf8',
        windowsHide: true,
        env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' },
      },
    )
    .trim()
    .split(/\r?\n/)
  if (!/^[a-f0-9]{40,64}$/.test(head) || !(ref === 'HEAD' || ref?.startsWith('refs/heads/')))
    throw Error('Missing local checkout identity')
  return { head, branch: ref === 'HEAD' ? 'detached/' + head : ref.slice(11) }
}
// A known, fully specified range needs live source bytes and index membership only.
function direct({ args: [op, ...keys], opts }) {
  if (
    op !== 'read' ||
    !keys.length ||
    keys.some((k) => !/^.+:[1-9]\d*-[1-9]\d*$/.test(k)) ||
    Object.keys(opts).some((k) => !['root', 'lines', 'chars', 'session', 'refresh'].includes(k))
  )
    return false
  if (opts.session === true) throw Error('Give the current conversation a unique --session=NAME')
  const { readRanges, rangeBudget } = require('./reads.cjs')
  const root = fs.realpathSync(opts.root || home)
  const { dir, dest } = workspace(root)
  if (!fs.existsSync(dest)) return false
  const id = { ...identity(root), root }
  const db = new (require('node:sqlite').DatabaseSync)(dest, { readOnly: true })
  try {
    db.exec('PRAGMA busy_timeout=20000; BEGIN')
    if (db.prepare("select v from meta where k='checkout'").get()?.v !== JSON.stringify(id)) return false
    const known = db.prepare('select 1 from files where file=?')
    if (keys.some((k) => !known.get(k.slice(0, k.lastIndexOf(':'))))) return false
    const [maxLines, maxChars] = rangeBudget(db, keys)
    const lines = Math.max(1, Math.min(250, Math.trunc(+opts.lines) || maxLines))
    const chars = Math.max(64, Math.min(14000, Math.trunc(+opts.chars) || maxChars))
    try {
      console.log(readRanges(db, root, keys, { ...opts, id, dir, lines, chars }))
    } catch (e) {
      if (keys.length > 1 && e.message.startsWith('Invalid source range ')) return false
      throw e
    }
    return true
  } finally {
    db.close()
  }
}
const commands = new Set(
  'status index docs branch ci usage counts duplicates delta help plan issue auto context read search orchestration patch-check doctor explain notes flow impact pattern related-tests effort'.split(' '),
)
const help =
  'node care.cjs 450                 GitHub issue + context plan\nnode care.cjs read File.vue:template  Source lines, methods, or SFC blocks\nnode care.cjs search|patch-check|explain|doctor  Search, PR check, diagnostics\nnode care.cjs help all            More options'
async function main(argv, hooks = {}) {
  const parsed = flags(argv),
    { args, opts } = parsed
  if (args[0] === '-h' || opts.help || args[0] === 'help') {
    if (!opts.all && !args.includes('all')) {
      console.log(help)
      return
    }
    args.splice(0, args.length, 'help')
  }
  if (!args.length) {
    const input = process.stdin.isTTY ? '' : fs.readFileSync(0, 'utf8').trim()
    if (!input) {
      console.log(help)
      return
    }
    args.push('issue', input)
  }
  // Preserve existing explicit commands. An issue reference or a single
  // quoted description is the primary interface.
  if (args.every((s) => /^.+\.[\w]+:(?:[1-9]\d*(?:-[1-9]\d*)?|template|script|style|all)$/.test(s)))
    args.unshift('read')
  else if (args.length === 1 && !commands.has(args[0])) {
    const issue = require('./github-issue.cjs').reference(args[0])
    args.unshift(issue ? 'plan' : 'issue')
  }
  const numbered = opts.numbered
  delete opts.numbered
  if (
    args[0] === 'read' &&
    !numbered &&
    !opts.session &&
    process.env.CARE_CONTEXT_SESSION &&
    !opts.tokens &&
    !opts.receipt &&
    !opts.seen
  )
    opts.session = process.env.CARE_CONTEXT_SESSION
  if (!numbered && direct(parsed)) return
  require('node:module').enableCompileCache?.()
  return dispatch(parsed, hooks, numbered)
}
function start(argv = process.argv.slice(2)) {
  main(argv)
    .then((status) => {
      process.exitCode = status || 0
    })
    .catch((err) => {
      console.error(err.message.split('\n')[0].slice(0, 200))
      process.exitCode = 1
    })
}
function workspace(root) {
  const dir = path.join(cacheRoot(), 'workspace', hash(root).slice(0, 24))
  return { dir, dest: path.join(dir, 'workspace.sqlite') }
}
const cacheRoot = () =>
  path.resolve(
    process.env.CARE_CONTEXT_CACHE ||
      path.join(os.tmpdir(), 'care-context-' + hash(os.homedir()).slice(0, 12)),
  )
// Hold one read snapshot for the freshness check and the query. A miss
// always goes through the normal transactional refresh, including a rescan.
function unchanged(dest, id, dir) {
  const { version, list } = require('./indexer.cjs')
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
function connect(root, strict = false, identify = identity) {
  const { open, refresh } = require('./indexer.cjs')
  const id = { ...identify(root), root }
  const { dir, dest } = workspace(root)
  if (!strict && fs.existsSync(dest)) {
    const current = unchanged(dest, id, dir)
    if (current) return current
  }
  const db = open(dest)
  try {
    const prev = db.prepare("select v from meta where k='checkout'").get()?.v
    const changed = prev !== JSON.stringify(id)
    let seed, seeded = 0
    if (changed) {
      try {
        seed = require('./branches.cjs').seedWorkspace(root)
        seeded = seed?.size || 0
      } catch {
        seeded = 'rejected'
      }
    }
    const stats = refresh(db, root, { strict: strict || changed, seed, checkout: id })
    return { id, db, stats, seeded, dir }
  } catch (e) {
    db.close()
    throw e
  }
}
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
function dispatch({ args, opts }, hooks, numbered) {
  const { atomic } = require('./indexer.cjs')
  const { locate, receipt, inspectIndex } = require('./plan.cjs')
  let [op = 'help', ...rest] = args
  if (op === 'help') {
    console.log(
        'read file:term+term | file:template|script|style|all | path:first-last [...] [--session=NAME] | search "pattern" [pathPrefix] [--case] | patch-check [--base=REF] [--md|--json] | explain <issue|file> | doctor [--json] | orchestration [--out=DIR] | --numbered',
      )
    console.log(
      'issue NUMBER or URL fetches UKPLab/CARE on GitHub via gh. Pipe plain text for local lookup.\n--json includes the fetched issue and context. --offline blocks issue fetches.\nplan [--compact|--more] [--with=read,flow,impact,behavior,pattern,related-tests,callers,tests]\nissue | read | search | patch-check | explain | doctor | orchestration | flow | impact | pattern | related-tests | notes | effort\nindex | status | docs | branch | ci | usage\n--more --compact --next --notes --lines=N --chars=N --tokens=N --receipt --seen=ID --session=ID --base=REF --md',
    )
    return 0
  }
  if (op === 'usage') return require('./commands/diagnostics.cjs').usage(rest, opts)
  const root = fs.realpathSync(opts.root || home)
  if (op === 'branch' || op === 'ci') {
    console.log(JSON.stringify(require('./branches.cjs').run(root, ...(op === 'ci' ? ['ci'] : rest))))
    return 0
  }
  if (op === 'docs') return require('./commands/docs.cjs').main(root, rest, opts)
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
      const mod = require('./commands/diagnostics.cjs')
      const res = mod.diagnose(db, root, id, stats, home, opts)
      console.log(opts.json ? JSON.stringify(res, null, 2) : mod.formatDoctor(res))
      return res.status === 'fail' ? 1 : 0
    }
    if (op === 'patch-check') {
      if (opts.base === true) throw Error('Provide a git ref as --base=REF')
      if (opts.head === true) throw Error('Provide a git ref as --head=REF')
      const mod = require('./commands/patch-analyze.cjs')
      const report = mod.analyzePatch(db, root, { base: opts.base, head: opts.head })
      if (opts.json) console.log(JSON.stringify(report, null, 2))
      else if (opts.md || opts.markdown) console.log(mod.formatMarkdown(report))
      else console.log(mod.formatText(report))
      return report.counts.error > 0 || (opts.strict && report.counts.high > 0) ? 1 : 0
    }
    if (op === 'explain') {
      console.log(require('./commands/diagnostics.cjs').explain(db, root, key, opts, hooks))
      return 0
    }
    if (op === 'orchestration') {
      const result = require('./commands/summary.cjs').generate(db, root, id, {
        outDir: opts.out || rest[0],
      })
      console.log(JSON.stringify(result, null, 2))
      return 0
    }
    if (op === 'search') {
      const [pattern, prefix = ''] = rest
      const { lines, chars } = limits(opts, 35, 3200)
      console.log(
        require('./reads.cjs').searchFiles(db, root, pattern, {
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
    const reads = require('./reads.cjs')
    const selected = read && !numbered && reads.batched(rest, db)
    const notes = opts.notes || op === 'notes'
    let defaults = [5, 520]
    if (planning) defaults = opts.compact ? [10, 920] : opts.more ? [64, 5200] : [44, 3400]
    else if (selected) defaults = [220, 12000]
    else if (read) defaults = numbered ? [16, 1300] : reads.rangeBudget(db, rest)
    else if (opts.more) defaults = [8, 900]
    else if (issue && !notes) defaults = [3, 270]
    const { lines, chars } = limits(opts, ...defaults)
    const budget = { lines, chars, root, next: !!opts.next, notes, more: opts.more }
    let answer, details
    const plain = !opts.tokens && !opts.receipt && !opts.seen
    if (selected || (read && !numbered && plain)) {
      if (opts.session === true) throw Error('Give the current conversation a unique --session=NAME')
      const options = { ...budget, id, dir, session: plain ? opts.session : undefined, refresh: opts.refresh }
      if (!selected) {
        const keys = rest.length > 1 && rest.every((x) => /:\d+-\d+$/.test(x)) ? rest : [key]
        console.log(reads.read(db, root, keys, options))
        return 0
      }
      answer = reads.readSelected(db, root, rest, options)
    } else if (read) answer = excerpt(db, root, key, budget)
    else if (planning) {
      const { text, commands, missing, confidence } = require('./plan.cjs').plan(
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
    else answer = inspectIndex(db, op, Math.max(chars, 300))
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
module.exports = { main, connect, identity, cacheRoot }
if (require.main === module) start()
