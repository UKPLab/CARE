'use strict'
const path = require('node:path').posix
const { words } = require('./extract.cjs')
const { labelHash } = require('./indexer.cjs')

const STOP = new Set(
  (
    'the and with when not from are for how into does should after only error before than during this that bug feature use its have cannot has but one two under while can new ' +
    'describe reproducibility steps reproduce expected behavior actual screenshots yes sometimes also still even there here what where which would could will just like make makes made ' +
    'work working works issue problem fix fixed feat add update change click clicked open opened show shows shown display displayed page button view user users data item items ' +
    'please note context additional environment browser version using used instead already always never seems try tried trying reproduceable reproducibilty ' +
    'system information software relevant device branch firefox chrome edge screenshot observe notice enough'
  ).split(' '),
)

const GENERIC_LABELS = new Set(
  'all save close edit add delete remove cancel ok yes no back next done view open copy new name type status actions search filter reset clear submit create update'.split(
    ' ',
  ),
)

const UI_CONTAINER_SUFFIXES = new Set(
  'modal table step view page panel dialog list card cell bar menu wrapper container component button sidebar input field form'.split(
    ' ',
  ),
)

const VISUAL_RE =
  /\b(space|spaces|height|width|cut\s*off|cutoff|scroll\w*|overflow|color|colour|green|grey|gray|red|blue|contrast|dark\s*mode|theme|icon|funnel|menu|dropdown|layout|align\w*|overlap\w*|sticky|z-?index|compact|hide|hidden|visible|visib\w*|css|style|styling|margin|padding|sidebar|toolbar|paginator|pagination|size|resize|resizing|bar|disappear\w*|toggle)\b/i
const BACKEND_RE =
  /\b(socket|broadcast|database|sequelize|migration|column|table\s+schema|backend|server|endpoint|api|rpc|permission|right|role|consent|upload|owner|race|shutdown|reconnect|flush|header|litellm|export\w*|download\w*|yaml|skill)\b/i
const SCHEMA_RE =
  /\b(default\w*|schema|migrat\w*|column\s+type|table\s+schema|sequelize|unique\s+index|foreign\s+key|cascade|can\s+delete|cannot\s+delete|database|constraint|nullable|attribute|revision\w*|role|right|permission|seeder)\b/i
const UI_ACTION_RE =
  /\b(modal|dashboard|dialog|tab|tabs|dropdown|tooltip|toast|navbar|sidebar|toolbar|button|click|displayed|display|shown|show|hidden|hide|saved\s+template\w*|edit\s+option|download\w*|export\w*|upload\w*|pdf\s*viewer|highlight\w*|paginator|pagination|scroll\w*|cut\s*off|filter|form|input|step|wizard|list)\b/i

function stem(w) {
  w = String(w).toLowerCase()
  if (w.length < 4) return w
  if (/^paginat/.test(w)) return 'paginat'
  if (/ies$/.test(w) && w.length >= 5) return w.slice(0, -3) + 'y'
  if (/(?:ations?|ators?)$/.test(w) && w.length >= 7) return w.replace(/(?:ations?|ators?)$/, 'at')
  if (/ing$/.test(w) && w.length >= 6) return w.slice(0, -3)
  if (/ed$/.test(w) && w.length >= 5) return w.slice(0, -2)
  if (/es$/.test(w) && w.length >= 5 && !/(?:ses|xes|zes|ches|shes)$/.test(w)) return w.slice(0, -1)
  if (/s$/.test(w) && w.length >= 4 && !/ss$/.test(w)) return w.slice(0, -1)
  return w
}

function cleanBody(raw) {
  return String(raw || '')
    .replace(/<img\b[^>]*>/gi, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(
      /^#+\s*(?:system\s+information|relevant\s+information|environment)\s*:?[\s\S]*?(?=^#+\s|$(?![\r\n]))/gim,
      ' ',
    )
    .replace(
      /^#+\s*(?:describe the bug|reproducib\w*|steps to reproduce(?:\s+the behavior)?|expected behavior|actual behavior|screenshots?|additional context|bug|cause|summary|description|is your feature request related to a problem\??[^\r\n]*|describe the solution you'?d like|describe alternatives you'?ve considered)\s*:?\s*$/gim,
      ' ',
    )
    .replace(/^\s*-\s*\[[ xX]\]\s*(?:Yes|No|Sometimes)\b.*$/gim, ' ')
    .replace(/\(Describe as detailed as possible[^)]*\)/gi, ' ')
    .replace(/\(Not yet determined\.?\)/gi, ' ')
}

function rawTokens(x) {
  const base = String(x)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1)
  const out = []
  for (const w of base) {
    out.push(w)
    // Split unambiguous lowercase UI/domain prefix compounds like `pdfviewer` -> `pdf`, `viewer`
    const m = /^(pdf|nav)([a-z]{4,})$/.exec(w)
    if (m) out.push(m[1], m[2])
  }
  return out
}

function extractSignals(raw) {
  const text = String(raw || '')
    .trim()
    .slice(0, 24000)
  const nl = text.indexOf('\n')
  const titleRaw = (nl >= 0 ? text.slice(0, nl) : text).replace(/^\[[^\]]+\]\s*/, '')
  const bodyRaw = nl >= 0 ? cleanBody(text.slice(nl + 1)) : ''

  const titleWords = [...new Set(rawTokens(titleRaw))].filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w))
  // Count raw (non-deduplicated) body tokens so true repetition weights topical terms accurately.
  const bodyRawWords = rawTokens(bodyRaw).filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w))
  const bodyWords = [...new Set(bodyRawWords)]

  const titleStems = [...new Set(titleWords.map(stem))].filter((s) => s.length >= 3).slice(0, 12)
  const titleSet = new Set(titleStems)

  const bodyFreq = new Map()
  for (const w of bodyRawWords) {
    const s = stem(w)
    if (s.length < 3) continue
    bodyFreq.set(s, (bodyFreq.get(s) || 0) + 1)
  }
  const bodyStems = [...bodyFreq.entries()]
    .filter(([s]) => !titleSet.has(s))
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, 12)
    .map(([s]) => s)

  const phrases = new Map() // phrase -> inTitle
  const addPhrase = (p, inTitle) => {
    const clean = String(p || '').trim()
    if (!clean || /[\r\n]/.test(clean) || /^https?:/.test(clean)) return
    phrases.set(clean, Boolean(phrases.get(clean) || inTitle))
  }
  // Title phrases always come first so body text can never evict them from the cap.
  for (const m of titleRaw.matchAll(/(?:"([^"\r\n]{2,56})"|\*\*([^*\r\n]{2,56})\*\*|`([^`\r\n]{2,72})`)/g))
    addPhrase(m[1] || m[2] || m[3], true)
  const titleTokens = titleRaw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  for (let i = 0; i < titleTokens.length - 1; i++) {
    addPhrase(titleTokens[i] + ' ' + titleTokens[i + 1], true)
    if (i + 2 < titleTokens.length)
      addPhrase(titleTokens[i] + ' ' + titleTokens[i + 1] + ' ' + titleTokens[i + 2], true)
  }
  for (const m of bodyRaw.matchAll(/(?:"([^"\r\n]{2,56})"|\*\*([^*\r\n]{2,56})\*\*|`([^`\r\n]{2,72})`)/g))
    addPhrase(m[1] || m[2] || m[3], false)
  // Capitalized UI headings or control labels in body prose (e.g. "Active Study Sessions").
  for (const m of bodyRaw.matchAll(/\b([A-Z][a-z]+(?:[ \t]+[A-Z][a-z]+){1,3})\b/g))
    addPhrase(m[1], false)
  // Also extract lowercase 2-word UI label phrases from the first 450 chars of body prose
  // (e.g. "saved templates" -> `studies.savedTemplates`), gated tightly by unique ui_label DF in Step 3.
  const bodyLeadTokens = bodyRaw
    .slice(0, 450)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  const bodyBigrams = new Set()
  for (let i = 0; i < Math.min(bodyLeadTokens.length - 1, 70); i++) {
    const a = bodyLeadTokens[i],
      b = bodyLeadTokens[i + 1]
    if (a.length >= 3 && b.length >= 3 && !STOP.has(a) && !STOP.has(b)) {
      const bg = a + ' ' + b
      if (!phrases.has(bg)) {
        addPhrase(bg, false)
        bodyBigrams.add(bg)
      }
    }
  }

  // Extract identifiers: camelCase, snake_case, kebab-case, dotted keys, AND backticked single tokens
  const rawBackticks = [...text.matchAll(/`([a-zA-Z_$][\w$.-]{2,72})(?:\(\))?`/g)].map((m) => m[1])
  const backtickIds = []
  for (const b of rawBackticks) {
    backtickIds.push(b)
    // Also extract method/property tail from `ClassName.methodName` references.
    const dot = b.match(/^[A-Z][\w$]*\.([a-z_$][\w$]{3,60})$/)
    if (dot) backtickIds.push(dot[1])
  }
  const backtickSet = new Set(backtickIds)
  const patternIds =
    text.match(
      /\b(?:[a-zA-Z][\w]*[A-Z][a-zA-Z0-9]+|[a-z]+(?:[-_][a-z0-9]+)+|[a-z]+(?:\.[a-z0-9_]+){2,})\b/g,
    ) || []
  const ids = [...new Set([...backtickIds, ...patternIds])]
    .filter((x) => /[a-z]/.test(x) && !/^(?:e\.g|i\.e|user-attachments)$/i.test(x))
    .slice(0, 40)

  const sample = titleRaw + ' ' + bodyRaw.slice(0, 1000)
  const visual = VISUAL_RE.test(sample)
  const backend = BACKEND_RE.test(sample)
  const schemaIntent = SCHEMA_RE.test(sample)
  const uiActionIntent = UI_ACTION_RE.test(sample)
  const wantsTests =
    /\b(?:unit\s+test|jest|node\s+--test|regression\s+stor|test\s+suite|spec\s+file)\b/i.test(sample)
  const wantsMigrations =
    /\b(?:migrat\w*|seeder|seed\s+data|schema\s+change|column\s+type|unique\s+index)\b/i.test(sample)
  const wantsI18n = /\b(?:translat\w*|locale|i18n|language|french|german|english\s+string)\b/i.test(sample)
  const wantsDocs = /\b(?:documentation|sphinx|readme|\.rst)\b/i.test(sample)

  return {
    text,
    titleRaw,
    bodyRaw,
    titleWords,
    bodyWords,
    titleStems,
    bodyStems,
    phrases: [...phrases.keys()].slice(0, 80),
    titlePhrases: new Set([...phrases.entries()].filter(([, t]) => t).map(([p]) => p)),
    bodyBigrams,
    ids,
    backtickSet,
    visual,
    backend,
    schemaIntent,
    uiActionIntent,
    wantsTests,
    wantsMigrations,
    wantsI18n,
    wantsDocs,
  }
}

function filePenalty(file, sig) {
  if (!sig.wantsTests && /(?:^|\/)(?:tests?|__tests__)(?:\/|$)|\.(?:test|spec)\.[cm]?js$/.test(file))
    return 0.08
  if (!sig.wantsMigrations && /\/migrations\//.test(file)) return 0.1
  if (!sig.wantsI18n && /^utils\/modules\/i18n\//.test(file)) return 0.05
  if (!sig.wantsDocs && (/^docs\/|^patterns\//.test(file) || file.endsWith('.rst'))) return 0.14
  if (/^backend\/tests\/regression_stories\//.test(file)) return 0.04
  if (sig.visual && !sig.backend && file.startsWith('backend/db/models/')) return 0.55
  if (sig.uiActionIntent && !sig.schemaIntent && file.startsWith('backend/db/models/')) return 0.65
  return 1.0
}

function hasTable(db, name) {
  return !!db.prepare("select 1 from sqlite_master where type='table' and name=?").get(name)
}

function resolveImportPath(fromFile, spec) {
  if (!spec) return null
  if (spec.startsWith('@/')) return path.join('frontend/src', spec.slice(2))
  if (spec.startsWith('.')) return path.join(path.dirname(fromFile), spec)
  return null
}

function rankFiles(db, rawInput, { limit = 520 } = {}) {
  const sig = extractSignals(rawInput)
  const { text, titleWords, bodyWords, titleStems, bodyStems, phrases, ids, visual } = sig

  const totalFiles = Math.max(10, db.prepare('select count(*) n from files').get().n)
  // Compute structural import in-degree for frontend components to detect high-fan-in generic primitives.
  const inDegree = new Map()
  for (const row of db
    .prepare(
      "select e.ref, count(distinct f.file) as n from edge e join fact f on f.id=e.id where e.ref like 'file:frontend/src/%' and f.ref like 'import:%' group by e.ref",
    )
    .all()) {
    inDegree.set(row.ref.slice(5), row.n)
  }
  const isBasicHub = (f) => f.startsWith('frontend/src/basic/') && (inDegree.get(f) || 0) >= 6
  const isFrameworkHub = (f) => f === 'backend/webserver/Server.js' || f === 'backend/webserver/Socket.js'
  const isGenericHub = (f) => isBasicHub(f) || isFrameworkHub(f)

  const suffixStmt = db.prepare(
    "select file from files where file=? or substr(file,-length(?)-1)='/'||? order by file limit 8",
  )
  const warningStmt = db.prepare(
    "select file,line,ref,txt from fact where file=? and ref in ('warning:yaml','warning:parse') order by line limit 1",
  )
  const exactStmt = db.prepare(
    "select file,line,ref,txt from fact where ref=? order by case when txt like '%createSocket %' or txt like '%Vue component%' then 0 when file like '%/tests/%' then 2 else 1 end,file,line limit 40",
  )

  const fileMap = new Map()
  const explicit = new Set()
  const exactAnchors = new Set()

  function getEntry(file) {
    let e = fileMap.get(file)
    if (!e) {
      e = {
        file,
        score: 0,
        ftsRaw: 0,
        matchedTitle: new Set(),
        matchedBody: new Set(),
        bestAnchor: null,
        bestAnchorScore: -1,
        anchorLocked: false,
        reasons: new Set(),
      }
      fileMap.set(file, e)
    }
    return e
  }

  function boost(file, pts, reason, anchor = null, anchorScore = 0, lock = false) {
    if (!file || /[\r\n]/.test(file)) return
    const e = getEntry(file)
    e.score += pts
    if (reason) e.reasons.add(reason)
    if (
      anchor &&
      ((!e.anchorLocked && (lock || anchorScore > e.bestAnchorScore)) ||
        (lock && anchorScore > e.bestAnchorScore))
    ) {
      e.bestAnchor = anchor
      e.bestAnchorScore = anchorScore
      if (lock) e.anchorLocked = true
    }
  }

  // 1. Explicit file paths and optional :line hints (always dominant tier, deduplicated per file!)
  const titleLower = sig.titleRaw.toLowerCase()
  const explicitBest = new Map() // file -> { pts, anchor, anchorScore, lock, diag }
  for (const [, p, n] of [
    ...text
      .replaceAll('\\', '/')
      .matchAll(/\b((?:[\w.@-]+\/)*[\w.-]+\.(?:vue|[cm]?js|ts|css|py|ya?ml|rst|json))\b(?::(\d+))?/gi),
  ].slice(0, 16)) {
    for (const { file } of suffixStmt.all(p, p, p)) {
      explicit.add(file)
      exactAnchors.add(file)
      const diag = warningStmt.get(file)
      const maxLine = Number(
        db
          .prepare("select txt from fact where file=? and ref like 'file:%'")
          .get(file)
          ?.txt.match(/(\d+) lines$/)?.[1] || 0,
      )
      const valid = n && Number(n) > 0 && Number(n) <= maxLine
      const stemName = path.basename(file, path.extname(file)).toLowerCase()
      const baseFileName = path.basename(file).toLowerCase()
      const inTitle =
        (stemName.length >= 4 && titleLower.includes(stemName)) || titleLower.includes(baseFileName)
      const isConfigFile = /\.(?:ya?ml|json)$/.test(file)
      const pts = 1800 + (valid ? 250 : 0) + (inTitle ? 750 : 0) + (inTitle && isConfigFile ? 600 : 0)
      const prev = explicitBest.get(file)
      if (!prev || pts > prev.pts || (valid && !prev.lock)) {
        explicitBest.set(file, {
          pts: Math.max(pts, prev?.pts || 0),
          anchor: valid ? { file, line: +n, ref: 'location' } : prev?.anchor || { file, line: 1, ref: 'file' },
          anchorScore: valid ? 2400 : prev?.anchorScore || 10,
          lock: Boolean(valid || prev?.lock),
          diag: diag || prev?.diag || null,
        })
      }
    }
  }
  for (const [file, info] of explicitBest.entries()) {
    if (info.diag) boost(file, 3000, 'diagnostic', { file, line: info.diag.line, ref: info.diag.ref }, 3000, true)
    boost(file, info.pts, 'path', info.anchor, info.anchorScore, info.lock)
  }

  // 2. Exact identifiers (symbols, events, components, models, imports, calls, literals, settings, access, styles, UI)
  const idKinds = 'symbol event component model rpc literal callback skill setting access route store props state style ui'.split(' ')
  const importMatchedFiles = new Set()
  const callMatchedFiles = new Set()
  for (const id of ids) {
    const hits = []
    for (const k of idKinds) {
      for (const r of exactStmt.all(k + ':' + id)) hits.push(r)
    }
    const backticked = sig.backtickSet.has(id)
    const inTitle = sig.titleRaw.includes(id)
    // Match exact package/module imports mentioned in issue (e.g., `pdfjs-dist`, `js-yaml`)
    if (id.includes('-') || backticked || inTitle) {
      const impHits = exactStmt.all('import:' + id)
      const impFiles = new Set(impHits.map((r) => r.file).filter((f) => filePenalty(f, sig) >= 0.5))
      if (impFiles.size >= 1 && impFiles.size <= 10) {
        for (const r of impHits) {
          hits.push(r)
          importMatchedFiles.add(r.file)
        }
      }
    }
    // Also match rare imported/library function calls (e.g., `getDocument`, `arrayBuffer`)!
    if ((backticked || /[a-z][A-Z]|_/.test(id)) && !GENERIC_LABELS.has(id.toLowerCase())) {
      const callHits = exactStmt.all('call:' + id)
      const callFiles = new Set(callHits.map((r) => r.file).filter((f) => filePenalty(f, sig) >= 0.5))
      if (callFiles.size >= 1 && callFiles.size <= 10) {
        const symFiles = new Set(hits.filter((r) => r.ref === 'symbol:' + id).map((r) => r.file))
        for (const r of callHits) {
          hits.push(r)
          if (!symFiles.has(r.file)) callMatchedFiles.add(r.file)
        }
      }
    }
    if (!hits.length) continue
    const isCodeDef = (r) =>
      /^(?:symbol|skill|model|component|access|setting|rpc):/.test(r.ref) ||
      /createSocket |Vue component/.test(r.txt)
    const uniqFiles = new Set(hits.map((r) => r.file).filter((f) => filePenalty(f, sig) >= 0.5))
    if (uniqFiles.size > 16) continue
    const defFiles = new Set(hits.filter(isCodeDef).map((r) => r.file).filter((f) => filePenalty(f, sig) >= 0.5))
    const df = Math.max(1, uniqFiles.size)
    const defDf = Math.max(1, defFiles.size)
    const titleMult = inTitle ? 1.55 : 1.0
    const perFile = new Map()
    for (const r of hits) {
      const pen = filePenalty(r.file, sig)
      if (pen < 0.5 && !explicit.has(r.file)) continue
      const isDef = isCodeDef(r)
      const isCall = r.ref.startsWith('call:')
      const isImp = r.ref.startsWith('import:')
      const base = isDef
        ? backticked
          ? 700
          : 360
        : isImp
          ? backticked || inTitle
            ? 340
            : 220
          : isCall
            ? backticked || inTitle
              ? 420
              : 220
            : backticked
              ? 150
              : 120
      const denom = Math.sqrt(isDef && backticked ? defDf : df)
      const sideBoost =
        sig.backend && !sig.visual && !sig.uiActionIntent
          ? r.file.startsWith('backend/')
            ? 1.15
            : r.file.startsWith('frontend/src/plugins/')
              ? 0.78
              : 1.0
          : 1.0
      const hubDamp = isFrameworkHub(r.file) && !inTitle ? 0.62 : 1.0
      const w = (((base + (explicit.has(r.file) ? 450 : 0)) / denom) * pen * sideBoost * titleMult * hubDamp)
      if ((perFile.get(r.file)?.w || 0) < w) perFile.set(r.file, { w, r, isDef })
    }
    for (const { w, r, isDef } of perFile.values()) {
      if (isDef || backticked || inTitle) exactAnchors.add(r.file)
      boost(
        r.file,
        w,
        explicit.has(r.file) ? 'identifier' : 'key',
        { file: r.file, line: r.line, ref: r.ref },
        w + 500,
        true,
      )
    }
  }
  // Synergy: if an issue names BOTH a library/package import and an external function call, files that BOTH
  // import that package and invoke that call are strong true call sites over unrelated namesake methods.
  for (const file of importMatchedFiles) {
    if (callMatchedFiles.has(file) && filePenalty(file, sig) >= 0.5) {
      boost(file, 560, 'key')
    }
  }

  // 2B. Exact rare visual icon/style anchors from title/body words (e.g. "funnel" -> ui:icon:funnel)
  // Skip generic action labels like "search", "edit", "close" that appear in ordinary prose!
  if (visual) {
    const uiWords = [...new Set([...titleWords, ...bodyWords])]
      .filter((w) => w.length >= 4 && w.length <= 24 && !GENERIC_LABELS.has(w))
      .slice(0, 20)
    for (const w of uiWords) {
      const iconHits = exactStmt.all('ui:icon:' + w)
      if (iconHits.length && iconHits.length <= 5) {
        const df = new Set(iconHits.map((r) => r.file)).size
        if (df <= 4) {
          const pts = 240 / Math.sqrt(df)
          for (const r of iconHits) {
            boost(r.file, pts, 'ui-icon', { file: r.file, line: r.line, ref: r.ref }, pts + 400, true)
          }
        }
      }
    }
  }

  // 3. English UI-Label bridge (hashed normalized English label -> i18n:<key> or literal:<key> -> code)
  if (hasTable(db, 'ui_label')) {
    const labelStmt = db.prepare('select key from ui_label where norm_hash = ? limit 10')
    const i18nUseStmt = db.prepare(
      "select file, line, ref, txt from fact where ref in (?,?) and file not like 'utils/modules/i18n/%' limit 30",
    )
    const seenKeys = new Map() // key -> inTitle
    const bodyLabelCap = new Map()
    for (const rawPhrase of phrases) {
      const norm = rawPhrase
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
      if (norm.length < 3 || GENERIC_LABELS.has(norm)) continue
      const multiWord = norm.includes(' ')
      if (!multiWord && norm.length < 5) continue
      const labels = labelStmt.all(labelHash(norm))
      const isLooseBigram = sig.bodyBigrams?.has(rawPhrase)
      if (!labels.length || labels.length > (isLooseBigram ? 2 : 6)) continue
      const inTitle = sig.titlePhrases.has(rawPhrase)
      for (const { key } of labels) {
        if (seenKeys.has(key) && (!inTitle || seenKeys.get(key))) continue
        seenKeys.set(key, inTitle)
        const uses = i18nUseStmt.all('i18n:' + key, 'literal:' + key)
        const leaf = key.split('.').pop()
        const leafUses =
          leaf && leaf.length >= 6 && !uses.length
            ? exactStmt.all('literal:' + leaf).filter((r) => !r.file.startsWith('utils/modules/i18n/'))
            : []
        const allUses = uses.length ? uses : leafUses
        const activeFiles = new Set(allUses.map((r) => r.file).filter((f) => filePenalty(f, sig) >= 0.5))
        if (!activeFiles.size || activeFiles.size > (isLooseBigram ? 4 : 10)) continue
        const baseW = inTitle
          ? multiWord
            ? 300
            : 120
          : isLooseBigram
            ? activeFiles.size <= 3
              ? 280
              : 190
            : multiWord
              ? 175
              : 80
        const w = baseW / Math.sqrt(activeFiles.size)
        const dedupFile = new Map()
        for (const r of allUses) {
          if (!dedupFile.has(r.file) || r.ref.startsWith('i18n:')) dedupFile.set(r.file, r)
        }
        for (const r of dedupFile.values()) {
          const pen = filePenalty(r.file, sig)
          if (pen < 0.5) continue
          let addPts = w * pen
          if (!inTitle) {
            const used = bodyLabelCap.get(r.file) || 0
            addPts = Math.max(0, Math.min(addPts, 480 - used))
            bodyLabelCap.set(r.file, used + addPts)
          } else if (multiWord && activeFiles.size === 1) {
            exactAnchors.add(r.file)
          }
          if (addPts > 0)
            boost(r.file, addPts, 'ui-label', { file: r.file, line: r.line, ref: r.ref }, addPts + 300, multiWord && inTitle)
        }
      }
    }
  }

  // 4. Disciplined IDF-weighted FTS5 retrieval (active-source DF, fast ~65ms)
  // Resolve ties before LIMIT so incremental inserts cannot change the shortlist.
  const ftsStmt = db.prepare(`
    SELECT f.file, f.line, f.ref, f.txt, bm25(terms,9,2,1) AS score
    FROM terms JOIN fact f ON f.id=terms.rowid WHERE terms MATCH ?
    ORDER BY score, f.file, f.line, f.ref LIMIT 200`)
  const allQueryStems = [
    ...titleStems.slice(0, 8).map((s) => ({ s, weight: 2.5, isTitle: true })),
    ...bodyStems.slice(0, 8).map((s) => ({ s, weight: 1.0, isTitle: false })),
  ]

  const stemIdf = new Map()
  const factWeight = (ref) => {
    const kind = ref.slice(0, ref.indexOf(':'))
    if (visual && /^(style|ui|css)$/.test(kind)) return 1.85
    if (/^(component|symbol|event|model|field|column|route|store|skill|access|setting)$/.test(kind)) return 1.35
    if (/^(style|ui|css|props|emits|state|watch|handler)$/.test(kind)) return 1.25
    if (/^(literal|file|area)$/.test(kind)) return 0.95
    if (kind === 'call') return 0.55
    return 0.35
  }

  for (const { s, weight, isTitle } of allQueryStems) {
    let hits
    try {
      hits = ftsStmt.all('"' + s.replace(/"/g, '') + '"*')
    } catch {
      continue
    }
    if (!hits.length) continue
    const perFile = new Map()
    for (const r of hits) {
      const pen = filePenalty(r.file, sig)
      const prev = perFile.get(r.file)
      const w = factWeight(r.ref)
      // Saturate raw BM25 to [1..10] so one noisy file cannot blow up the scale
      const bm = Math.min(10, Math.max(1, -r.score))
      const pts = bm * w
      if (!prev) perFile.set(r.file, { count: 1, pts, best: r, bestPts: pts, pen })
      else {
        prev.count++
        if (prev.count <= 2) prev.pts += pts * 0.25
        if (pts > prev.bestPts) {
          prev.best = r
          prev.bestPts = pts
        }
      }
    }
    // Count active (non-test/migration/i18n) distinct files matched so migrations/i18n never distort IDF
    let df = 0
    for (const v of perFile.values()) if (v.pen >= 0.5) df++
    const idf = Math.log(1 + totalFiles / (2 + df))
    stemIdf.set(s, idf)

    for (const [file, info] of perFile.entries()) {
      const e = getEntry(file)
      if (isTitle) e.matchedTitle.add(s)
      else e.matchedBody.add(s)

      const baseName = path.basename(file, path.extname(file))
      const baseStems = words(baseName).map(stem)
      const dirRaw = path.dirname(file).toLowerCase()
      const dirStems = [...new Set([...words(dirRaw).map(stem), ...dirRaw.split('/').map(stem)])]
      const baseExact = baseStems.includes(s)
      const dirHit = dirStems.includes(s)

      let pts = info.pts * idf * weight * info.pen
      if (baseExact) {
        const baseRatio = 1 / Math.max(1, baseStems.length)
        pts += (isTitle ? 28 : 12) * idf * (0.6 + 0.8 * baseRatio) * info.pen
      } else if (dirHit) {
        // Stronger subsystem directory scoping when a high-IDF title qualifier matches a subsystem folder
        const dirMult = isTitle && idf >= 2.0 ? 16 : isTitle ? 7 : 3
        pts += dirMult * idf * info.pen
      }
      e.ftsRaw += pts
      if (!e.anchorLocked && info.bestPts * idf * weight > e.bestAnchorScore) {
        e.bestAnchor = { file, line: info.best.line, ref: info.best.ref }
        e.bestAnchorScore = info.bestPts * idf * weight
      }
      e.reasons.add('rank')
    }
  }

  // Find the highest-IDF title stems (domain qualifiers) to detect when generic `basic/` hubs miss the domain.
  const rankedTitleStems = [...titleStems]
    .filter((s) => (stemIdf.get(s) || 0) >= 1.6)
    .sort((a, b) => (stemIdf.get(b) || 0) - (stemIdf.get(a) || 0))
  const topQualifier = rankedTitleStems[0] || null
  const nonBasicMatchesTopQualifier =
    topQualifier &&
    [...fileMap.values()].some(
      (e) =>
        !e.file.startsWith('frontend/src/basic/') &&
        filePenalty(e.file, sig) >= 0.5 &&
        e.matchedTitle.has(topQualifier),
    )

  const queryTitleSet = new Set(titleStems)
  const queryBodySet = new Set(bodyStems)

  // Guarantee files whose own filename+directory strongly match query stems are never starved out by FTS5 LIMIT 200.
  const allIndexedFiles = db.prepare('select file from files').all()
  for (const { file } of allIndexedFiles) {
    const pen = filePenalty(file, sig)
    if (pen < 0.5) continue
    const baseStems = words(path.basename(file, path.extname(file)))
      .map(stem)
      .filter((w) => w.length >= 3 && !UI_CONTAINER_SUFFIXES.has(w))
    if (baseStems.length < 2 || baseStems.length > 3) continue
    const allInQuery = baseStems.every((bs) => queryTitleSet.has(bs) || queryBodySet.has(bs))
    const anyInTitle = baseStems.some((bs) => queryTitleSet.has(bs))
    if (!allInQuery || !anyInTitle) continue
    const e = getEntry(file)
    for (const bs of baseStems) {
      if (queryTitleSet.has(bs)) e.matchedTitle.add(bs)
      else if (queryBodySet.has(bs)) e.matchedBody.add(bs)
    }
    const dirStems = words(path.dirname(file)).map(stem)
    const dirTitleHit = dirStems.some((ds) => queryTitleSet.has(ds))
    if (e.ftsRaw < 180) {
      const avgIdf = baseStems.reduce((sum, bs) => sum + (stemIdf.get(bs) || 1.8), 0) / baseStems.length
      e.ftsRaw = Math.max(e.ftsRaw, (120 + (dirTitleHit ? 75 : 0)) * avgIdf * 0.6 * pen)
      e.reasons.add('rank')
    }
  }

  // Keep the basename signal outside saturation. A caller can mention the
  // component dozens of times without being the owner of the component.
  for (const e of fileMap.values()) {
    const hasUiLabel = e.reasons.has('ui-label')
    if (e.ftsRaw > 0 || hasUiLabel) {
      const tCount = e.matchedTitle.size
      const bCount = e.matchedBody.size
      const mult = 1 + 0.22 * Math.min(tCount, 4) + 0.08 * Math.min(bCount, 4)
      let ftsScore = e.ftsRaw * mult
      const baseStems = words(path.basename(e.file, path.extname(e.file)))
        .map(stem)
        .filter((w) => w.length >= 3)
      // Strip generic UI container suffixes ONLY when >= 2 domain stems remain (e.g. `SavedTemplatesModal`
      // -> `['sav','template']`, `AssignmentSelectionStep` -> `['assignment','select']`), never turning
      // 1-stem modals (`ConsentModal`, `FinishModal`, `TemplateModal`) into 1-word wildcards!
      const coreStems = baseStems.filter((bs) => !UI_CONTAINER_SUFFIXES.has(bs))
      const checkStems = coreStems.length >= 2 ? coreStems : baseStems
      const basicHub = isBasicHub(e.file)
      const pen = filePenalty(e.file, sig)
      if (checkStems.length >= 1 && checkStems.length <= 3 && pen >= 0.5) {
        // Check title stems against matched FTS stems (preventing artificial split compounds from inflating);
        // allow body/ui-label stems in multi-stem component names to match query stems directly so FTS LIMIT 200
        // on common stems (e.g. "sav", "select", "template") cannot drop a true filename match!
        const allMatched = checkStems.every(
          (bs) =>
            e.matchedTitle.has(bs) ||
            e.matchedBody.has(bs) ||
            (checkStems.length >= 2 && (queryBodySet.has(bs) || (hasUiLabel && queryTitleSet.has(bs)))),
        )
        const anyTitle = checkStems.some(
          (bs) => e.matchedTitle.has(bs) || (hasUiLabel && checkStems.length >= 2 && queryTitleSet.has(bs)),
        )
        // For generic `basic/` hubs whose entire name is a container word (Table, Button, Modal, Sidebar),
        // require the stem itself to appear in titleStems and damp slightly when domain files own the topic.
        const allowed = !basicHub || coreStems.length > 0 || checkStems.every((bs) => e.matchedTitle.has(bs))
        if (allMatched && anyTitle && allowed) {
          const avgIdf =
            checkStems.reduce((sum, bs) => sum + (stemIdf.get(bs) || 1.5), 0) / checkStems.length
          const isModelOnUi =
            e.file.startsWith('backend/db/models/') && sig.uiActionIntent && !sig.schemaIntent
          const capPts =
            checkStems.length === 1 && e.ftsRaw < 65
              ? 30
              : isModelOnUi
                ? 55
                : basicHub && coreStems.length === 0
                  ? 75
                  : 145
          const bonusScale = coreStems.length >= 2 ? 34 : 30
          e.score += Math.min(capPts, bonusScale * avgIdf) * pen
        }
      }
      // Gentle in-degree hub damping for generic `basic/` primitives when domain files own the rarest title qualifier.
      if (
        basicHub &&
        !explicit.has(e.file) &&
        nonBasicMatchesTopQualifier &&
        !e.matchedTitle.has(topQualifier)
      ) {
        const deg = inDegree.get(e.file) || 6
        ftsScore *= 1 / (1 + 0.14 * Math.log2(deg))
      }
      // Also damp framework hub (`Server.js` / `Socket.js`) when it doesn't match the title's primary domain stem.
      if (isFrameworkHub(e.file) && !explicit.has(e.file) && topQualifier && !e.matchedTitle.has(topQualifier)) {
        ftsScore *= 0.7
      }
      // Smooth saturation curve: keeps strong ordering while capping raw FTS at ~600
      if (ftsScore > 0) e.score += 600 * (ftsScore / (ftsScore + 260))
    }
  }

  // A phrase like "profile update" can name both sides of a socket even
  // when the action word was too common for standalone text scoring.
  if (sig.backend && !explicit.size) {
    const phrases = new Set(sig.phrases)
    const registrations = db.prepare("SELECT DISTINCT ref FROM fact WHERE ref LIKE 'registration:%'").all()
    const promoted = new Set()
    for (const { ref } of registrations) {
      const event = ref.slice('registration:'.length)
      const parts = words(event)
      if (
        !parts.some(
          (w, i) =>
            i > 0 &&
            phrases.has(parts[i - 1] + ' ' + w) &&
            (titleStems.includes(stem(w)) || titleStems.includes(stem(parts[i - 1]))),
        )
      )
        continue
      const hits = exactStmt.all('event:' + event)
      const server = hits.find(
        (r) => r.file.startsWith('backend/webserver/sockets/') && r.txt.includes('createSocket'),
      )
      const client = hits.find((r) => r.file.startsWith('frontend/src/'))
      if (!server || !client) continue
      const serverPts = sig.backend && !sig.visual && !sig.uiActionIntent ? 220 : 160
      for (const row of [server, client]) {
        if (promoted.has(row.file)) continue
        promoted.add(row.file)
        const { file, line, ref } = row
        boost(file, row === server ? serverPts : 115, 'socket-pair', { file, line, ref }, 210, true)
      }
    }
  }

  // 6. Bidirectional Architecture Graph Propagation (alias-aware via `edge`!)
  const seeds = [...fileMap.values()]
    .filter((e) => filePenalty(e.file, sig) >= 0.5)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)

  const incomingFileStmt = db.prepare(
    "select distinct f.file, f.line, f.ref, f.txt from edge e join fact f on f.id = e.id where e.ref = ? and f.ref like 'import:%' and f.file <> ? limit 30",
  )
  const childrenStmt = db.prepare(
    "select file, line, ref, txt from fact where file = ? and ref like 'component:%' and txt like '% renders %' limit 30",
  )
  const outgoingModelsStmt = db.prepare(
    "select distinct ref from fact where file = ? and ref like 'model:%' limit 15",
  )
  const modelDefStmt = db.prepare(
    "select file, line, ref from fact where ref = ? and file like 'backend/db/models/%' and txt like '%.init tableName=%' limit 1",
  )
  const fileHasVisualStmt = db.prepare(
    "select line, ref, txt from fact where file = ? and (ref like 'style:%' or ref like 'ui:%' or ref like 'css:%') limit 40",
  )
  const injectKeysStmt = db.prepare("select distinct ref from fact where file = ? and ref like 'inject:%' limit 10")
  const providerStmt = db.prepare("select file, line, ref from fact where ref = ? and file <> ? limit 5")

  const queryTermSet = new Set([...titleStems, ...bodyStems])
  const propByFile = new Map() // targetFile -> [{ pts, reason, anchor, anchorScore }]
  function related(anchor, pts, reason, factor = 1) {
    if (!anchor?.file || pts <= 0) return
    if (!propByFile.has(anchor.file)) propByFile.set(anchor.file, [])
    propByFile.get(anchor.file).push({ pts, reason, anchor, anchorScore: pts * factor })
  }
  const sameFeatureSubtree = (parentFile, childFile) => {
    const pDir = path.dirname(parentFile)
    const cDir = path.dirname(childFile)
    return cDir === pDir || cDir.startsWith(pDir + '/')
  }

  const uiPropScale = sig.backend && !sig.visual ? 0.45 : 1.0
  for (const [rankIdx, seed] of seeds.entries()) {
    const decay = 1 / (1 + rankIdx * 0.35)
    const propBase = Math.min(seed.score, 450) // cap propagation base so explicit 1400+ doesn't over-boost neighbors

    // 6A. Child Vue Component -> Importing Parent Vue Components (handles aliased imports like TablePagination -> Pagination.vue!)
    if (seed.file.endsWith('.vue')) {
      const importers = incomingFileStmt
        .all('file:' + seed.file, seed.file)
        .filter((u) => u.file.endsWith('.vue') && filePenalty(u.file, sig) >= 0.5)
      if (importers.length && importers.length <= 12) {
        for (const u of importers) {
          const existing = fileMap.get(u.file)
          const overlap = existing ? existing.matchedTitle.size + existing.matchedBody.size : 0
          let factor = overlap >= 1 ? 0.44 : 0.24
          // Prevent a generic `basic/` wrapper (e.g. Table.vue) from leapfrogging its own more-specific child
          // (e.g. Pagination.vue) when the parent doesn't match more title stems than the child!
          if (
            isBasicHub(u.file) &&
            (!existing || existing.matchedTitle.size <= seed.matchedTitle.size) &&
            !explicit.has(u.file)
          ) {
            factor *= 0.28
          }
          const pts = ((propBase * factor * decay) / Math.sqrt(importers.length)) * uiPropScale
          related(u, pts, 'parent', 0.6)
          // 2-hop upward domain composition (e.g. AssessmentCriteria -> AssessmentRubric -> AssessmentRubricList -> Assessment)
          if (!isBasicHub(u.file) && sameFeatureSubtree(u.file, seed.file)) {
            const grandParents = incomingFileStmt
              .all('file:' + u.file, u.file)
              .filter(
                (g) =>
                  g.file.endsWith('.vue') &&
                  g.file !== seed.file &&
                  !isBasicHub(g.file) &&
                  filePenalty(g.file, sig) >= 0.5,
              )
            if (grandParents.length && grandParents.length <= 4) {
              for (const gp of grandParents) {
                const gpEntry = fileMap.get(gp.file)
                const gpOverlap = gpEntry ? gpEntry.matchedTitle.size + gpEntry.matchedBody.size : 0
                if (gpOverlap >= 1) {
                  related(gp, ((propBase * 0.32 * decay) / Math.sqrt(grandParents.length)) * uiPropScale, 'parent', 0.55)
                }
              }
            }
          }
        }
      }

      // 6E. Vue inject -> provide controller link (e.g. PageNavigation -> BackendTable)
      for (const { ref } of injectKeysStmt.all(seed.file)) {
        const keyName = ref.slice(7)
        if (keyName.length < 6) continue
        const providers = providerStmt.all('provide:' + keyName, seed.file)
        if (providers.length >= 1 && providers.length <= 3) {
          for (const pr of providers) {
            if (filePenalty(pr.file, sig) >= 0.5) {
              const pts = (propBase * 0.34 * decay) / Math.sqrt(providers.length)
              related(pr, pts, 'parent', 0.6)
            }
          }
        }
      }

      // 6B. Parent Vue Component -> Rendered Child Components (stepper/wizard & domain subcomponent aware!)
      const kids = childrenStmt.all(seed.file)
      const seenKids = new Set()
      const stepCandidates = []
      let isStepperHost = false
      for (const k of kids) {
        const m = k.txt.match(/^\S+ renders \S+ (@\/\S+|\.\.?\/\S+)/)
        if (!m) continue
        const target = resolveImportPath(seed.file, m[1])
        if (!target || target === seed.file || seenKids.has(target)) continue
        seenKids.add(target)
        if (/StepperModal\.vue$/i.test(target)) isStepperHost = true
        const childEntry = fileMap.get(target)
        let childEvidence = childEntry ? childEntry.matchedTitle.size * 2 + childEntry.matchedBody.size : 0
        // Also inspect immediate domain grandchildren (e.g. AssignmentModal -> AssignmentSelectionStep -> SubmissionSelectionTable)
        const isDomainChild = sameFeatureSubtree(seed.file, target) && !isBasicHub(target)
        if (isDomainChild) {
          for (const gk of childrenStmt.all(target)) {
            const gm = gk.txt.match(/^\S+ renders \S+ (@\/\S+|\.\.?\/\S+)/)
            if (!gm) continue
            const gTarget = resolveImportPath(target, gm[1])
            if (!gTarget || isBasicHub(gTarget)) continue
            const gEntry = fileMap.get(gTarget)
            if (gEntry) childEvidence += gEntry.matchedTitle.size + Math.min(2, gEntry.matchedBody.size)
          }
        }
        let bestVisualAnchor = null
        if (visual) {
          for (const vf of fileHasVisualStmt.all(target)) {
            const vWords = words(vf.ref + ' ' + vf.txt).map(stem)
            const vHit = vWords.filter((w) => queryTermSet.has(w)).length
            if (vHit > 0) {
              childEvidence += vHit * 2
              if (!bestVisualAnchor) bestVisualAnchor = { file: target, line: vf.line, ref: vf.ref }
            }
          }
        }
        const isStepChild = isDomainChild && /Step\.vue$/i.test(target)
        if (isStepChild) {
          const stepBase = words(path.basename(target, '.vue')).map(stem)
          const baseHit = stepBase.filter((w) => w !== 'step' && queryTermSet.has(w)).length
          const stepScore = childEvidence + baseHit * 3
          if (stepScore > 0) {
            stepCandidates.push({
              target,
              childEntry,
              childEvidence: stepScore,
              bestVisualAnchor,
            })
          }
        }
        if (childEvidence > 0) {
          // Heavily damp propagation into generic `basic/` hubs (Button, Table, StepperModal, Sidebar);
          // also damp child boost when child has fewer matched title stems than parent (prevents child leapfrogging parent).
          let scale = isBasicHub(target) ? 0.14 : isDomainChild ? 0.92 : 0.65
          if (!isBasicHub(target) && !isDomainChild && (inDegree.get(target) || 0) >= 3) scale *= 0.45
          if (
            !bestVisualAnchor &&
            (!childEntry || childEntry.matchedTitle.size < seed.matchedTitle.size) &&
            !isStepChild
          ) {
            scale *= 0.45
          }
          const pts = propBase * (0.18 + 0.04 * Math.min(childEvidence, 4)) * decay * scale * uiPropScale
          related(bestVisualAnchor || childEntry?.bestAnchor || { file: target, line: 1, ref: 'file' }, pts, 'child')
        }
      }
      // Stepper/wizard host -> boost the single best-matching child *Step.vue when it clearly owns the sub-task!
      if ((isStepperHost || stepCandidates.length >= 2) && stepCandidates.length) {
        stepCandidates.sort((a, b) => b.childEvidence - a.childEvidence)
        const topStep = stepCandidates[0]
        const secondStep = stepCandidates[1]
        if (topStep.childEvidence >= 4 && (!secondStep || topStep.childEvidence >= secondStep.childEvidence + 2)) {
          const stepPts = Math.min(370, propBase * 0.82 * decay)
          related(
            topStep.bestVisualAnchor || topStep.childEntry?.bestAnchor || { file: topStep.target, line: 1, ref: 'file' },
            stepPts,
            'stepper-step',
          )
        }
      }
    }

    // 6C. CSS file -> importing Vue component
    if (seed.file.endsWith('.css')) {
      for (const imp of incomingFileStmt.all('file:' + seed.file, seed.file)) {
        if (filePenalty(imp.file, sig) >= 0.5) {
          const pts = propBase * 0.5 * decay
          related(imp, pts, 'style-owner', 0.7)
        }
      }
    }

    // 6D. Socket handler -> directly used Models whose name overlaps query terms
    if (seed.file.startsWith('backend/webserver/sockets/') && (!sig.uiActionIntent || sig.schemaIntent)) {
      for (const { ref } of outgoingModelsStmt.all(seed.file)) {
        const def = modelDefStmt.get(ref)
        if (!def) continue
        const mStems = words(ref.slice(6)).map(stem)
        if (mStems.some((ms) => queryTermSet.has(ms))) {
          const pts = propBase * 0.3 * decay
          related(def, pts, 'model-link', 0.7)
        }
      }
    }
  }

  // Deduplicate & cap propagation per target file so shared children never accumulate unbounded boosts!
  for (const [file, adds] of propByFile.entries()) {
    adds.sort((a, b) => b.pts - a.pts)
    const best = adds[0]
    const extra = adds.slice(1).reduce((sum, a) => sum + a.pts * 0.15, 0)
    const cap = best.reason === 'stepper-step' ? 370 : 220
    const totalPts = Math.min(cap, best.pts + extra)
    const reason = best.reason === 'stepper-step' ? 'child' : best.reason
    boost(file, totalPts, reason, best.anchor, best.anchorScore)
  }

  // 7. Sort candidates and select best anchor line within each top file
  const ordered = [...fileMap.values()]
    .filter((e) => e.score > 0)
    .sort((a, b) => b.score - a.score || a.file.localeCompare(b.file))

  const fileFactsStmt = db.prepare(
    "select line, ref, txt from fact where file = ? and ref not like 'file:%' and ref not like 'area:%' and ref not like 'import:%' order by line",
  )

  function pickBestLine(entry) {
    // Preserve exact locked anchors (diagnostic, :line, exact identifier, ui-icon, multi-word ui-label)
    if (entry.anchorLocked && entry.bestAnchor) return entry.bestAnchor
    // Also preserve a solid symbol/event/literal/style/ui anchor unless it is generic file/import/component header
    const cur = entry.bestAnchor
    const curGeneric =
      !cur ||
      cur.ref === 'file' ||
      cur.ref.startsWith('import:') ||
      cur.ref.startsWith('area:') ||
      cur.ref.startsWith('component:')
    const facts = fileFactsStmt.all(entry.file)
    if (!facts.length) return cur || { file: entry.file, line: 1, ref: 'file' }
    let best = cur || { file: entry.file, line: facts[0].line, ref: facts[0].ref }
    let bestScore = curGeneric ? -1 : 12
    for (const f of facts) {
      const kind = f.ref.slice(0, f.ref.indexOf(':'))
      if (kind === 'call' || kind === 'i18n') continue
      const fWords = words(f.ref + ' ' + f.txt).map(stem)
      let sc = 0
      for (const s of titleStems) if (fWords.includes(s)) sc += 3.2 * (stemIdf.get(s) || 1.5)
      for (const s of bodyStems) if (fWords.includes(s)) sc += 1.2 * (stemIdf.get(s) || 1.0)
      for (const id of ids) {
        if (f.ref.toLowerCase().endsWith(':' + id.toLowerCase())) sc += 40
      }
      if (kind === 'symbol' || kind === 'event') sc *= 1.4
      else if (visual && (kind === 'style' || kind === 'ui' || kind === 'css')) sc *= 1.45
      else if (kind === 'column' || kind === 'field' || kind === 'props') sc *= 1.2
      else if (kind === 'literal') sc *= 0.9
      else if (kind === 'component' && /Vue component/.test(f.txt)) sc *= 0.5
      if (sc > bestScore) {
        bestScore = sc
        best = { file: entry.file, line: f.line, ref: f.ref }
      }
    }
    return best
  }

  const route = explicit.size > 1 ? 'paths' : explicit.size === 1 ? 'path' : 'rank'
  const cap = explicit.size === 1 && ordered[0]?.reasons.has('diagnostic') ? 2 : 4
  const chosen = []
  const outLines = []

  for (const entry of ordered) {
    if (chosen.length >= cap) break
    // Never suppress an explicitly requested file; only filter non-explicit noise files when real targets exist.
    if (
      !explicit.has(entry.file) &&
      chosen.length >= 1 &&
      filePenalty(entry.file, sig) < 0.2 &&
      ordered.some((o) => filePenalty(o.file, sig) >= 0.5 && !chosen.some((c) => c.file === o.file))
    )
      continue
    const anchor = pickBestLine(entry)
    const ref = anchor.ref === 'file' || anchor.ref === 'location' ? '' : ' ' + anchor.ref.slice(0, 75)
    const line = anchor.file + ':' + anchor.line + ref
    if ([...outLines, line].join('\n').length > limit) continue
    outLines.push(line)
    const primaryReason = ['diagnostic', 'identifier', 'path', 'ui-icon', 'ui-label', 'parent', 'child']
      .find((reason) => entry.reasons.has(reason)) || 'rank'
    chosen.push({
      file: anchor.file,
      line: anchor.line,
      ref: anchor.ref,
      score: Math.round(entry.score * 10) / 10,
      reason: primaryReason,
      matchedTitle: entry.matchedTitle.size,
      matchedBody: entry.matchedBody.size,
    })
  }

  let confidence = 'low'
  const top = ordered[0]
  const second = ordered[1]
  if (top) {
    const ratio = second && second.score > 0 ? top.score / second.score : 3.0
    const titleCov = titleStems.length ? top.matchedTitle.size / titleStems.length : 0
    const unambiguousExact =
      explicit.has(top.file) || (exactAnchors.has(top.file) && ratio >= 1.25 && (titleCov >= 0.35 || top.score >= 450))
    if (unambiguousExact || (top.score >= 220 && ((titleCov >= 0.5 && ratio >= 1.25) || ratio >= 1.55))) {
      confidence = 'high'
    } else if (top.score >= 110 && (top.matchedTitle.size >= 1 || top.matchedBody.size >= 2)) {
      confidence = 'medium'
    }
  }

  const bestFallbackTerm =
    [...titleStems, ...bodyStems]
      .filter((s) => (stemIdf.get(s) || 0) > 1.2)
      .sort((a, b) => (stemIdf.get(b) || 0) - (stemIdf.get(a) || 0))[0] ||
    titleStems[0] ||
    ''

  return {
    route: chosen.length ? route : 'miss',
    chosen,
    output: outLines.join('\n'),
    confidence,
    fallbackTerm: bestFallbackTerm,
  }
}

module.exports = { rankFiles, extractSignals, stem }
