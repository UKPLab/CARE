'use strict'
const path = require('node:path').posix
const { words } = require('../reviewed/extract.cjs')
const { labelHash } = require('../reviewed/indexer.cjs')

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

const VISUAL_RE =
  /\b(space|spaces|height|width|cut\s*off|cutoff|scroll\w*|overflow|color|colour|green|grey|gray|red|blue|contrast|dark\s*mode|theme|icon|funnel|menu|dropdown|layout|align\w*|overlap\w*|sticky|z-?index|compact|hide|hidden|visible|visib\w*|css|style|styling|margin|padding|sidebar|toolbar|paginator|pagination|size|resize|resizing|bar|disappear\w*|toggle)\b/i
const BACKEND_RE =
  /\b(socket|broadcast|database|sequelize|migration|column|table\s+schema|backend|server|endpoint|api|rpc|permission|right|role|consent|upload|owner|race|shutdown|reconnect|flush|header|litellm|export\w*|yaml|skill)\b/i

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
      /^#+\s*(?:describe the bug|reproducib\w*|steps to reproduce(?:\s+the behavior)?|expected behavior|actual behavior|screenshots?|additional context|bug|cause|summary|description)\s*:?\s*$/gim,
      ' ',
    )
    .replace(/^\s*-\s*\[[ xX]\]\s*(?:Yes|No|Sometimes)\b.*$/gim, ' ')
    .replace(/\(Describe as detailed as possible[^)]*\)/gi, ' ')
    .replace(/\(Not yet determined\.?\)/gi, ' ')
}

function rawTokens(x) {
  return String(x)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1)
}

function extractSignals(raw) {
  const text = String(raw || '')
    .trim()
    .slice(0, 24000)
  const nl = text.indexOf('\n')
  const titleRaw = (nl >= 0 ? text.slice(0, nl) : text).replace(/^\[[^\]]+\]\s*/, '')
  const bodyRaw = nl >= 0 ? cleanBody(text.slice(nl + 1)) : ''

  const titleWords = words(titleRaw).filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w))
  // Count raw (non-deduplicated) body tokens so true repetition weights topical terms accurately.
  const bodyRawWords = rawTokens(bodyRaw).filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w))
  const bodyWords = [...new Set(bodyRawWords)]

  const titleStems = [...new Set(titleWords.map(stem))].filter((s) => s.length >= 3).slice(0, 10)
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

  const phrases = new Set()
  for (const m of text.matchAll(/(?:"([^"\r\n]{2,56})"|\*\*([^*\r\n]{2,56})\*\*|`([^`\r\n]{2,72})`)/g)) {
    const p = (m[1] || m[2] || m[3] || '').trim()
    if (p && !/^https?:/.test(p)) phrases.add(p)
  }
  const titleTokens = titleRaw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  for (let i = 0; i < titleTokens.length - 1; i++) {
    phrases.add(titleTokens[i] + ' ' + titleTokens[i + 1])
    if (i + 2 < titleTokens.length)
      phrases.add(titleTokens[i] + ' ' + titleTokens[i + 1] + ' ' + titleTokens[i + 2])
  }

  // Extract identifiers: camelCase, snake_case, kebab-case, dotted keys, AND backticked single tokens
  const backtickIds = [...text.matchAll(/`([a-zA-Z_$][\w$.-]{2,72})(?:\(\))?`/g)].map((m) => m[1])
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
    phrases: [...phrases].slice(0, 32),
    ids,
    visual,
    backend,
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

  // 1. Explicit file paths and optional :line hints (always dominant tier)
  for (const [, p, n] of [
    ...text
      .replaceAll('\\', '/')
      .matchAll(/\b((?:[\w.@-]+\/)*[\w.-]+\.(?:vue|[cm]?js|ts|css|py|ya?ml|rst|json))\b(?::(\d+))?/gi),
  ].slice(0, 16)) {
    for (const { file } of suffixStmt.all(p, p, p)) {
      explicit.add(file)
      exactAnchors.add(file)
      const diag = warningStmt.get(file)
      if (diag) boost(file, 3000, 'diagnostic', { file, line: diag.line, ref: diag.ref }, 3000, true)
      const maxLine = Number(
        db
          .prepare("select txt from fact where file=? and ref like 'file:%'")
          .get(file)
          ?.txt.match(/(\d+) lines$/)?.[1] || 0,
      )
      const valid = n && Number(n) > 0 && Number(n) <= maxLine
      boost(
        file,
        valid ? 2400 : 1400,
        'path',
        { file, line: valid ? +n : 1, ref: valid ? 'location' : 'file' },
        valid ? 2400 : 10,
        valid,
      )
    }
  }

  // 2. Exact identifiers (symbols, events, components, models, literals, settings, access rights, styles, UI)
  const idKinds = [
    'symbol',
    'event',
    'component',
    'model',
    'literal',
    'callback',
    'skill',
    'setting',
    'access',
    'route',
    'store',
    'props',
    'state',
    'style',
    'ui',
  ]
  for (const id of ids) {
    const hits = []
    for (const k of idKinds) {
      for (const r of exactStmt.all(k + ':' + id)) hits.push(r)
    }
    if (!hits.length) continue
    const uniqFiles = new Set(hits.map((r) => r.file).filter((f) => filePenalty(f, sig) >= 0.5))
    if (uniqFiles.size > 16) continue
    const df = Math.max(1, uniqFiles.size)
    const perFile = new Map()
    for (const r of hits) {
      const pen = filePenalty(r.file, sig)
      if (pen < 0.5 && !explicit.has(r.file)) continue
      const isDef =
        /^(?:symbol|skill|model|component|access|setting):/.test(r.ref) ||
        /createSocket |Vue component/.test(r.txt)
      const w = (((isDef ? 360 : 120) + (explicit.has(r.file) ? 450 : 0)) / Math.sqrt(df)) * pen
      if ((perFile.get(r.file)?.w || 0) < w) perFile.set(r.file, { w, r })
    }
    for (const { w, r } of perFile.values()) {
      exactAnchors.add(r.file)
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

  // 2B. Exact rare visual icon/style anchors from title/body words (e.g. "funnel" -> ui:icon:funnel)
  if (visual) {
    const uiWords = [...new Set([...titleWords, ...bodyWords])]
      .filter((w) => w.length >= 4 && w.length <= 24)
      .slice(0, 20)
    for (const w of uiWords) {
      const iconHits = exactStmt.all('ui:icon:' + w)
      if (iconHits.length && iconHits.length <= 5) {
        const df = new Set(iconHits.map((r) => r.file)).size
        if (df <= 4) {
          const pts = 240 / Math.sqrt(df)
          for (const r of iconHits) {
            exactAnchors.add(r.file)
            boost(r.file, pts, 'ui-icon', { file: r.file, line: r.line, ref: r.ref }, pts + 400, true)
          }
        }
      }
    }
  }

  // 3. English UI-Label bridge (hashed normalized English label -> i18n:<key> -> Vue component)
  if (hasTable(db, 'ui_label')) {
    const labelCols = db
      .prepare("pragma table_info('ui_label')")
      .all()
      .map((c) => c.name)
    const byHash = labelCols.includes('norm_hash')
    const labelStmt = db.prepare(
      byHash
        ? 'select key from ui_label where norm_hash = ? limit 10'
        : 'select key from ui_label where norm = ? limit 10',
    )
    const i18nUseStmt = db.prepare(
      "select file, line, ref, txt from fact where ref = ? and file not like 'utils/modules/i18n/%' limit 20",
    )
    const seenKeys = new Set()
    for (const rawPhrase of phrases) {
      const norm = rawPhrase
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
      if (norm.length < 3 || GENERIC_LABELS.has(norm)) continue
      const multiWord = norm.includes(' ')
      if (!multiWord && norm.length < 5) continue
      const labels = labelStmt.all(byHash ? labelHash(norm) : norm)
      if (!labels.length || labels.length > 6) continue
      for (const { key } of labels) {
        if (seenKeys.has(key)) continue
        seenKeys.add(key)
        const uses = i18nUseStmt.all('i18n:' + key)
        const leaf = key.split('.').pop()
        const leafUses =
          leaf && leaf.length >= 6 && !uses.length
            ? exactStmt.all('literal:' + leaf).filter((r) => !r.file.startsWith('utils/modules/i18n/'))
            : []
        const allUses = uses.length ? uses : leafUses
        const activeFiles = new Set(allUses.map((r) => r.file).filter((f) => filePenalty(f, sig) >= 0.5))
        if (!activeFiles.size || activeFiles.size > 10) continue
        const w = (multiWord ? 180 : 85) / Math.sqrt(activeFiles.size)
        for (const r of allUses) {
          const pen = filePenalty(r.file, sig)
          if (pen < 0.5) continue
          exactAnchors.add(r.file)
          boost(r.file, w * pen, 'ui-label', { file: r.file, line: r.line, ref: r.ref }, w + 300, multiWord)
        }
      }
    }
  }

  // 4. Disciplined IDF-weighted FTS5 retrieval (active-source DF, fast ~80ms)
  const ftsStmt = db.prepare(
    'select f.file, f.line, f.ref, f.txt, bm25(terms, 9, 2, 1) as score from terms join fact f on f.id = terms.rowid where terms match ? order by score, f.file, f.line limit 200',
  )
  const allQueryStems = [
    ...titleStems.slice(0, 8).map((s) => ({ s, weight: 2.5, isTitle: true })),
    ...bodyStems.slice(0, 8).map((s) => ({ s, weight: 1.0, isTitle: false })),
  ]

  const stemIdf = new Map()
  const factWeight = (ref) => {
    const kind = ref.slice(0, ref.indexOf(':'))
    if (visual && (kind === 'style' || kind === 'ui' || kind === 'css')) return 1.85
    if (
      kind === 'component' ||
      kind === 'symbol' ||
      kind === 'event' ||
      kind === 'model' ||
      kind === 'field' ||
      kind === 'column' ||
      kind === 'route' ||
      kind === 'store' ||
      kind === 'skill' ||
      kind === 'access' ||
      kind === 'setting'
    )
      return 1.35
    if (
      kind === 'style' ||
      kind === 'ui' ||
      kind === 'css' ||
      kind === 'props' ||
      kind === 'emits' ||
      kind === 'state' ||
      kind === 'watch' ||
      kind === 'handler'
    )
      return 1.25
    if (kind === 'literal' || kind === 'file' || kind === 'area') return 0.95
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
      const dirStems = words(path.dirname(file)).map(stem)
      const baseExact = baseStems.includes(s)
      const dirHit = dirStems.includes(s)

      let pts = info.pts * idf * weight * info.pen
      if (baseExact) {
        const baseRatio = 1 / Math.max(1, baseStems.length)
        pts += (isTitle ? 28 : 12) * idf * (0.6 + 0.8 * baseRatio) * info.pen
      } else if (dirHit) {
        pts += (isTitle ? 7 : 3) * idf * info.pen
      }
      e.ftsRaw += pts
      if (!e.anchorLocked && info.bestPts * idf * weight > e.bestAnchorScore) {
        e.bestAnchor = { file, line: info.best.line, ref: info.best.ref }
        e.bestAnchorScore = info.bestPts * idf * weight
      }
      e.reasons.add('rank')
    }
  }

  // 5. Normalize FTS contribution cleanly (max ~450 so explicit files at 1400+ NEVER lose!)
  for (const e of fileMap.values()) {
    if (e.ftsRaw > 0) {
      const tCount = e.matchedTitle.size
      const bCount = e.matchedBody.size
      const mult = 1 + 0.22 * Math.min(tCount, 4) + 0.08 * Math.min(bCount, 4)
      let ftsScore = e.ftsRaw * mult
      // Precision bonus when ALL basename stems are covered by query
      const baseStems = words(path.basename(e.file, path.extname(e.file)))
        .map(stem)
        .filter((w) => w.length >= 3)
      if (baseStems.length >= 1 && baseStems.length <= 3) {
        const pen = filePenalty(e.file, sig)
        const allMatched = baseStems.every((bs) => e.matchedTitle.has(bs) || e.matchedBody.has(bs))
        const anyTitle = baseStems.some((bs) => e.matchedTitle.has(bs))
        if (allMatched && anyTitle && pen >= 0.5) {
          const avgIdf = baseStems.reduce((sum, bs) => sum + (stemIdf.get(bs) || 1.5), 0) / baseStems.length
          ftsScore += 75 * avgIdf * pen
        }
      }
      // Smooth saturation curve: keeps strong ordering while capping raw FTS at ~600
      e.score += 600 * (ftsScore / (ftsScore + 260))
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
      for (const row of [server, client]) {
        if (promoted.has(row.file)) continue
        promoted.add(row.file)
        const { file, line, ref } = row
        boost(file, row === server ? 160 : 120, 'socket-pair', { file, line, ref }, 210, true)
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

  const queryTermSet = new Set([...titleStems, ...bodyStems])
  const propAdds = []

  for (const [rankIdx, seed] of seeds.entries()) {
    const decay = 1 / (1 + rankIdx * 0.35)
    const propBase = Math.min(seed.score, 450) // cap propagation base so explicit 1400+ doesn't over-boost neighbors

    // 6A. Child Vue Component -> ALL Importing Parent Vue Components (handles aliased imports like TablePagination -> Pagination.vue!)
    if (seed.file.endsWith('.vue')) {
      const importers = incomingFileStmt
        .all('file:' + seed.file, seed.file)
        .filter((u) => u.file.endsWith('.vue') && filePenalty(u.file, sig) >= 0.5)
      if (importers.length && importers.length <= 12) {
        for (const u of importers) {
          const existing = fileMap.get(u.file)
          const overlap = existing ? existing.matchedTitle.size + existing.matchedBody.size : 0
          const factor = overlap >= 1 ? 0.44 : 0.24
          const pts = (propBase * factor * decay) / Math.sqrt(importers.length)
          propAdds.push({
            file: u.file,
            pts,
            reason: 'parent',
            anchor: { file: u.file, line: u.line, ref: u.ref },
            anchorScore: pts * 0.6,
          })
        }
      }

      // 6B. Parent Vue Component -> Rendered Child Components
      const kids = childrenStmt.all(seed.file)
      const seenKids = new Set()
      for (const k of kids) {
        const m = k.txt.match(/^\S+ renders \S+ (@\/\S+|\.\.?\/\S+)/)
        if (!m) continue
        const target = resolveImportPath(seed.file, m[1])
        if (!target || target === seed.file || seenKids.has(target)) continue
        seenKids.add(target)
        const childEntry = fileMap.get(target)
        let childEvidence = childEntry ? childEntry.matchedTitle.size * 2 + childEntry.matchedBody.size : 0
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
        if (childEvidence > 0) {
          const pts = propBase * (0.28 + 0.08 * Math.min(childEvidence, 4)) * decay
          propAdds.push({
            file: target,
            pts,
            reason: 'child',
            anchor: bestVisualAnchor || childEntry?.bestAnchor || { file: target, line: 1, ref: 'file' },
            anchorScore: pts,
          })
        }
      }
    }

    // 6C. CSS file -> importing Vue component
    if (seed.file.endsWith('.css')) {
      for (const imp of incomingFileStmt.all('file:' + seed.file, seed.file)) {
        if (filePenalty(imp.file, sig) >= 0.5) {
          const pts = propBase * 0.5 * decay
          propAdds.push({
            file: imp.file,
            pts,
            reason: 'style-owner',
            anchor: { file: imp.file, line: imp.line, ref: imp.ref },
            anchorScore: pts * 0.7,
          })
        }
      }
    }

    // 6D. Socket handler -> directly used Models whose name overlaps query terms
    if (seed.file.startsWith('backend/webserver/sockets/')) {
      for (const { ref } of outgoingModelsStmt.all(seed.file)) {
        const def = modelDefStmt.get(ref)
        if (!def) continue
        const mStems = words(ref.slice(6)).map(stem)
        if (mStems.some((ms) => queryTermSet.has(ms))) {
          const pts = propBase * 0.3 * decay
          propAdds.push({
            file: def.file,
            pts,
            reason: 'model-link',
            anchor: { file: def.file, line: def.line, ref: def.ref },
            anchorScore: pts * 0.7,
          })
        }
      }
    }
  }

  for (const p of propAdds) {
    boost(p.file, p.pts, p.reason, p.anchor, p.anchorScore)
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
    const primaryReason = entry.reasons.has('diagnostic')
      ? 'diagnostic'
      : entry.reasons.has('identifier')
        ? 'identifier'
        : entry.reasons.has('path')
          ? 'path'
          : entry.reasons.has('ui-icon')
            ? 'ui-icon'
            : entry.reasons.has('ui-label')
              ? 'ui-label'
              : entry.reasons.has('parent')
                ? 'parent'
                : entry.reasons.has('child')
                  ? 'child'
                  : 'rank'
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
      explicit.has(top.file) || (exactAnchors.has(top.file) && (ratio >= 1.15 || titleCov >= 0.4))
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
