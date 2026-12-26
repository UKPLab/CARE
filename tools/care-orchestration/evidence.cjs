'use strict'
const fs = require('node:fs'),
  path = require('node:path').posix
const { resolveFile } = require('./reads.cjs')
const { hash } = require('./indexer.cjs')
const { notes } = require('./extract.cjs')

function behavior(db, root, rows) {
  const found = new Map()
  for (const { file, line, ref } of rows) {
    const src = source(db, root, file)
    if (!src?.includes('@care')) continue
    const handler = handlerLine(db, file, line, ref)
    for (const n of new Set([line, handler])) {
      try {
        for (const note of notes(file, src, n)) {
          if (!found.has(note)) found.set(note, 'Doc ' + path.basename(file) + ':' + n + ' ' + note)
          if (found.size === 3) return [...found.values()]
        }
      } catch { /* Optional notes must not block source lookup. */ }
    }
  }
  return [...found.values()]
}
function handlerLine(db, file, line, ref) {
  if (!ref?.startsWith('event:')) return line
  const row = db.prepare('select txt from fact where file=? and line=? and ref=?').get(file, line, ref)
  return Number(row?.txt.match(/\bhandler \S+ L(\d+)-/)?.[1] || line)
}

// Only show local evidence whose bytes still match the active index.
function source(db, root, file) {
  const row = db.prepare('select digest from files where file=?').get(file)
  if (!row) return
  try {
    const src = fs.readFileSync(resolveFile(db, root, file), 'utf8')
    if (hash(src) === row.digest) return src
  } catch {
    /* Missing optional evidence is never a reason to guess. */
  }
}

function testing(db, root, file) {
  const side = file.split('/')[0]
  if (!['frontend', 'backend'].includes(side)) return
  const manifest = side + '/package.json'
  const raw = source(db, root, manifest)
  if (!raw) return
  let pkg
  try {
    pkg = JSON.parse(raw)
  } catch {
    return
  }
  const scripts = pkg?.scripts
  if (!scripts || typeof scripts !== 'object') return
  // Only describe declared capabilities. Do not copy shell commands from a checkout.
  const unit = typeof scripts['test:unit'] === 'string'
  const name = unit ? 'test:unit' : typeof scripts.test === 'string' ? 'test' : null
  const parts = []
  if (name) {
    const runner = /^node --test(?: |$)/.test(scripts[name])
      ? ' (node --test)'
      : /\bjest\b/.test(scripts[name])
        ? ' (jest)'
        : ''
    parts.push(name + runner)
    if (scripts['pre' + name] || scripts['post' + name]) parts.push('inspect hooks before running')
  } else parts.push('no test or test:unit script')
  const deps = { ...pkg.dependencies, ...pkg.devDependencies }
  for (const dep of ['happy-dom', 'jsdom', '@vue/test-utils'])
    if (typeof deps[dep] === 'string') parts.push(dep)
  return 'Tests ' + manifest + ' ' + parts.join(', ')
}

// A tag alone can refer to an unrelated component. Require the exact import path.
// Also follow aliased imports (e.g. import TablePagination from './table/Pagination.vue').
function parents(db, first, text, rows, src) {
  if (!first.file.endsWith('.vue')) return []
  const component = db
    .prepare(
      "select ref from fact where file=? and ref like 'component:%' and (txt like 'Vue component %' or txt like 'Shared Vue component %') order by line limit 1",
    )
    .get(first.file)
  const byRef = component
    ? db
        .prepare('select file,line,txt from fact where ref in (?,?) and file<>? order by file,line')
        .all(component.ref, 'component:' + path.basename(first.file, '.vue'), first.file)
    : []
  // Also find any Vue file importing this exact file under an alias, then inspect its renders lines.
  const importers = db
    .prepare(
      "select distinct f.file from edge e join fact f on f.id=e.id where e.ref=? and f.ref like 'import:%' and f.file<>? and f.file like '%.vue' limit 20",
    )
    .all('file:' + first.file, first.file)
  const seenHit = new Set(byRef.map((h) => h.file + ':' + h.line))
  const hits = [...byRef]
  const fileRenders = db.prepare(
    "select file,line,txt from fact where file=? and ref like 'component:%' and txt like '% renders %' order by line",
  )
  for (const { file: impFile } of importers) {
    for (const h of fileRenders.all(impFile)) {
      const key = h.file + ':' + h.line
      if (!seenHit.has(key)) {
        seenHit.add(key)
        hits.push(h)
      }
    }
  }
  const mentioned = new Set(text.match(/[\w$]+/g) || [])
  const candidates = []
  for (const hit of hits) {
    const m = hit.txt.match(/^\S+ renders \S+ (@\/\S+|\.\.?\/\S+)(?: (.*))?$/)
    if (!m) continue
    const target = m[1].startsWith('@/')
      ? path.join('frontend/src', m[1].slice(2))
      : path.join(path.dirname(hit.file), m[1])
    if (target !== first.file) continue
    const named = mentioned.has(path.basename(hit.file, '.vue'))
    const linked = rows.some((r) => r.file === hit.file && r.line === hit.line)
    const attrs = []
    for (const a of (m[2] || '').matchAll(/(?:^|\s)([:@][\w.-]+)="([\w.$-]{1,48})"/g)) {
      const key = a[1].slice(1).split('.')[0]
      const prop = key.replace(/-([a-z])/g, (_, c) => c.toUpperCase())
      if (
        a[1][0] === '@'
          ? text.includes(a[1]) || (named && mentioned.has(key))
          : /^(true|false)$/.test(a[2]) && src.includes('this.' + prop)
      )
        attrs.push(a[0].trim())
    }
    if (!linked && !attrs.length) continue
    candidates.push({
      ...hit,
      attrs: attrs.slice(0, 2),
      score: Number(named) * 8 + Number(linked) * 4 + Math.min(attrs.length, 2),
    })
  }
  const seen = new Set(),
    out = []
  for (const r of candidates.sort((a, b) => b.score - a.score || a.line - b.line)) {
    if (seen.has(r.file)) continue
    seen.add(r.file)
    out.push({ file: r.file, line: r.line, suffix: r.attrs.length ? ' ' + r.attrs.join(' ') : '' })
    if (out.length === 2) break
  }
  return out
}

// Surface sibling methods that mutate or watch the same Vue state fields touched by the target snippet.
function stateCompanions(db, file, snippetLines, targetMethod) {
  if (!file.endsWith('.vue')) return
  const text = (snippetLines || []).join('\n')
  const states = db
    .prepare("select ref,line from fact where file=? and ref like 'state:%' order by line")
    .all(file)
  if (!states.length) return
  const touched = states
    .map((s) => s.ref.slice(6))
    .filter((k) => {
      const esc = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      return new RegExp('(?:this\\.|\\b)' + esc + '\\b').test(text)
    })
  if (!touched.length) return
  const writes = db
    .prepare(
      "select ref,line,txt from fact where file=? and (ref like 'write:%' or ref like 'watch:%') order by line",
    )
    .all(file)
  const symMap = new Map()
  for (const s of db
    .prepare("select line,ref,txt from fact where file=? and ref like 'symbol:%'")
    .all(file)) {
    const name = s.ref.slice(7),
      end = Number(s.txt.match(/\bL\d+-(\d+)/)?.[1] || s.line)
    symMap.set(name, name + '@' + s.line + (end > s.line ? '-' + end : ''))
  }
  const groups = []
  for (const k of touched.slice(0, 2)) {
    const peers = new Set()
    for (const w of writes) {
      if (w.ref !== 'write:' + k && w.ref !== 'watch:' + k) continue
      const m = w.txt.match(/^\S+\s+(\S+)\s+(?:mutates|watch)/)
      const who = w.ref.startsWith('watch:') ? 'watch:' + k : m?.[1]
      if (who && who !== targetMethod) peers.add(symMap.get(who) || who + '@' + w.line)
    }
    if (peers.size) groups.push(k + ': ' + [...peers].slice(0, 3).join(', '))
  }
  return groups.length ? 'State ' + groups.join(' · ') : undefined
}

// Find actual existing test files that directly import/cover the target file.
function testFiles(db, file) {
  const hits = db
    .prepare(
      "select distinct f.file from edge e join fact f on f.id=e.id where e.ref=? and (f.file like '%/tests/%' or f.file like '%.test.%' or f.file like '%.spec.%') and f.file not like '%/regression_stories/%' order by f.file limit 3",
    )
    .all('file:' + file)
  return hits.map((r) => r.file)
}

// Surface a nearby sibling condition only when the parent actually passes
// that prop. It is an example of a guard, not a claim that it covers the target.
function siblingGuard(file, src, row, callers) {
  const props = new Set(
    callers.flatMap((c) =>
      Array.from(c.suffix.matchAll(/:([\w-]+)="(?:true|false)"/g), (m) =>
        m[1].replace(/-([a-z])/g, (_, ch) => ch.toUpperCase()),
      ),
    ),
  )
  if (!props.size || !row.ref?.startsWith('literal:')) return
  const { parseFile, walk } = require('./extract.cjs')
  const { ast, code } = parseFile(file, src)
  let guard
  walk(ast, (node) => {
    if (node.type !== 'BlockStatement') return
    const index = node.body.findIndex((n) => n.loc.start.line <= row.line && n.loc.end.line >= row.line)
    const prev = node.body[index - 1]
    if (prev?.type !== 'IfStatement' || prev.alternate || row.line - prev.loc.end.line > 12) return
    const check = code.slice(prev.test.start, prev.test.end)
    const m = check.match(/^!?this\.([\w$]+)$/)
    if (!m || !props.has(m[1])) return
    const target = node.body[index]
    guard =
      'adjacent if (' +
      check +
      ')@' +
      prev.loc.start.line +
      '-' +
      prev.loc.end.line +
      ' · statement@' +
      target.loc.start.line +
      '-' +
      target.loc.end.line
  })
  return guard
}

// Compact Vue SFC section map (template/script/scriptSetup/style exact line bounds).
function vueSections(file, src, prefix = 'Sections') {
  if (!file.endsWith('.vue')) return
  try {
    const { descriptor: d, errors } = require('@vue/compiler-sfc').parse(src, { filename: file })
    if (errors.length) return
    const parts = []
    const span = (label, blk) => {
      if (blk?.loc) parts.push(label + '@' + blk.loc.start.line + '-' + blk.loc.end.line)
    }
    span('template', d.template)
    span('script', d.script)
    span('scriptSetup', d.scriptSetup)
    for (const s of d.styles || []) span('style', s)
    return parts.length ? prefix + ' ' + parts.join(' · ') : undefined
  } catch {
    return
  }
}

// Compact Vue component contract (props, emits, inject, data, watch, subs) from indexed facts.
function vueContract(db, file) {
  if (!file.endsWith('.vue')) return
  const rows = db
    .prepare(
      "select ref from fact where file=? and (ref like 'props:%' or ref like 'emits:%' or ref like 'inject:%' or ref like 'state:%' or ref like 'watch:%' or ref like 'subs:%') order by line",
    )
    .all(file)
  if (!rows.length) return
  const limits = { props: 8, emits: 5, inject: 4, data: 6, watch: 4, subs: 4 }
  const buckets = new Map()
  for (const { ref } of rows) {
    const i = ref.indexOf(':')
    const key = ref.startsWith('state:') ? 'data' : ref.slice(0, i)
    if (!buckets.has(key)) buckets.set(key, new Set())
    buckets.get(key).add(ref.slice(i + 1))
  }
  const parts = []
  for (const [key, cap] of Object.entries(limits)) {
    const values = buckets.get(key)
    if (!values) continue
    const more = values.size > cap ? ' +' + (values.size - cap) : ''
    parts.push(key + ': ' + [...values].slice(0, cap).join(', ') + more)
  }
  return parts.length ? 'Contract ' + parts.join(' · ') : undefined
}

// Resolve inherited base-class helper methods called via `this.<method>(` inside the target method.
// Strictly requires a resolved import/require for the enclosing class's superclass and verified base source.
function baseClassHelpers(db, root, file, src, scanText, targetLine = 1) {
  if (!/\.[cm]?js$/.test(file)) return
  // Find the enclosing class declaration for targetLine (or sole class in file).
  const classes = [...src.matchAll(/\bclass\s+([A-Za-z_$][\w$]*)\s+extends\s+([A-Za-z_$][\w$]*)\b/g)]
  if (!classes.length) return
  let baseName = null
  for (const m of classes) {
    const clLine = (src.slice(0, m.index).match(/\n/g)?.length || 0) + 1
    if (clLine <= targetLine) baseName = m[2]
  }
  if (!baseName && classes.length === 1) baseName = classes[0][2]
  if (!baseName) return
  let baseFile = null
  const reqRe = new RegExp(
    `(?:const|let|var)\\s+(?:\\{[^}]*\\b${baseName}\\b[^}]*\\}|${baseName})\\s*=\\s*require\\(['"]([^'"]+)['"]\\)|import\\s+(?:\\{[^}]*\\b${baseName}\\b[^}]*\\}|${baseName})\\s+from\\s+['"]([^'"]+)['"]`,
  )
  const rm = src.match(reqRe)
  const spec = rm?.[1] || rm?.[2]
  if (!spec || !spec.startsWith('.')) return
  const cand = path.normalize(path.join(path.dirname(file), spec))
  for (const p of [cand, cand + '.js', cand + '/index.js']) {
    if (db.prepare('select 1 from files where file=?').get(p)) {
      baseFile = p
      break
    }
  }
  if (!baseFile) return
  const baseSrc = source(db, root, baseFile)
  if (!baseSrc) return
  const baseLines = baseSrc.split(/\r?\n/)
  const localSyms = new Set(
    db
      .prepare("select ref from fact where file=? and ref like 'symbol:%'")
      .all(file)
      .map((r) => r.ref.slice(7)),
  )
  const called = []
  const seenCall = new Set()
  for (const m of scanText.matchAll(/\bthis\.([a-zA-Z_$][\w$]*)\s*\(/g)) {
    const name = m[1]
    if (localSyms.has(name) || seenCall.has(name)) continue
    seenCall.add(name)
    called.push(name)
  }
  if (!called.length) return
  const symStmt = db.prepare(
    'select line,txt from fact where file=? and ref=? COLLATE BINARY order by line limit 1',
  )
  const helpers = []
  for (const name of called) {
    const hit = symStmt.get(baseFile, 'symbol:' + name)
    if (!hit) continue
    const sm = hit.txt.match(/\bL(\d+)-(\d+)/)
    const span = sm ? 'L' + sm[1] + '-' + sm[2] : 'L' + hit.line
    const header = (baseLines[hit.line - 1] || '').trim()
    const pm = header.match(new RegExp(`(async\\s+)?${name}\\s*(\\([^)]{0,96}\\))`))
    if (!pm) continue
    const sig = (pm[1] ? 'async ' : '') + baseName + '.' + name + pm[2]
    helpers.push(sig + '@' + baseFile + ':' + span.slice(1))
    if (helpers.length === 3) break
  }
  return helpers.length ? 'Helpers ' + helpers.join(' · ') : undefined
}

function evidence(db, root, text, rows, budget = {}) {
  const [first] = rows
  const maxSnippet = budget.lines && budget.lines >= 18 ? 28 : 7
  const relatedTests = testFiles(db, first.file)
  const pkgTest = testing(db, root, first.file)
  const testsLine = pkgTest
    ? relatedTests.length && budget.lines >= 18
      ? pkgTest + ' · existing: ' + relatedTests.join(', ')
      : pkgTest
    : relatedTests.length && budget.lines >= 18
      ? 'Tests existing: ' + relatedTests.join(', ')
      : undefined
  const result = { callers: [], tests: testsLine, lineCounts: {} }
  if (budget.lines >= 18) {
    const count = db.prepare("select txt from fact where file=? and ref like 'file:%' limit 1")
    for (const { file } of rows.slice(0, 3)) {
      const n = count.get(file)?.txt.match(/(\d+) lines$/)
      if (n) result.lineCounts[file] = Number(n[1])
    }
  }
  if (!/\.(vue|[cm]?js|ts|css)$/.test(first.file)) return result
  const src = source(db, root, first.file)
  if (!src) return result
  result.callers = parents(db, first, text, rows, src)
  try {
    result.guard = siblingGuard(first.file, src, first, result.callers)
  } catch {
    /* Static guard unavailable. */
  }
  const line = handlerLine(db, first.file, first.line, first.ref)
  if (src.includes('@care')) {
    try {
      const list = notes(first.file, src, line)
      const priority = ['Invariant ', 'Access ', 'Why ', 'Edge ', 'SideEffect ', 'Pattern ', 'Test ']
      const ordered = [...list].sort((a, b) => {
        const ai = priority.findIndex((p) => a.startsWith(p))
        const bi = priority.findIndex((p) => b.startsWith(p))
        return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi)
      })
      if (ordered.length) {
        result.doc = 'Doc ' + path.basename(first.file) + ':' + line + ' ' + ordered[0]
        if (budget.lines >= 18 && ordered.length > 1) {
          result.docs = ordered.slice(0, 2).map((n) => 'Doc ' + path.basename(first.file) + ':' + line + ' ' + n)
        }
      }
    } catch {
      /* A parse warning is handled by the index. */
    }
  }
  const lines = src.split(/\r?\n/)
  const at = lines[first.line - 1]?.trim() || ''
  // A component's name declaration is rarely the implementation. Look for an
  // actual native tag explicitly mentioned in the issue, inside the template.
  if (first.file.endsWith('.vue') && /^name\s*:/.test(at)) {
    const tags = new Set(Array.from(text.matchAll(/<([a-z][a-z0-9-]{1,24})(?=[\s>])/g), (m) => m[1]))
    if (tags.size) {
      const { descriptor, errors } = require('@vue/compiler-sfc').parse(src, { filename: first.file })
      if (!errors.length) {
        const stack = [descriptor.template?.ast]
        while (stack.length) {
          const node = stack.pop()
          if (!node) continue
          if (node.type === 1 && node.tagType === 0 && tags.has(node.tag)) {
            const n = node.loc.start.line,
              raw = lines[n - 1]?.trim()
            if (raw?.startsWith('<' + node.tag) && raw.endsWith('>') && raw.length <= 150) {
              result.snippet = [n + ' ' + lines[n - 1]]
              break
            }
          }
          if (Array.isArray(node.children)) stack.push(...node.children.slice().reverse())
        }
      }
    }
  }
  // In rich plans (lines>=18), return tiny files completely, complete methods up to 22 lines,
  // or complete CSS rules — avoiding truncated 6-line chops that force follow-up reads!
  let targetMethod = first.ref?.startsWith('symbol:') ? first.ref.slice(7) : null
  let methodSpan = null
  if (!result.snippet && budget.lines >= 18 && lines.length <= 45) {
    result.snippet = lines.map((s, i) => i + 1 + ' ' + s)
  }
  if (!result.snippet && first.ref?.startsWith('style:')) {
    const sf = db
      .prepare('select txt from fact where file=? and line=? and ref=? limit 1')
      .get(first.file, first.line, first.ref)
    const sm = sf?.txt.match(/\bL(\d+)-(\d+)/)
    let end = sm ? Math.min(lines.length, Number(sm[2]), first.line + 13) : first.line
    if (!sm) {
      for (let i = first.line - 1; i < Math.min(lines.length, first.line + 13); i++) {
        end = i + 1
        if (lines[i].includes('}')) break
      }
    }
    result.snippet = lines.slice(first.line - 1, end).map((s, i) => first.line + i + ' ' + s)
  }
  if (!result.snippet) {
    const def = db
      .prepare(
        "select ref,line,txt from fact where file=? and line=? and ref like 'symbol:%' order by id limit 1",
      )
      .get(first.file, first.line)
    const end = Number(def?.txt.match(/\bL\d+-(\d+)/)?.[1])
    if (def) {
      targetMethod = def.ref.slice(7)
      if (end >= first.line) methodSpan = [first.line, end]
    }
    if (end >= first.line && end - first.line < maxSnippet) {
      result.snippet = lines.slice(first.line - 1, end).map((s, i) => first.line + i + ' ' + s)
    } else if (end >= first.line && budget.lines >= 18) {
      const sliceEnd = Math.min(end, first.line + (budget.highConf ? 25 : 19))
      result.snippet = [
        ...lines.slice(first.line - 1, sliceEnd).map((s, i) => first.line + i + ' ' + s),
        ...(sliceEnd < end ? ['… rest: ' + first.file + ':' + (sliceEnd + 1) + '-' + end] : []),
      ]
    } else if (budget.lines >= 18 && !def) {
      // Check if target line sits inside a compact enclosing method!
      const syms = db
        .prepare(
          "select ref,line,txt from fact where file=? and ref like 'symbol:%' and line<=? order by line desc limit 12",
        )
        .all(first.file, first.line)
      for (const s of syms) {
        const se = Number(s.txt.match(/\bL\d+-(\d+)/)?.[1] || 0)
        if (se >= first.line) {
          targetMethod = s.ref.slice(7)
          methodSpan = [s.line, se]
          if (se - s.line <= maxSnippet)
            result.snippet = lines.slice(s.line - 1, se).map((l, i) => s.line + i + ' ' + l)
          break
        }
      }
    }
  }
  if (budget.lines >= 18) {
    result.sections = vueSections(first.file, src)
    const second = rows[1]
    // Only expand target #2 when it is a likely multi-file partner (explicit/ui-label/parent/child/socket),
    // not an unrelated runner-up on a single-file explicit issue.
    const partnerReasons = new Set(['path', 'identifier', 'ui-label', 'ui-icon', 'parent', 'child', 'socket-pair', 'model-link'])
    const crossLayer =
      second &&
      ((first.file.startsWith('backend/') && second.file.startsWith('frontend/')) ||
        (first.file.startsWith('frontend/') && second.file.startsWith('backend/')))
    const showSecond =
      second?.file &&
      second.file !== first.file &&
      (!budget.highConf || partnerReasons.has(second.reason) || crossLayer)
    if (showSecond) {
      const src2 = source(db, root, second.file)
      if (src2) {
        if (second.file.endsWith('.vue') && (!budget.focused || crossLayer || second.reason === 'ui-label'))
          result.sections2 = vueSections(second.file, src2, 'Sections ' + path.basename(second.file))
        if (
          (crossLayer || ['ui-label', 'identifier', 'path', 'socket-pair'].includes(second.reason)) &&
          /^(symbol|event|field|literal|ui|i18n|style|state):/.test(second.ref || '')
        ) {
          const lines2 = src2.split(/\r?\n/)
          const def2 = db
            .prepare(
              "select line,txt from fact where file=? and line=? and ref like 'symbol:%' order by id limit 1",
            )
            .get(second.file, second.line)
          const end2 = Number(def2?.txt.match(/\bL\d+-(\d+)/)?.[1] || 0)
          const from2 = def2 && end2 >= second.line ? second.line : Math.max(1, second.line - 1)
          const to2 =
            def2 && end2 >= second.line
              ? Math.min(end2, second.line + 4)
              : Math.min(lines2.length, second.line + 3)
          if (to2 >= from2)
            result.snippet2 = lines2.slice(from2 - 1, to2).map((l, i) => from2 + i + ' ' + l)
        }
      }
    }
    result.contract = vueContract(db, first.file)
    const scanChunks = []
    if (methodSpan) {
      scanChunks.push(lines.slice(methodSpan[0] - 1, Math.min(methodSpan[1], methodSpan[0] + 85)).join('\n'))
    } else {
      scanChunks.push(
        lines.slice(Math.max(0, first.line - 10), Math.min(lines.length, first.line + 50)).join('\n'),
      )
    }
    // If targetMethod has an immediate same-file caller (e.g. uploadDocument -> addDocument), scan that caller too.
    if (targetMethod) {
      const callerHit = db
        .prepare('select line,txt from fact where file=? and ref=? order by line limit 1')
        .get(first.file, 'call:' + targetMethod)
      const callerName = callerHit?.txt.split(' ')[0]
      if (callerName && callerName !== targetMethod) {
        const cs = db
          .prepare('select line,txt from fact where file=? and ref=? COLLATE BINARY limit 1')
          .get(first.file, 'symbol:' + callerName)
        const ce = Number(cs?.txt.match(/\bL\d+-(\d+)/)?.[1] || 0)
        if (cs && ce >= cs.line && ce - cs.line <= 40)
          scanChunks.push(lines.slice(cs.line - 1, ce).join('\n'))
      }
    }
    result.helpers = baseClassHelpers(db, root, first.file, src, scanChunks.join('\n'), first.line)
    const statePart = stateCompanions(
      db,
      first.file,
      result.snippet || lines.slice(Math.max(0, first.line - 3), first.line + 5),
      targetMethod,
    )
    const callerPart = targetMethod
      ? (() => {
          const cs = db
            .prepare('select line,txt from fact where file=? and ref=? order by line limit 6')
            .all(first.file, 'call:' + targetMethod)
          const who = [
            ...new Set(
              cs
                .map((c) => c.txt.split(' ')[0] + '@' + c.line)
                .filter((x) => !x.startsWith(targetMethod + '@')),
            ),
          ]
          return who.length ? 'Called by ' + who.slice(0, 4).join(', ') : ''
        })()
      : ''
    const calleePart = methodSpan
      ? (() => {
          const outs = db
            .prepare(
              "select distinct ref from fact where file=? and line between ? and ? and ref like 'call:%' limit 8",
            )
            .all(first.file, methodSpan[0], methodSpan[1])
          const defs = []
          const symLookup = db.prepare(
            'select line,txt from fact where file=? and ref=? COLLATE BINARY limit 1',
          )
          for (const o of outs) {
            const nm = o.ref.slice(5)
            if (nm === targetMethod) continue
            const d = symLookup.get(first.file, 'symbol:' + nm)
            if (!d) continue
            const e = Number(d.txt.match(/\bL\d+-(\d+)/)?.[1] || d.line)
            defs.push(nm + '@' + d.line + (e > d.line ? '-' + e : ''))
            if (defs.length === 4) break
          }
          return defs.length ? 'Calls ' + defs.join(', ') : ''
        })()
      : ''
    result.state = [statePart, callerPart, calleePart].filter(Boolean).join(' · ') || undefined
  }
  return result
}
module.exports = { behavior, evidence, testing, parents, stateCompanions, testFiles, vueContract, vueSections, baseClassHelpers }
