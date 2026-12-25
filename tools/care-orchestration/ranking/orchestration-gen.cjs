'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { hash, version, atomic } = require('../reviewed/indexer.cjs')

function ensureSafeDir(dir) {
  const abs = path.resolve(dir)
  // Check existing ancestors for symlinks before creating or writing output.
  const parts = abs.split(path.sep)
  let cur = parts[0] + path.sep
  for (let i = 1; i < parts.length; i++) {
    if (!parts[i]) continue
    cur = path.join(cur, parts[i])
    if (fs.existsSync(cur) && fs.lstatSync(cur).isSymbolicLink()) {
      throw Error('Refusing to write orchestration output through symlink: ' + cur)
    }
  }
  fs.mkdirSync(abs, { recursive: true })
  return abs
}

function frontmatter(id, title, counts) {
  return [
    '---',
    `generated_by: care-orchestration`,
    `care_commit: ${id.head}`,
    `care_branch: ${id.branch}`,
    `extractor_version: ${version().slice(0, 16)}`,
    `indexed_files: ${counts.files}`,
    `title: "${title}"`,
    '---',
    '',
  ].join('\n')
}

function mdTable(headers, rows) {
  if (!rows.length) return '_None found._\n'
  const esc = (v) =>
    String(v ?? '')
      .replace(/\|/g, '\\|')
      .replace(/\r?\n/g, ' ')
  return [
    '| ' + headers.map(esc).join(' | ') + ' |',
    '| ' + headers.map(() => '---').join(' | ') + ' |',
    ...rows.map((r) => '| ' + r.map(esc).join(' | ') + ' |'),
    '',
  ].join('\n')
}

function generate(db, root, id, { outDir } = {}) {
  const dest = ensureSafeDir(outDir || path.join(path.resolve(__dirname), 'generated-orchestration'))

  const allFiles = db
    .prepare("select file from files where file not like 'patterns/%' order by file")
    .all()
    .map((r) => r.file)
  const fileLines = new Map()
  for (const r of db.prepare("select file, txt from fact where ref like 'file:%'").all()) {
    const m = r.txt.match(/(\d+) lines$/)
    if (m) fileLines.set(r.file, Number(m[1]))
  }

  const models = allFiles.filter((f) => /^backend\/db\/models\/[^/]+\.js$/.test(f))
  const sockets = allFiles.filter((f) => /^backend\/webserver\/sockets\/[^/]+\.js$/.test(f))
  const services = allFiles.filter((f) => /^backend\/webserver\/services\/.+\.js$/.test(f))
  const routes = allFiles.filter((f) => /^backend\/webserver\/routes\/.+\.js$/.test(f))
  const rpcsJs = allFiles.filter((f) => /^backend\/webserver\/rpcs\/[^/]+\.js$/.test(f))
  const rpcsPy = allFiles.filter((f) => /^utils\/rpcs\/.+\.py$/.test(f))
  const vueComponents = allFiles.filter((f) => f.startsWith('frontend/src/') && f.endsWith('.vue'))
  const basicComponents = vueComponents.filter((f) => f.startsWith('frontend/src/basic/'))
  const storeFiles = allFiles.filter((f) => f.startsWith('frontend/src/store/'))
  const migrations = allFiles.filter((f) => f.startsWith('backend/db/migrations/'))
  const unitTests = allFiles.filter(
    (f) =>
      /(?:^|\/)(?:tests?|__tests__)(?:\/|$)|\.(?:test|spec)\.[cm]?js$/.test(f) &&
      !f.includes('/regression_stories/'),
  )
  const stories = allFiles.filter((f) => f.includes('/regression_stories/'))
  const rstDocs = allFiles.filter((f) => f.endsWith('.rst'))

  const counts = {
    files: allFiles.length,
    models: models.length,
    sockets: sockets.length,
    services: services.length,
    routes: routes.length,
    rpcsJs: rpcsJs.length,
    rpcsPy: rpcsPy.length,
    vueComponents: vueComponents.length,
    basicComponents: basicComponents.length,
    storeFiles: storeFiles.length,
    migrations: migrations.length,
    unitTests: unitTests.length,
    stories: stories.length,
    rstDocs: rstDocs.length,
  }

  // 1. architecture.md
  const layerRows = [
    [
      '1. Models',
      'backend/db/models/*.js',
      counts.models,
      'MetaModel subclasses (Sequelize + autoTable/accessMap)',
    ],
    ['2. Sockets', 'backend/webserver/sockets/*.js', counts.sockets, 'Socket.IO handlers via createSocket()'],
    [
      '3. Services',
      'backend/webserver/services/',
      counts.services,
      'Background/AI/NLP/Trigger service modules',
    ],
    [
      '4. HTTP Routes',
      'backend/webserver/routes/',
      counts.routes,
      'Express auth, config, export, setup routes',
    ],
    [
      '5. RPCs',
      'backend/webserver/rpcs/ + utils/rpcs/',
      `${counts.rpcsJs} JS / ${counts.rpcsPy} Py`,
      'External Python Socket.IO RPC bridges',
    ],
    [
      '6. Frontend UI',
      'frontend/src/**/*.vue',
      `${counts.vueComponents} (${counts.basicComponents} shared basic/)`,
      'Vue 3 components + Vuex store (' + counts.storeFiles + ' files)',
    ],
    ['7. Migrations', 'backend/db/migrations/', counts.migrations, 'Sequelize schema & seed migrations'],
    [
      '8. Tests & Docs',
      'frontend/tests, backend/tests, docs/',
      `${counts.unitTests} unit / ${counts.stories} stories / ${counts.rstDocs} RST`,
      'Automated tests and Sphinx documentation',
    ],
  ]

  // Models table (accurately parse autoTable/publicTable values and pull associations from structured edges!)
  const modelFacts = db
    .prepare(
      "select id, file, line, ref, txt from fact where file like 'backend/db/models/%' and ref like 'model:%' order by file, line",
    )
    .all()
  const edgeStmt = db.prepare("select ref from edge where id = ? and ref like 'model:%'")
  const modelByFile = new Map()
  for (const f of modelFacts) {
    if (!modelByFile.has(f.file))
      modelByFile.set(f.file, {
        name: f.ref.slice(6),
        table: '',
        auto: false,
        pub: false,
        cols: 0,
        assoc: new Set(),
      })
    const m = modelByFile.get(f.file)
    const tm = f.txt.match(/\.init tableName=([^\s]+)/)
    if (tm) m.table = tm[1]
    // Only mark autoTable/publicTable enabled when explicitly truthy (true or config object), never `= false`!
    if (/\bautoTable\s*=\s*(?:true|\{)/.test(f.txt)) m.auto = true
    if (/\bpublicTable\s*=\s*(?:true|\{)/.test(f.txt)) m.pub = true
    if (/\bassociation\b/.test(f.txt)) {
      for (const e of edgeStmt.all(f.id)) {
        const target = e.ref.slice(6)
        if (target && target !== m.name) m.assoc.add(target)
      }
      // Fallback: extract models.X or models['X'] inside association(...) text if edge was missing
      for (const am of f.txt.matchAll(/models(?:\.(\w+)|\[['"](\w+)['"]\])/g)) {
        const target = am[1] || am[2]
        if (target && target !== m.name) m.assoc.add(target)
      }
    }
  }
  for (const r of db
    .prepare("select file, count(*) n from fact where ref like 'column:%' group by file")
    .all()) {
    if (modelByFile.has(r.file)) modelByFile.get(r.file).cols = r.n
  }
  const modelRows = [...modelByFile.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([file, m]) => [
      `\`${m.name}\``,
      `\`${file}\``,
      m.table || '—',
      m.cols,
      [m.auto && 'autoTable', m.pub && 'publicTable'].filter(Boolean).join(', ') || '—',
      [...m.assoc].sort().slice(0, 6).join(', ') || '—',
    ])

  // Socket events table
  const socketEvents = db
    .prepare(
      "select file, line, ref, txt from fact where file like 'backend/webserver/sockets/%' and ref like 'event:%' and txt like '%createSocket %' order by file, line",
    )
    .all()
  const socketRows = socketEvents.map((r) => {
    const h = r.txt.match(/handler (\S+)(?: (L\d+-\d+))?.*useTransaction=(.+)$/)
    return [
      `\`${r.ref.slice(6)}\``,
      `\`${r.file}:${r.line}\``,
      h ? `\`${h[1]}\` ${h[2] || ''}`.trim() : '—',
      h ? h[3].trim() : '—',
    ]
  })

  // Services & RPCs
  const cmdRows = db
    .prepare("select file, line, ref, txt from fact where ref like 'command:%' order by file, line")
    .all()
    .map((r) => [`\`${r.ref.slice(8)}\``, `\`${r.file}:${r.line}\``, r.txt.slice(0, 80)])
  const rpcRows = db
    .prepare("select file, line, ref, txt from fact where ref like 'rpc:%' order by file, line")
    .all()
    .map((r) => [`\`${r.ref.slice(4)}\``, `\`${r.file}:${r.line}\``, r.txt.slice(0, 80)])
  const httpRows = db
    .prepare(
      "select file, line, ref, txt from fact where ref like 'route:%' and file like 'backend/%' order by file, line",
    )
    .all()
    .map((r) => [`\`${r.ref.slice(6)}\``, `\`${r.file}:${r.line}\``, r.txt.slice(0, 80)])

  const architectureMd = [
    frontmatter(id, 'CARE Static Architecture Map', counts),
    '# CARE — Static Architecture Map',
    '',
    '> 100% statically extracted from source ASTs and SQLite index. Zero LLM generation.',
    '',
    '## Layer Inventory',
    mdTable(['Layer', 'Path', 'Count', 'Role'], layerRows),
    `## Models (${modelRows.length})`,
    mdTable(['Model', 'File', 'Table', 'Columns', 'Flags', 'Associations'], modelRows),
    `## Socket Event Registrations (${socketRows.length})`,
    mdTable(['Event', 'Location', 'Handler', 'useTransaction'], socketRows),
    `## HTTP Routes (${httpRows.length})`,
    mdTable(['Route', 'Location', 'Summary'], httpRows),
    `## Service Commands (${cmdRows.length})`,
    mdTable(['Command', 'Location', 'Summary'], cmdRows),
    `## RPC Wire Events (${rpcRows.length})`,
    mdTable(['RPC Event', 'Location', 'Summary'], rpcRows),
  ].join('\n')

  // 2. features.md
  const settingsMap = new Map()
  for (const r of db
    .prepare("select file, line, ref, txt from fact where ref like 'setting:%' order by ref, file")
    .all()) {
    const k = r.ref.slice(8)
    if (k.startsWith('?')) continue
    if (!settingsMap.has(k)) settingsMap.set(k, { seeds: [], back: new Set(), front: new Set() })
    const s = settingsMap.get(k)
    if (r.file.includes('/migrations/')) s.seeds.push(`${path.basename(r.file)}:${r.line}`)
    else if (r.file.startsWith('backend/')) s.back.add(`${path.basename(r.file)}:${r.line}`)
    else if (r.file.startsWith('frontend/')) s.front.add(`${path.basename(r.file)}:${r.line}`)
  }
  const settingRows = [...settingsMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, s]) => [
      `\`${k}\``,
      s.seeds[0] || '—',
      [...s.back].slice(0, 3).join(', ') || '—',
      [...s.front].slice(0, 3).join(', ') || '—',
    ])

  const accessMap = new Map()
  for (const r of db
    .prepare("select file, line, ref, txt from fact where ref like 'access:%' order by ref, file")
    .all()) {
    const k = r.ref.slice(7)
    if (k.startsWith('?')) continue
    if (!accessMap.has(k)) accessMap.set(k, { seeds: [], back: new Set(), front: new Set() })
    const a = accessMap.get(k)
    if (r.file.includes('/migrations/')) a.seeds.push(`${path.basename(r.file)}:${r.line}`)
    else if (r.file.startsWith('backend/')) a.back.add(`${path.basename(r.file)}:${r.line}`)
    else if (r.file.startsWith('frontend/')) a.front.add(`${path.basename(r.file)}:${r.line}`)
  }
  const accessRows = [...accessMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, a]) => [
      `\`${k}\``,
      a.seeds[0] || '—',
      [...a.back].slice(0, 3).join(', ') || '—',
      [...a.front].slice(0, 3).join(', ') || '—',
    ])

  const navRows = db
    .prepare("select file, line, ref, txt from fact where ref like 'nav:%' order by ref, file")
    .all()
    .map((r) => [`\`${r.ref.slice(4)}\``, `\`${r.file}:${r.line}\``, r.txt.slice(0, 90)])
  const envRows = db
    .prepare(
      "select ref, group_concat(distinct file) files from fact where ref like 'infra:%' and txt like 'environment %' group by ref order by ref",
    )
    .all()
    .map((r) => [`\`${r.ref.slice(6)}\``, r.files.split(',').slice(0, 4).join(', ')])

  const featuresMd = [
    frontmatter(id, 'CARE Static Feature Gates & Access Catalog', counts),
    '# CARE — Static Feature Gates, Settings & Access Catalog',
    '',
    `## Settings (${settingRows.length} unique keys)`,
    mdTable(['Setting Key', 'Seed Migration', 'Backend Readers', 'Frontend Readers'], settingRows),
    `## Access Rights (${accessRows.length} unique keys)`,
    mdTable(['Access Right', 'Seed Migration', 'Backend Guards', 'Frontend Guards'], accessRows),
    `## Navigation Elements (${navRows.length})`,
    mdTable(['Nav Path/Name', 'Source', 'Seed Detail'], navRows),
    `## Environment Variables (${envRows.length})`,
    mdTable(['Env Var', 'Files'], envRows),
  ].join('\n')

  // 3. components-map.md
  const importerStmt = db.prepare(
    "select distinct f.file from edge e join fact f on f.id = e.id where e.ref = ? and f.ref like 'import:%' and f.file <> ? order by f.file",
  )
  const propsStmt = db.prepare("select ref from fact where file = ? and ref like 'props:%' order by line")
  const emitsStmt = db.prepare(
    "select distinct ref from fact where file = ? and ref like 'emits:%' order by ref",
  )
  const basicRows = basicComponents
    .map((f) => {
      const callers = importerStmt.all('file:' + f, f).map((r) => path.basename(r.file))
      const props = propsStmt
        .all(f)
        .map((r) => r.ref.slice(6))
        .slice(0, 6)
      const emits = emitsStmt
        .all(f)
        .map((r) => r.ref.slice(6))
        .slice(0, 5)
      return [
        `\`${f}\``,
        fileLines.get(f) || 0,
        callers.length,
        callers.slice(0, 4).join(', ') || '—',
        props.join(', ') || '—',
        emits.join(', ') || '—',
      ]
    })
    .sort((a, b) => b[2] - a[2])

  const feRoutes = db
    .prepare(
      "select file, line, ref, txt from fact where ref like 'route:%' and file like 'frontend/%' order by line",
    )
    .all()
    .map((r) => [`\`${r.ref.slice(6)}\``, `\`${r.file}:${r.line}\``, r.txt.slice(0, 90)])
  const subsRows = db
    .prepare(
      "select ref, count(distinct file) n, group_concat(distinct file) files from fact where ref like 'subs:%' group by ref order by n desc, ref",
    )
    .all()
    .map((r) => [
      `\`${r.ref.slice(5)}\``,
      r.n,
      r.files
        .split(',')
        .slice(0, 4)
        .map((f) => path.basename(f))
        .join(', '),
    ])

  const componentsMd = [
    frontmatter(id, 'CARE Static Frontend Components & Store Map', counts),
    '# CARE — Static Frontend Components, Routes & Subscriptions Map',
    '',
    `## Shared \`frontend/src/basic/\` Components (${basicRows.length})`,
    mdTable(['Component', 'Lines', 'Callers', 'Top Callers', 'Props', 'Emits'], basicRows),
    `## Frontend Router Paths (${feRoutes.length})`,
    mdTable(['Route', 'Location', 'Definition'], feRoutes),
    `## Live Table Subscriptions (${subsRows.length} tables)`,
    mdTable(['Table', 'Subscribers', 'Components'], subsRows),
  ].join('\n')

  // 4. doc-mapping.md
  const docEdges = db
    .prepare(
      "select f.file as doc, f.line, f.ref as heading, e.ref as target from fact f join edge e on e.id = f.id where f.file like 'docs/%.rst' and e.ref like 'file:%' and e.ref not like 'file:docs/%' order by e.ref, f.file",
    )
    .all()
  const docByTarget = new Map()
  for (const r of docEdges) {
    const srcFile = r.target.slice(5)
    if (!docByTarget.has(srcFile)) docByTarget.set(srcFile, new Set())
    docByTarget.get(srcFile).add(`${r.doc}:${r.line}`)
  }
  const docRows = [...docByTarget.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([src, docs]) => [`\`${src}\``, [...docs].slice(0, 4).join(', ')])

  // Find source directories without any direct RST file reference
  const dirCounts = new Map()
  const dirDocCovered = new Set()
  for (const f of allFiles) {
    if (!/^(?:backend|frontend\/src|utils)\//.test(f) || /\/(?:tests?|migrations|i18n)\//.test(f)) continue
    const dir = f.split('/').slice(0, 3).join('/')
    dirCounts.set(dir, (dirCounts.get(dir) || 0) + 1)
    if (docByTarget.has(f)) dirDocCovered.add(dir)
  }
  const unmappedDirs = [...dirCounts.entries()]
    .filter(([d]) => !dirDocCovered.has(d))
    .sort((a, b) => b[1] - a[1])
    .map(([d, n]) => [`\`${d}/\``, n])

  const docMappingMd = [
    frontmatter(id, 'CARE Static Documentation Mapping', counts),
    '# CARE — Static Source-to-Sphinx Documentation Map',
    '',
    `## Directly Referenced Source Files (${docRows.length})`,
    mdTable(['Source File', 'Sphinx RST Locations'], docRows),
    `## Source Areas Without Direct File Links in RST (${unmappedDirs.length})`,
    mdTable(['Directory', 'Source Files'], unmappedDirs),
  ].join('\n')

  // 5. risks-and-invariants.md
  const invariants = db
    .prepare("select file, line, ref, txt from fact where ref like 'intent:%' order by file, line")
    .all()
    .map((r) => [`\`${r.file}:${r.line}\``, `\`${r.ref.slice(7)}\``, r.txt])
  const warnings = db
    .prepare(
      "select file, line, ref, txt from fact where ref like 'warning:%' order by ref, file, line limit 80",
    )
    .all()
    .map((r) => [`\`${r.file}:${r.line}\``, `\`${r.ref.slice(8)}\``, r.txt.slice(0, 100)])
  const largestFiles = [...fileLines.entries()]
    .filter(([f]) => /\.(?:vue|js)$/.test(f) && !/\/(?:tests?|migrations|regression_stories)\//.test(f))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([f, n]) => [`\`${f}\``, n])
  const testInvRows = unitTests.map((f) => [`\`${f}\``, fileLines.get(f) || 0])

  const risksMd = [
    frontmatter(id, 'CARE Static Risk Hotspots, Invariants & Tests', counts),
    '# CARE — Static Risk Hotspots, Invariants & Test Inventory',
    '',
    `## Largest Source Files (Complexity Hotspots — Top 20)`,
    mdTable(['File', 'Lines'], largestFiles),
    `## Static Warnings (Dynamic SQL / Events / Unresolved Refs — Showing up to 80)`,
    mdTable(['Location', 'Warning Type', 'Detail'], warnings),
    `## Authored @care* Behavioral Invariants (${invariants.length})`,
    mdTable(['Location', 'Tag', 'Note'], invariants),
    `## Automated Unit Test Files (${testInvRows.length})`,
    mdTable(['Test File', 'Lines'], testInvRows),
  ].join('\n')

  const artifacts = {
    'architecture.md': architectureMd,
    'features.md': featuresMd,
    'components-map.md': componentsMd,
    'doc-mapping.md': docMappingMd,
    'risks-and-invariants.md': risksMd,
  }

  const fileDigests = {}
  for (const [name, content] of Object.entries(artifacts)) {
    const outFile = path.join(dest, name)
    if (fs.existsSync(outFile) && fs.lstatSync(outFile).isSymbolicLink()) {
      throw Error('Refusing to overwrite symlink: ' + outFile)
    }
    atomic(outFile, content)
    fileDigests[name] = { bytes: Buffer.byteLength(content, 'utf8'), sha256: hash(content).slice(0, 16) }
  }

  const manifest = {
    generated_by: 'care-orchestration',
    care_commit: id.head,
    care_branch: id.branch,
    extractor_version: version(),
    counts,
    files: fileDigests,
  }
  const manifestPath = path.join(dest, 'manifest.json')
  if (fs.existsSync(manifestPath) && fs.lstatSync(manifestPath).isSymbolicLink()) {
    throw Error('Refusing to overwrite symlink: ' + manifestPath)
  }
  atomic(manifestPath, JSON.stringify(manifest, null, 2))
  return { outDir: dest, ...manifest }
}

module.exports = { generate }
