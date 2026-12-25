'use strict'
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')

const SAFE_REF = /^[A-Za-z0-9._/@^~-]+$/

function runGit(root, args) {
  return cp.execFileSync('git', ['--no-optional-locks', '-C', root, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 32 << 20,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' },
  })
}

function verifyRef(root, ref) {
  const s = String(ref || '').trim()
  if (!s || s.startsWith('-') || !SAFE_REF.test(s)) throw Error('Invalid git ref: ' + s)
  const resolved = runGit(root, ['rev-parse', '--verify', '--end-of-options', s + '^{commit}']).trim()
  if (!/^[a-f0-9]{40,64}$/.test(resolved)) throw Error('Cannot resolve git commit: ' + s)
  return resolved
}

// Strict ancestor-symlink + realpath containment guard inside checkout root.
function safeCheckoutFile(root, rel) {
  if (!rel || path.isAbsolute(rel) || rel.includes('\\') || /[\x00-\x1f]/.test(rel)) {
    return { ok: false, reason: 'unsafe-path' }
  }
  const parts = rel.split('/')
  if (parts.some((p) => !p || p === '.' || p === '..')) {
    return { ok: false, reason: 'unsafe-path' }
  }
  const realRoot = fs.realpathSync(root)
  let cur = realRoot
  for (const part of parts) {
    cur = path.join(cur, part)
    let st
    try {
      st = fs.lstatSync(cur)
    } catch {
      return { ok: false, reason: 'missing' }
    }
    if (st.isSymbolicLink()) return { ok: false, reason: 'symlink' }
  }
  const real = fs.realpathSync(cur)
  const back = path.relative(realRoot, real)
  if (path.isAbsolute(back) || back.startsWith('..') || !fs.statSync(real).isFile()) {
    return { ok: false, reason: 'outside-root' }
  }
  return { ok: true, abs: real }
}

// Authoritative NUL-delimited changed file inventory (handles renames, deletions, spaces, quotes, binaries).
function collectInventory(root, diffArgs) {
  const raw = runGit(root, ['diff', '--name-status', '-z', '-M', ...diffArgs, '--'])
  const tokens = raw.split('\0')
  const items = new Map()
  for (let i = 0; i < tokens.length; ) {
    const code = tokens[i++]
    if (!code) continue
    const status = code[0]
    if (status === 'R' || status === 'C') {
      const oldFile = tokens[i++]
      const newFile = tokens[i++]
      if (newFile) items.set(newFile, { file: newFile, oldFile, status, hunks: [], added: [], removed: [] })
    } else {
      const file = tokens[i++]
      if (file) items.set(file, { file, status, hunks: [], added: [], removed: [] })
    }
  }
  return items
}

// Parse unified=0 diff with strict hunk-countdown state so `+++ ` inside added code NEVER creates a phantom file!
function parseUnifiedDiff(diffText, inventory) {
  const files = inventory || new Map()
  let cur = null
  let inHunk = false
  let oldRem = 0
  let newRem = 0
  let newLine = 0

  for (const line of diffText.split(/\r?\n/)) {
    if (!inHunk && line.startsWith('diff --git ')) {
      cur = null
      continue
    }
    if (!inHunk && line.startsWith('+++ ')) {
      const target = line.slice(4).trim()
      if (target === '/dev/null') {
        cur = null
        continue
      }
      const unquoted = target.startsWith('"') && target.endsWith('"') ? target.slice(1, -1) : target
      const rel = unquoted.startsWith('b/') ? unquoted.slice(2) : unquoted
      cur = files.get(rel) || null
      if (!cur && !inventory) {
        cur = { file: rel, status: 'M', hunks: [], added: [], removed: [] }
        files.set(rel, cur)
      }
      continue
    }
    if (!inHunk && cur && line.startsWith('Binary files ')) {
      cur.binary = true
      continue
    }
    if (!inHunk && cur && line.startsWith('@@ ')) {
      const hm = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/)
      if (hm) {
        oldRem = hm[2] === undefined ? 1 : Number(hm[2])
        const start = Number(hm[3])
        newRem = hm[4] === undefined ? 1 : Number(hm[4])
        newLine = start
        cur.hunks.push(newRem > 0 ? [start, start + newRem - 1] : [Math.max(1, start), Math.max(1, start)])
        inHunk = oldRem > 0 || newRem > 0
      }
      continue
    }
    if (inHunk && cur) {
      if (line.startsWith('\\')) continue
      if (line.startsWith('+')) {
        cur.added.push({ line: newLine, text: line.slice(1) })
        newLine++
        newRem = Math.max(0, newRem - 1)
      } else if (line.startsWith('-')) {
        cur.removed.push(line.slice(1))
        oldRem = Math.max(0, oldRem - 1)
      } else {
        newLine++
        oldRem = Math.max(0, oldRem - 1)
        newRem = Math.max(0, newRem - 1)
      }
      if (oldRem === 0 && newRem === 0) inHunk = false
    }
  }
  return files
}

function collectDiff(root, opts = {}) {
  let diffArgs = ['HEAD']
  let mode = 'working-tree'
  let label = 'HEAD'
  if (opts.base) {
    const baseSha = verifyRef(root, opts.base)
    if (opts.head) {
      const headSha = verifyRef(root, opts.head)
      const mb = runGit(root, ['merge-base', baseSha, headSha]).trim()
      diffArgs = [mb || baseSha, headSha]
      mode = 'committed-pr'
      label = `${opts.base}...${opts.head}`
    } else {
      // Diff from merge-base(baseSha, HEAD) against working tree so upstream commits on dev don't pollute local branch checks
      let mb = ''
      try {
        mb = runGit(root, ['merge-base', baseSha, 'HEAD']).trim()
      } catch {}
      diffArgs = [mb || baseSha]
      mode = 'base-to-worktree'
      label = String(opts.base)
    }
  }

  const inventory = collectInventory(root, diffArgs)
  const diffText = runGit(root, ['diff', '--unified=0', '--no-color', '-M', ...diffArgs, '--'])
  parseUnifiedDiff(diffText, inventory)

  // Include untracked source files in local working-tree mode via NUL-delimited porcelain.
  if (mode === 'working-tree') {
    const rawStatus = runGit(root, ['status', '--porcelain=v1', '-z', '-uall'])
    const parts = rawStatus.split('\0')
    for (let i = 0; i < parts.length; i++) {
      const rec = parts[i]
      if (!rec) continue
      if (rec[0] === 'R' || rec[1] === 'R' || rec[0] === 'C' || rec[1] === 'C') {
        i++
        continue
      }
      if (!rec.startsWith('?? ')) continue
      const rel = rec.slice(3)
      if (!rel || inventory.has(rel) || !/\.(vue|[cm]?js|ts|css|json|py|ya?ml)$/.test(rel)) continue
      const checked = safeCheckoutFile(root, rel)
      if (!checked.ok) {
        inventory.set(rel, {
          file: rel,
          status: '?',
          untracked: true,
          skipped: checked.reason,
          hunks: [],
          added: [],
          removed: [],
        })
        continue
      }
      const lines = fs.readFileSync(checked.abs, 'utf8').split(/\r?\n/)
      inventory.set(rel, {
        file: rel,
        status: 'A',
        untracked: true,
        hunks: [[1, Math.max(1, lines.length)]],
        added: lines.map((text, idx) => ({ line: idx + 1, text })),
        removed: [],
      })
    }
  }
  return { mode, label, entries: [...inventory.values()] }
}

function parseScriptBlock(code, lang, startLine) {
  const isTs = /^ts|typescript$/i.test(String(lang || ''))
  const plugins = isTs ? ['typescript', 'jsx', 'decorators-legacy'] : ['jsx', 'decorators-legacy']
  return require('@babel/parser').parse(code, {
    sourceType: 'unambiguous',
    plugins,
    startLine,
  })
}

function checkSyntax(file, src) {
  const errors = []
  const asts = []
  if (file.endsWith('.json')) {
    try {
      JSON.parse(src)
    } catch (e) {
      errors.push({
        severity: 'error',
        code: 'json-syntax',
        file,
        line: 1,
        message: e.message.split('\n')[0],
      })
    }
    return { errors, asts }
  }
  if (file.endsWith('.vue')) {
    try {
      const { parse: parseSFC, compileTemplate } = require('@vue/compiler-sfc')
      const { descriptor, errors: sfcErrs } = parseSFC(src, { filename: file })
      for (const e of sfcErrs || []) {
        errors.push({
          severity: 'error',
          code: 'vue-sfc-syntax',
          file,
          line: e.loc?.start?.line || 1,
          message: String(e.message || e).split('\n')[0],
        })
      }
      if (descriptor.template?.content) {
        try {
          const tpl = compileTemplate({
            source: descriptor.template.content,
            filename: file,
            id: 'pc-' + path.posix.basename(file),
          })
          for (const te of tpl.errors || []) {
            const baseLine = (descriptor.template.loc?.start?.line || 1) - 1
            const ln =
              typeof te === 'object' && te.loc?.start?.line
                ? baseLine + te.loc.start.line
                : descriptor.template.loc?.start?.line || 1
            errors.push({
              severity: 'error',
              code: 'vue-template-syntax',
              file,
              line: ln,
              message: String(te.message || te).split('\n')[0],
            })
          }
        } catch (e) {
          errors.push({
            severity: 'error',
            code: 'vue-template-syntax',
            file,
            line: descriptor.template.loc?.start?.line || 1,
            message: e.message.split('\n')[0],
          })
        }
      }
      for (const blk of [descriptor.script, descriptor.scriptSetup].filter(Boolean)) {
        if (!blk.content) continue
        try {
          asts.push({
            ast: parseScriptBlock(blk.content, blk.lang, blk.loc?.start?.line || 1),
            code: blk.content,
          })
        } catch (e) {
          errors.push({
            severity: 'error',
            code: 'vue-script-syntax',
            file,
            line: e.loc?.line || blk.loc?.start?.line || 1,
            message: e.message.split('\n')[0],
          })
        }
      }
    } catch (e) {
      errors.push({
        severity: 'error',
        code: 'vue-parse-error',
        file,
        line: 1,
        message: e.message.split('\n')[0],
      })
    }
    return { errors, asts }
  }
  if (/\.[cm]?ts$/.test(file)) {
    try {
      asts.push({ ast: parseScriptBlock(src, 'ts', 1), code: src })
    } catch (e) {
      errors.push({
        severity: 'error',
        code: 'ts-syntax',
        file,
        line: e.loc?.line || 1,
        message: e.message.split('\n')[0],
      })
    }
    return { errors, asts }
  }
  if (/\.[cm]?js$/.test(file)) {
    try {
      asts.push({ ast: parseScriptBlock(src, 'js', 1), code: src })
    } catch (e) {
      errors.push({
        severity: 'error',
        code: 'js-syntax',
        file,
        line: e.loc?.line || 1,
        message: e.message.split('\n')[0],
      })
    }
  }
  return { errors, asts }
}

function walkAst(node, fn, parent = null) {
  if (!node || typeof node !== 'object') return
  fn(node, parent)
  for (const k of Object.keys(node)) {
    if (k === 'loc' || k === 'start' || k === 'end' || k === 'tokens' || k === 'comments') continue
    const v = node[k]
    if (Array.isArray(v)) {
      for (const child of v) if (child && typeof child.type === 'string') walkAst(child, fn, node)
    } else if (v && typeof v.type === 'string') {
      walkAst(v, fn, node)
    }
  }
}

function astHasIdent(node, names) {
  let found = false
  walkAst(node, (n) => {
    if (found) return
    if (n.type === 'Identifier' && names.has(n.name)) found = true
    if (
      (n.type === 'ObjectProperty' || n.type === 'MemberExpression') &&
      n.key?.name &&
      names.has(n.key.name)
    )
      found = true
  })
  return found
}

function auditRisks(file, src, entry, asts = []) {
  const findings = []
  const isTest =
    /(?:^|\/)(?:tests?|__tests__|specs?)\//i.test(file) || /\.(?:test|spec)\.[cm]?[jt]s$/i.test(file)
  if (isTest || !/\.(vue|[cm]?[jt]s)$/.test(file)) return findings

  const isSocket = /^backend\/webserver\/sockets\/.+\.js$/.test(file)
  const isModel = /^backend\/db\/models\/.+\.js$/.test(file)
  const isVue = file.endsWith('.vue')
  const isProdSrc = /^(?:frontend\/src|backend\/webserver|backend\/db)\//.test(file)
  const addedLines = new Set(entry.added.map((a) => a.line))
  const seenKey = new Set()
  const emit = (f) => {
    const k = `${f.code}:${f.line}`
    if (!seenKey.has(k)) {
      seenKey.add(k)
      findings.push(f)
    }
  }

  // AST-grounded checks (exact call arguments, assignment nodes, multiline templates, exact handler boundaries!)
  const methodBodies = new Map()
  const nonTxHandlers = new Set()
  const WRITE_METHODS = new Set(['add', 'create', 'update', 'updateById', 'deleteById', 'destroy'])
  const ACCESS_HELPERS = new Set([
    'hasAccess',
    'isAdmin',
    'checkUserAccess',
    'checkDocumentAccess',
    'checkAccess',
    'assertWriteAccess',
    'hasAccessByUserRoles',
    'isAdminInUserRoles',
    'sendTable',
    'checkProjectAccess',
  ])
  const isMigration = file.startsWith('backend/db/migrations/')
  for (const { ast } of asts) {
    walkAst(ast, (n) => {
      if ((n.type === 'ClassMethod' || n.type === 'ObjectMethod') && n.key?.name) {
        methodBodies.set(n.key.name, n)
      }
      if (
        isSocket &&
        n.type === 'CallExpression' &&
        n.callee?.type === 'MemberExpression' &&
        n.callee.object?.type === 'ThisExpression' &&
        n.callee.property?.name === 'createSocket'
      ) {
        const hNode = n.arguments?.[1]
        const hName =
          hNode?.type === 'MemberExpression' && hNode.object?.type === 'ThisExpression'
            ? hNode.property?.name
            : null
        const useTx = n.arguments?.[3]
        if (hName && useTx?.type === 'BooleanLiteral' && useTx.value === false) nonTxHandlers.add(hName)
      }
    })
  }
  const hasAccessOrHelper = (methodNode, depth = 0) => {
    if (!methodNode) return false
    if (astHasIdent(methodNode, ACCESS_HELPERS)) return true
    if (depth >= 1) return false
    let found = false
    walkAst(methodNode, (n) => {
      if (found) return
      if (
        n.type === 'CallExpression' &&
        n.callee?.type === 'MemberExpression' &&
        n.callee.object?.type === 'ThisExpression'
      ) {
        const nm = n.callee.property?.name
        if (nm && methodBodies.has(nm) && hasAccessOrHelper(methodBodies.get(nm), depth + 1)) found = true
      }
    })
    return found
  }
  for (const { ast } of asts) {
    walkAst(ast, (n) => {
      const ln = n.loc?.start?.line
      const endLn = n.loc?.end?.line || ln
      const touchesAdded = ln && [...addedLines].some((al) => al >= ln && al <= endLn)
      if (!touchesAdded) return

      // 1. Raw SQL template interpolation (supports multiline SQL templates; exempts migrations & uppercase-const DDL identifiers!)
      if (
        !isMigration &&
        n.type === 'CallExpression' &&
        n.callee?.type === 'MemberExpression' &&
        n.callee.property?.name === 'query'
      ) {
        const arg0 = n.arguments?.[0]
        if (arg0?.type === 'TemplateLiteral' && arg0.expressions?.length > 0) {
          const quasis = arg0.quasis.map((q) => q.value.raw).join(' ')
          const isDdlConst =
            /^\s*(?:DROP|CREATE|ALTER|REFRESH)\b/i.test(quasis) &&
            arg0.expressions.every((e) => e.type === 'Identifier' && /^[A-Z][A-Z0-9_]*$/.test(e.name))
          if (!isDdlConst) {
            emit({
              severity: 'high',
              code: 'raw-sql-interpolation',
              file,
              line: ln,
              message: 'Template interpolation inside SQL .query() — use bind replacements instead.',
            })
          }
        }
      }

      // 2. Direct innerHTML assignment (AssignmentExpression only — never triggers on === comparison!)
      if (
        n.type === 'AssignmentExpression' &&
        n.left?.type === 'MemberExpression' &&
        !n.left.computed &&
        n.left.property?.name === 'innerHTML'
      ) {
        emit({
          severity: 'high',
          code: 'unsafe-html-sink',
          file,
          line: ln,
          message: 'Direct .innerHTML assignment — verify sanitization against XSS.',
        })
      }

      // 3. CARE #551 regression guard: data['userid'] or data.userid
      if (n.type === 'MemberExpression' && n.object?.type === 'Identifier' && n.object.name === 'data') {
        const isLower =
          (!n.computed && n.property?.name === 'userid') ||
          (n.computed && n.property?.type === 'StringLiteral' && n.property.value === 'userid')
        if (isLower)
          emit({
            severity: 'high',
            code: 'userid-case-typo',
            file,
            line: ln,
            message: 'Lowercase `userid` on `data` — CARE payloads use camelCase `userId`.',
          })
      }

      // 4. Socket model write missing transaction/options forwarding (skip non-tx handlers!)
      if (
        isSocket &&
        n.type === 'CallExpression' &&
        n.callee?.type === 'MemberExpression' &&
        WRITE_METHODS.has(n.callee.property?.name)
      ) {
        const obj = n.callee.object
        const isModels =
          obj?.type === 'MemberExpression' &&
          obj.object?.type === 'MemberExpression' &&
          obj.object.object?.type === 'ThisExpression' &&
          obj.object.property?.name === 'models'
        if (isModels) {
          let enclosing = null
          for (const [nm, mNode] of methodBodies) {
            if (mNode.loc?.start?.line <= ln && mNode.loc?.end?.line >= ln) {
              enclosing = nm
              break
            }
          }
          if (!enclosing || !nonTxHandlers.has(enclosing)) {
            const hasTxArg = (n.arguments || []).some((arg) =>
              astHasIdent(arg, new Set(['transaction', 'options', 'tx'])),
            )
            if (!hasTxArg) {
              emit({
                severity: 'high',
                code: 'missing-transaction-opt',
                file,
                line: ln,
                message:
                  'Model write in socket handler without `{ transaction: options.transaction }` or `options` forwarding.',
              })
            }
          }
        }
      }

      // 5. New createSocket handler access-check advisory (checks handler + 1-hop same-file helpers!)
      if (
        isSocket &&
        n.type === 'CallExpression' &&
        n.callee?.type === 'MemberExpression' &&
        n.callee.object?.type === 'ThisExpression' &&
        n.callee.property?.name === 'createSocket'
      ) {
        const evt = n.arguments?.[0]?.type === 'StringLiteral' ? n.arguments[0].value : null
        const hNode = n.arguments?.[1]
        const hName =
          hNode?.type === 'MemberExpression' && hNode.object?.type === 'ThisExpression'
            ? hNode.property?.name
            : null
        if (evt && hName && methodBodies.has(hName)) {
          if (!hasAccessOrHelper(methodBodies.get(hName))) {
            emit({
              severity: 'medium',
              code: 'socket-access-advisory',
              file,
              line: ln,
              message: `Socket event "${evt}" -> ${hName}() has no explicit access-check helper — verify authorization.`,
            })
          }
        }
      }

      // 6. Leftover debug statements
      if (isProdSrc && n.type === 'DebuggerStatement') {
        emit({
          severity: 'low',
          code: 'debug-statement',
          file,
          line: ln,
          message: 'Leftover `debugger` statement in production code.',
        })
      }
      if (
        isProdSrc &&
        n.type === 'CallExpression' &&
        n.callee?.type === 'MemberExpression' &&
        n.callee.object?.name === 'console' &&
        n.callee.property?.name === 'log'
      ) {
        emit({
          severity: 'low',
          code: 'debug-statement',
          file,
          line: ln,
          message: 'Leftover `console.log()` in production code.',
        })
      }
    })
  }

  // Line-level checks for Vue template directives (`v-html`), `publicTable`, and Vue lifecycle listeners
  for (const { line, text } of entry.added) {
    const trimmed = text.trim()
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('*')) continue
    if (isVue && /\bv-html\s*=/.test(text)) {
      emit({
        severity: 'high',
        code: 'unsafe-html-sink',
        file,
        line,
        message: 'Direct `v-html` directive — verify sanitization against XSS.',
      })
    }
    if (isModel && /\bpublicTable\s*=\s*(?:true|\{)/.test(text)) {
      emit({
        severity: 'medium',
        code: 'public-table-exposed',
        file,
        line,
        message: 'Model sets `publicTable` — verify no private or PII columns are exposed.',
      })
    }
    if (isVue && /\b(window|document)\.addEventListener\s*\(\s*['"]([^'"]+)['"]/.test(text)) {
      const m = text.match(/\b(window|document)\.addEventListener\s*\(\s*['"]([^'"]+)['"]/)
      const evtName = m[2]
      const isDragEvt = /^(?:mousemove|mouseup|pointermove|pointerup)$/.test(evtName)
      const remRe = new RegExp(`\\b${m[1]}\\.removeEventListener\\s*\\(\\s*['"]${evtName}['"]`)
      if (!remRe.test(src) && !isDragEvt) {
        emit({
          severity: 'medium',
          code: 'listener-without-cleanup',
          file,
          line,
          message: `${m[1]}.addEventListener("${evtName}") without matching removeEventListener cleanup.`,
        })
      }
    }
    if (isVue && /\bsetInterval\s*\(/.test(text) && !/\bclearInterval\s*\(/.test(src)) {
      emit({
        severity: 'medium',
        code: 'interval-without-cleanup',
        file,
        line,
        message: 'setInterval in Vue component without clearInterval cleanup.',
      })
    }
  }
  return findings
}

function mapChangedSymbols(db, file, hunks) {
  const isModelFile = /^backend\/db\/models\/([^/]+)\.js$/.test(file)
  const syms = db
    .prepare(
      "select line,ref,txt from fact where file=? and (ref like 'symbol:%' or ref like 'event:%' or ref like 'style:%') order by line",
    )
    .all(file)
  const hit = new Map()
  if (isModelFile) {
    const stem = path.posix.basename(file, '.js')
    hit.set('model:' + stem + '@1', { ref: 'model:' + stem, start: 1, end: 1 })
  }
  for (const [hs, he] of hunks) {
    for (const s of syms) {
      const sm = s.txt.match(/\bL(\d+)-(\d+)/)
      const a = sm ? Number(sm[1]) : s.line
      const b = sm ? Number(sm[2]) : s.line
      if (a <= he && b >= hs) {
        hit.set(s.ref + '@' + a, { ref: s.ref, start: a, end: b })
      }
    }
  }
  return [...hit.values()]
}

function blastRadius(db, changedFiles, changedSymbols) {
  const changedSet = new Set(changedFiles)
  const callers = new Set()
  const tests = new Set()
  const docs = new Set()
  const patterns = new Set()

  // Query BOTH edge AND fact tables (cross-layer event:* and model:* refs live in fact.ref!)
  const impStmt = db.prepare(
    "select distinct f.file from edge e join fact f on f.id=e.id where e.ref=? and f.file not like 'patterns/%' order by f.file",
  )
  const factRefStmt = db.prepare(
    "select distinct file from fact where ref=? and file not like 'patterns/%' order by file",
  )
  const allPats = db
    .prepare("select distinct file, txt from fact where file like 'patterns/%' and ref like 'pattern:%'")
    .all()

  const addConsumer = (f) => {
    if (changedSet.has(f) || f.startsWith('backend/db/migrations/') || f.includes('/regression_stories/'))
      return
    if (/(?:^|\/)tests?\//.test(f) || /\.(?:test|spec)\./.test(f)) tests.add(f)
    else if (f.endsWith('.rst') || f.startsWith('docs/')) docs.add(f)
    else callers.add(f)
  }

  for (const file of changedFiles) {
    for (const row of impStmt.all('file:' + file)) addConsumer(row.file)
    const base = path.posix.basename(file, path.posix.extname(file))
    if (base.length >= 4) {
      const docHits = db
        .prepare(
          "select distinct file from fact where file like 'docs/%.rst' and (txt like ? or ref like ?) limit 5",
        )
        .all('%' + base + '%', '%' + base + '%')
      for (const d of docHits) docs.add(d.file)
    }
    for (const p of allPats) {
      if (p.file.includes('patterns/general/') || p.file.includes('patterns/process/')) continue
      for (const gm of p.txt.matchAll(/-\s*"([^"]+)"/g)) {
        const rule = gm[1].trim()
        if (rule === '**') continue
        try {
          if (
            path.posix.matchesGlob ? path.posix.matchesGlob(file, rule) : file.startsWith(rule.split('*')[0])
          ) {
            patterns.add(p.file)
            break
          }
        } catch {}
      }
    }
  }

  for (const sym of changedSymbols) {
    if (sym.ref.startsWith('event:') || sym.ref.startsWith('model:')) {
      for (const row of impStmt.all(sym.ref)) addConsumer(row.file)
      for (const row of factRefStmt.all(sym.ref)) addConsumer(row.file)
    }
  }

  const testCommands = []
  if (changedFiles.some((f) => f.startsWith('frontend/')))
    testCommands.push('npm --prefix frontend run test:unit')
  if (changedFiles.some((f) => f.startsWith('backend/'))) testCommands.push('npm --prefix backend test')

  return {
    callers: [...callers].sort().slice(0, 20),
    totalCallers: callers.size,
    callersTruncated: callers.size > 20,
    tests: [...tests].sort().slice(0, 12),
    testCommands,
    docs: [...docs].sort().slice(0, 10),
    patterns: [...patterns].slice(0, 5),
  }
}

function analyzePatch(db, root, opts = {}) {
  const t0 = performance.now()
  const { mode, label, entries } = collectDiff(root, opts)
  const fileReports = []
  const findings = []
  const allChangedSymbols = []
  const impactFiles = []

  for (const entry of entries) {
    impactFiles.push(entry.file)
    if (entry.oldFile) impactFiles.push(entry.oldFile)

    if (entry.status === 'D') {
      fileReports.push({
        file: entry.file,
        status: 'D',
        addedLines: 0,
        removedLines: entry.removed.length,
        hunks: entry.hunks,
        symbols: [],
        syntaxOk: true,
      })
      continue
    }
    if (entry.binary) {
      fileReports.push({
        file: entry.file,
        status: entry.status,
        binary: true,
        addedLines: 0,
        removedLines: 0,
        hunks: [],
        symbols: [],
        syntaxOk: true,
      })
      continue
    }

    const checked = entry.skipped ? { ok: false, reason: entry.skipped } : safeCheckoutFile(root, entry.file)
    if (!checked.ok) {
      findings.push({
        severity: 'error',
        code: 'unreadable-file',
        file: entry.file,
        line: 1,
        message: `Skipped unreadable or unsafe path (${checked.reason}).`,
      })
      fileReports.push({
        file: entry.file,
        status: entry.status,
        skipped: checked.reason,
        addedLines: entry.added.length,
        removedLines: entry.removed.length,
        hunks: entry.hunks,
        symbols: [],
        syntaxOk: false,
      })
      continue
    }

    const src = fs.readFileSync(checked.abs, 'utf8')
    const syntax = checkSyntax(entry.file, src)
    const risks = auditRisks(entry.file, src, entry, syntax.asts)
    const symbols = mapChangedSymbols(db, entry.file, entry.hunks)
    allChangedSymbols.push(...symbols)
    findings.push(...syntax.errors, ...risks)

    fileReports.push({
      file: entry.file,
      oldFile: entry.oldFile || undefined,
      status: entry.status,
      untracked: !!entry.untracked,
      addedLines: entry.added.length,
      removedLines: entry.removed.length,
      hunks: entry.hunks,
      symbols: symbols.map((s) => `${s.ref}@L${s.start}-${s.end}`),
      syntaxOk: syntax.errors.length === 0,
    })
  }

  const impact = blastRadius(db, [...new Set(impactFiles)], allChangedSymbols)
  const counts = { error: 0, high: 0, medium: 0, low: 0 }
  for (const f of findings) counts[f.severity] = (counts[f.severity] || 0) + 1
  const status = counts.error > 0 ? 'fail' : counts.high > 0 ? 'warn' : 'pass'

  return {
    status,
    mode,
    base: label,
    ms: Math.round(performance.now() - t0),
    filesChanged: fileReports.length,
    counts,
    files: fileReports,
    findings,
    impact,
  }
}

const escMd = (s) =>
  String(s || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[|`<>]/g, (ch) => '\\' + ch)

function formatText(report) {
  const out = []
  const badge = report.status === 'fail' ? 'FAIL' : report.status === 'warn' ? 'WARN' : 'PASS'
  out.push(
    `CARE patch-check [${badge}] · mode=${report.mode} · base=${report.base} · ${report.filesChanged} file(s) · ${report.ms}ms`,
  )
  if (!report.filesChanged) {
    out.push('No changed files found.')
    return out.join('\n')
  }
  out.push('Changed files:')
  for (const f of report.files) {
    const syms = f.symbols.length ? ' · ' + f.symbols.slice(0, 4).join(', ') : ''
    const tag = !f.syntaxOk ? 'ERR' : f.binary ? 'BIN' : f.status === 'D' ? 'DEL' : 'OK '
    out.push(
      `  ${tag} ${f.oldFile ? `${f.oldFile} -> ` : ''}${f.file} (+${f.addedLines}/-${f.removedLines})${syms}`,
    )
  }
  if (report.findings.length) {
    out.push(
      `Findings (${report.counts.error} error, ${report.counts.high} high, ${report.counts.medium} medium, ${report.counts.low} low):`,
    )
    for (const x of report.findings.slice(0, 20)) {
      out.push(`  [${x.severity.toUpperCase()}] ${x.file}:${x.line} (${x.code}) ${x.message}`)
    }
  } else {
    out.push('Findings: 0 static issues detected.')
  }
  if (report.impact.callers.length) {
    out.push(
      `Blast radius (${report.impact.totalCallers} caller/consumer file(s)): ${report.impact.callers.slice(0, 8).join(', ')}${report.impact.totalCallers > 8 ? ` (+${report.impact.totalCallers - 8} more)` : ''}`,
    )
  }
  if (report.impact.tests.length) out.push(`Affected unit tests: ${report.impact.tests.join(', ')}`)
  if (report.impact.testCommands.length)
    out.push(`Suggested test runs: ${report.impact.testCommands.join(' ; ')}`)
  if (report.impact.docs.length) out.push(`Docs to check: ${report.impact.docs.join(', ')}`)
  return out.join('\n')
}

function formatMarkdown(report) {
  const icon = report.status === 'fail' ? '❌' : report.status === 'warn' ? '⚠️' : '✅'
  const lines = [
    `<!-- care-patch-check -->`,
    `### ${icon} CARE Static Patch Analysis (\`${report.status.toUpperCase()}\`)`,
    '',
    `| Metric | Value |`,
    `|---|---|`,
    `| Mode / Base | \`${escMd(report.mode)}\` · \`${escMd(report.base)}\` |`,
    `| Changed files | ${report.filesChanged} |`,
    `| Syntax / Risk Findings | ${report.counts.error} error · ${report.counts.high} high · ${report.counts.medium} medium · ${report.counts.low} low |`,
    `| Downstream Callers | ${report.impact.totalCallers} |`,
    `| Analysis Time | ${report.ms} ms (100% static, 0 LLM calls) |`,
    '',
  ]
  if (report.findings.length) {
    lines.push('#### Findings', '| Severity | Location | Rule | Details |', '|---|---|---|---|')
    for (const x of report.findings.slice(0, 25)) {
      lines.push(
        `| **${x.severity.toUpperCase()}** | \`${escMd(x.file)}:${x.line}\` | \`${escMd(x.code)}\` | ${escMd(x.message)} |`,
      )
    }
    lines.push('')
  }
  if (report.files.length) {
    lines.push('<details><summary>Changed Symbols & Blast Radius</summary>', '')
    for (const f of report.files.slice(0, 40)) {
      const symText = f.symbols.length
        ? ' — ' +
          f.symbols
            .slice(0, 5)
            .map((s) => `\`${escMd(s)}\``)
            .join(', ')
        : ''
      lines.push(`- \`${escMd(f.file)}\` (${f.status}, +${f.addedLines}/-${f.removedLines})${symText}`)
    }
    if (report.impact.callers.length)
      lines.push(
        '',
        '**Downstream callers/consumers:** ' +
          report.impact.callers
            .slice(0, 10)
            .map((c) => `\`${escMd(c)}\``)
            .join(', '),
      )
    if (report.impact.tests.length)
      lines.push(
        '',
        '**Affected unit tests:** ' + report.impact.tests.map((t) => `\`${escMd(t)}\``).join(', '),
      )
    if (report.impact.docs.length)
      lines.push('', '**Docs to check:** ' + report.impact.docs.map((d) => `\`${escMd(d)}\``).join(', '))
    lines.push('', '</details>')
  }
  const md = lines.join('\n')
  return md.length > 60000 ? md.slice(0, 59900) + '\n\n*(Report truncated to fit GitHub comment limit)*' : md
}

module.exports = {
  analyzePatch,
  formatText,
  formatMarkdown,
  parseUnifiedDiff,
  checkSyntax,
  auditRisks,
  safeCheckoutFile,
}
