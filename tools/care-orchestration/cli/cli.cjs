'use strict'
const fs = require('node:fs'),
  path = require('node:path')
const { flags } = require('../core/options.cjs')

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
  const os = require('node:os')
  const { hash, readRanges, rangeBudget } = require('./ranges.cjs')
  const root = fs.realpathSync(opts.root || path.resolve(__dirname, '../../..'))
  const cache =
    process.env.CARE_CONTEXT_CACHE ||
    path.join(os.tmpdir(), 'care-context-' + hash(os.homedir()).slice(0, 12))
  const dir = path.resolve(cache, 'workspace', hash(root).slice(0, 24))
  const dest = path.join(dir, 'workspace.sqlite')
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
const help =
  'node care.cjs plan 450            GitHub issue + context plan\nnode care.cjs read File.vue:template  Source lines, methods, or SFC blocks\nnode care.cjs search|patch-check|explain|doctor  Search, PR check, diagnostics\nnode care.cjs help all            More options'
async function main(argv) {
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
  else if (
    args.length === 1 &&
    ![
      'status',
      'index',
      'docs',
      'branch',
      'ci',
      'usage',
      'counts',
      'duplicates',
      'delta',
      'help',
      'plan',
      'issue',
      'auto',
      'context',
      'read',
      'search',
      'orchestration',
      'patch-check',
      'doctor',
      'explain',
      'notes',
      'flow',
      'impact',
      'pattern',
      'related-tests',
      'effort',
    ].includes(args[0])
  )
    args.unshift('issue')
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
  const read = numbered ? null : require('./ranges.cjs').read
  return require('../core/cli.cjs').main(argv, { parsed, identity, read })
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
if (require.main === module) start()
module.exports = { start, identity, looseHead }
