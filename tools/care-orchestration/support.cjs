'use strict'

const { parseExpression } = require('@babel/parser')
const { spawnSync } = require('node:child_process')
const path = require('node:path').posix

const line = (n) => n.loc.start.line
const literal = (n) => (n?.type === 'StringLiteral' ? n.value : undefined)
const prop = (n) => n?.key?.name ?? literal(n?.key)
const field = (n, key) => n?.properties?.find((p) => prop(p) === key)?.value
const identifier = (s) => typeof s === 'string' && /^[A-Za-z_$][\w$.:/-]{0,119}$/.test(s)
const uniq = (values) => [...new Set(values)]

function stories(root, file, add) {
  const key = path.basename(file, '.json')
  const traces = field(root, 'traces')?.elements || []
  // Only read the action, direction and first-level object keys. Never serialize a trace.
  const steps = []
  traces.forEach((trace, i) => {
    const action = literal(field(trace, 'action'))
    if (!identifier(action)) return
    const direction = field(trace, 'direction')?.value
    const payload = field(trace, 'payload')
    const keys = payload?.properties?.map(prop).filter(identifier) || []
    const shape = keys.length ? '{' + keys.join(',') + '}' : ''
    const step = (direction === true ? 'C>S ' : direction === false ? 'S>C ' : '') + action + shape
    const prev = steps.at(-1)
    if (prev?.step === step) prev.count++
    else steps.push({ action, step, count: 1, index: i + 1, line: line(trace) })
  })
  for (const s of steps) {
    const count = s.count === 1 ? '' : ' x' + s.count
    add('flow', key, s.line, key + ' #' + s.index + ' ' + s.step + count, ['event:' + s.action])
  }
}

function translations(root, locale, namespace, add) {
  function visit(node, prefix) {
    for (const p of node.properties || []) {
      const key = prefix + '.' + prop(p)
      if (p.value.type === 'ObjectExpression') visit(p.value, key)
      else add('i18n', key, line(p), locale + ' ' + key, ['module:i18n', 'i18n:' + namespace])
    }
  }
  add('i18n', namespace, line(root), locale + ' namespace ' + namespace, ['module:i18n'])
  visit(root, namespace)
}

function docs(file, src, add) {
  const lines = src.split(/\r?\n/)
  let title,
    start = 1,
    refs = [],
    toctree = false
  function flush() {
    const links = uniq(refs)
    const key = title || path.basename(file, '.rst')
    add('doc', key, start, [key, ...links.map((x) => x.slice(x.indexOf(':') + 1))].join(' '), links)
  }
  lines.forEach((s, i) => {
    if (/^\S/.test(s) && !/^([^\w\s])\1+$/.test(s) && /^([=~^#*+"'-])\1{2,}\s*$/.test(lines[i + 1])) {
      if (title || refs.length) flush()
      title = s.trim()
      start = i + 1
      refs = []
    }
    if (/^\S/.test(s)) toctree = /^\.\. toctree::/.test(s)
    if (toctree && /^\s+[\w./-]+\s*$/.test(s))
      refs.push('file:' + path.join(path.dirname(file), s.trim() + '.rst'))
    for (const m of s.matchAll(
      /\b(?:backend|utils|frontend|scripts)\/[\w./-]+\.(?:[cm]?js|vue|py|json|sh)\b/g,
    ))
      refs.push('file:' + m[0])
    for (const m of s.matchAll(/:doc:\x60(?:[^\x60<]+<)?([./\w-]+)>?\x60/g)) {
      const base = m[1].startsWith('/') ? 'docs/source' : path.dirname(file)
      refs.push('file:' + path.join(base, m[1] + '.rst'))
    }
    for (const m of s.matchAll(/\x60\x60([A-Za-z_$][\w.$]*)(?:\(\))?\x60\x60/g)) refs.push('symbol:' + m[1])
  })
  flush()
}

function infrastructure(file, src, add) {
  const make = /(^|\/)Makefile$/.test(file)
  const docker = /(^|\/)Dockerfile/.test(file)
  const gitlab = file.endsWith('.gitlab-ci.yml')
  const workflow = file.includes('.github/workflows/')
  const compose = /(?:compose|docker)[\w.-]*\.ya?ml$/.test(file)
  if (!(make || docker || gitlab || workflow || compose)) return
  let section, indent
  src.split(/\r?\n/).forEach((s, i) => {
    const emit = (key, detail, refs = []) => add('infra', key, i + 1, detail, refs)
    let m
    if (make && (m = /^([\w./%-]+):(?!=)\s*([^#;]*)/.exec(s)) && m[1] !== '.PHONY') {
      const deps = m[2].split(/\s+/).filter(identifier)
      emit(
        m[1],
        ['make', m[1], ...deps].join(' '),
        deps.map((d) => 'infra:' + d),
      )
    }
    if (docker && (m = /^FROM\s+([\w./:-]+)(?:\s+AS\s+([\w-]+))?\s*$/i.exec(s)))
      emit(m[2] || m[1], 'Docker FROM ' + m[1] + (m[2] ? ' AS ' + m[2] : ''))
    if (docker && (m = /^(ARG|ENV)\s+([A-Za-z_]\w*)/i.exec(s))) emit(m[2], m[1] + ' ' + m[2])
    if (gitlab || workflow || compose) {
      if ((m = /^([\w.-]+):/.exec(s))) {
        section = m[1]
        indent = undefined
        if (gitlab && !/^(?:variables|services|stages|default|workflow|include|image|cache)$/.test(section))
          emit(section, 'GitLab job ' + section)
      } else if ((m = /^( +)([\w.-]+):/.exec(s))) {
        indent ??= m[1].length
        if (m[1].length === indent) {
          if (workflow && section === 'jobs') emit(m[2], 'GitHub job ' + m[2])
          if (compose && section === 'services') emit(m[2], 'Compose service ' + m[2])
          if (section === 'env' || section === 'variables') emit(m[2], 'CI variable ' + m[2])
        }
      }
    }
    if (!/^\s*#/.test(s)) {
      for (const match of s.matchAll(/\$\{([A-Z_]\w*)\b|\$\{\{\s*(?:env|secrets|vars)\.([A-Za-z_]\w*)/g)) {
        const key = match[1] || match[2]
        emit(key, 'variable ' + key)
      }
    }
  })
}

function python(src, add) {
  const script = require('node:path').join(__dirname, 'rpc.py')
  const run = (bin, args) =>
    spawnSync(bin, [...args, '-I', script], { input: src, encoding: 'utf8', windowsHide: true })
  let result = process.platform === 'win32' ? run('py', ['-3']) : run('python3', [])
  if (result.error?.code === 'ENOENT') result = run('python', [])
  if (result.status !== 0)
    return add('warning', 'parse', 1, 'Python RPC analysis unavailable (requires Python 3.9+)')
  for (const row of JSON.parse(result.stdout)) add(...row)
}

function javascript(file, ast, walk, add) {
  const shared = /^utils\/modules\/([^/]+)\/[^/]+\.js$/.exec(file)?.[1]
  const isTest = /(?:\/tests\/|\.(?:test|spec)\.[cm]?js$)/.test(file)
  const tests = new Map(),
    parents = new Map(),
    imports = []
  function api(n, names) {
    for (const name of names.filter(identifier))
      add('module', shared, line(n), shared + ' export ' + name, ['symbol:' + name])
  }
  function owner(n) {
    for (let p = parents.get(n); p; p = parents.get(p)) if (tests.has(p)) return tests.get(p)
  }
  walk(ast, (n, parent) => {
    if (n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression') {
      const base = n.object
      if (
        base?.property?.name === 'env' &&
        (base.object?.name === 'process' || base.object?.type === 'MetaProperty')
      ) {
        const key = n.computed ? literal(n.property) : n.property.name
        if (identifier(key)) add('infra', key, line(n), 'environment ' + key)
      }
    }
    if (shared) {
      if (n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression') {
        const { object, property } = n.left
        if (object.name === 'module' && property.name === 'exports')
          api(n, n.right.properties?.map(prop) || [n.right.name || 'default'])
        if (
          object.name === 'exports' ||
          (object.object?.name === 'module' && object.property?.name === 'exports')
        )
          api(n, [property.name || literal(property)])
      }
      if (n.type === 'ExportNamedDeclaration') {
        const decl = n.declaration
        api(n, [
          decl?.id?.name,
          ...(decl?.declarations || []).map((x) => x.id.name),
          ...n.specifiers.map((x) => x.exported.name),
        ])
      }
      if (n.type === 'ExportDefaultDeclaration')
        api(n, [n.declaration.name || n.declaration.id?.name || 'default'])
    }
    if (!isTest) return
    parents.set(n, parent)
    const arg = literal(n.arguments?.[0])
    const fn = n.callee?.name || n.callee?.property?.name
    const method = ['only', 'skip', 'todo'].includes(fn) ? n.callee.object?.name : fn
    if (n.type === 'CallExpression' && ['describe', 'it', 'test', 'suite'].includes(method)) {
      const suite = owner(n)
      const title = (suite ? suite.title + ' / ' : '') + (arg || method)
      tests.set(n, { title, refs: [] })
    }
    if (n.type === 'CallExpression' && /^(?:on|once|emit|emitWithAck)$/.test(fn) && identifier(arg)) {
      const t = owner(n)
      if (t) t.refs.push('event:' + arg)
    }
    if (n.type === 'CallExpression' && n.callee.object?.object?.property?.name === 'rpcs') {
      const rpc = n.callee.object.property
      const name = rpc.name || literal(rpc)
      const t = owner(n)
      if (t && identifier(name)) {
        t.refs.push('rpcClass:' + name)
        if (identifier(fn) && !['wait', 'isOnline'].includes(fn)) t.refs.push('rpc:' + fn)
      }
    }
    const spec = literal(n.source) || (['require', 'URL', 'loadComponent'].includes(fn) ? arg : null)
    if (!spec || !/^[\w./-]+$/.test(spec)) return
    const base = fn === 'loadComponent' ? 'frontend/src' : path.dirname(file)
    if (!spec.startsWith('.') && fn !== 'loadComponent') return
    let target = path.join(base, spec)
    if (!path.extname(target)) target += spec.endsWith('..') ? '/index.js' : '.js'
    ;(owner(n)?.refs || imports).push('file:' + target)
  })
  for (const [node, { title, refs }] of tests) {
    const links = uniq([...imports, ...refs])
    add('test', title, line(node), [title, ...links].join(' '), links)
  }
}

module.exports = function support({ file, src, ast, walk, add }) {
  file = file.replaceAll('\\', '/')
  if (file.endsWith('.rst')) return docs(file, src, add)
  if (/^utils\/rpcs\/.*\.py$/.test(file)) return python(src, add)
  const locale = /^utils\/modules\/i18n\/([^/]+)\/([^/]+)\.json$/.exec(file)
  const story = file.includes('/regression_stories/') && file.endsWith('.json')
  if (locale || story || path.basename(file) === 'package.json') {
    const root = parseExpression(src)
    if (story) return stories(root, file, add)
    if (locale) return translations(root, locale[1], locale[2], add)
    const pkg = literal(field(root, 'name'))
    if (file.startsWith('utils/modules/') && identifier(pkg)) {
      const dir = path.dirname(file)
      add('module', pkg, line(field(root, 'name')), 'package ' + pkg, [
        'module:' + path.basename(dir),
        'file:' + dir + '/index.js',
      ])
    }
    for (const entry of field(root, 'scripts')?.properties || []) {
      const key = prop(entry)
      if (identifier(key)) add('infra', key, line(entry), 'npm run ' + key)
    }
    return
  }
  if (ast) javascript(file, ast, walk, add)
  else infrastructure(file, src, add)
}
