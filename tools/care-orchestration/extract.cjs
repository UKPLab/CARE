'use strict'
const path = require('node:path').posix,
  fs = require('node:fs')
const { createResolver, extractModuleExports } = require('./resolve.cjs')
function walk(n, fn, parent) {
  if (typeof n?.type !== 'string') return
  fn(n, parent)
  for (const [key, v] of Object.entries(n)) {
    if (/^(loc|tokens|comments|.*Comments|extra)$/.test(key)) continue
    if (Array.isArray(v)) for (const child of v) walk(child, fn, n)
    else if (v?.type) walk(v, fn, n)
  }
}
function shorten(value, n = 280) {
  const txt = String(value).replace(/\s+/g, ' ').trim()
  return txt.length > n ? txt.slice(0, n - 1) + '…' : txt
}
function words(x) {
  return [
    ...new Set(
      String(x)
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length > 1),
    ),
  ]
}
function parseFile(file, src) {
  let code = src,
    startLine = 1,
    sfc
  if (file.endsWith('.vue')) {
    const { descriptor: d, errors } = require('@vue/compiler-sfc').parse(src, { filename: file })
    sfc = d
    if (errors.length) throw Error(errors[0].message || errors[0])
    const script = d.script || d.scriptSetup
    if (d.script && d.scriptSetup) throw Error('Multiple script blocks require inspection')
    if (script?.src) throw Error('External script ' + script.src)
    code = script?.content || ''
    startLine = script?.loc.start.line || 1
  }
  const ast = /\.(vue|[cm]?js|ts)$/.test(file)
    ? require('@babel/parser').parse(code, {
        sourceType: 'unambiguous',
        startLine,
        plugins: ['jsx', 'typescript', 'decorators-legacy'],
      })
    : null
  return { ast, code, sfc }
}
function extract(file, src, { sync = false, loadExport = null, emitMissingMirror = false } = {}) {
  const rows = [],
    seen = new Set()
  const stem = path.basename(file, path.extname(file))
  function add(kind, key, line, summary, links = []) {
    if (!kind || key == null || key === '') return
    const ref = kind + ':' + shorten(key, 155)
    const row = [
      ref,
      Number(line) || 1,
      shorten(summary, 360),
      [...new Set(links.filter((s) => typeof s === 'string' && s !== ref))],
    ]
    const encoded = JSON.stringify(row)
    if (!seen.has(encoded)) {
      seen.add(encoded)
      rows.push(row)
    }
  }
  add('file', file, 1, stem + ' ' + src.split('\n').length + ' lines')
  const area = file
    .split('/')
    .slice(0, -1)
    .filter((x) => !['src', 'components', 'backend', 'frontend', 'db', 'webserver', 'utils'].includes(x))
    .at(-1)
  if (area) add('area', area, 1, stem, ['file:' + file])
  let parsed
  try {
    parsed = parseFile(file, src)
  } catch (e) {
    add('warning', 'parse', e.loc?.line, e.message)
    return { rows, proposed: src }
  }
  const { ast, code } = parsed,
    resolver = ast ? createResolver(ast, { walk, loadExport }) : null,
    args = { file, src, ast, walk, add, sfc: parsed.sfc, resolver, sync, emitMissingMirror }
  let proposed = src
  if (ast) {
    const scope = new WeakMap()
    const take = (n) => code.slice(n.start, n.end)
    const k = (n) => n?.name ?? n?.value
    walk(ast, (n, p) => {
      const line = n.loc.start.line
      const name = n.id?.name ?? k(n.key) ?? (p?.type === 'VariableDeclarator' ? p.id?.name : k(p?.key))
      const fn = /Method$|Function(Declaration|Expression)$|^Class(Declaration|Expression)$/.test(n.type)
      const caller = scope.get(p)
      scope.set(n, fn && name ? name : caller)
      if (fn && name) {
        const comment = (n.leadingComments || p?.leadingComments || [])
          .at(-1)
          ?.value.split('\n')
          .map((l) => l.trim().replace(/^\*+\s*/, ''))
          .find((l) => l && !l.startsWith('@'))
        const params = n.params?.map((a) => shorten(take(a), 40)).join(', ')
        add(
          p?.type === 'ObjectProperty' && n.type === 'ArrowFunctionExpression' ? 'callback' : 'symbol',
          name,
          line,
          name +
            (params != null ? '(' + params + ')' : '') +
            ' L' +
            line +
            '-' +
            n.loc.end.line +
            ' ' +
            (comment || ''),
          caller ? ['symbol:' + caller] : [],
        )
      }
      const imp =
        n.type === 'ImportDeclaration' || n.type === 'ExportNamedDeclaration'
          ? n.source?.value
          : n.type === 'CallExpression' &&
              ['Import', 'require'].includes(n.callee.type === 'Import' ? 'Import' : n.callee.name)
            ? n.arguments[0]?.value
            : null
      if (imp) {
        const target = imp.startsWith('@/')
          ? 'frontend/src/' + imp.slice(2)
          : imp.startsWith('.')
            ? path.join(path.dirname(file), imp)
            : null
        const names = n.specifiers?.map((s) => s.local.name) || []
        add('import', imp, line, shorten(take(n), 135), [
          ...(target
            ? [
                'file:' + target,
                ...(!path.extname(target) ? ['file:' + target + '.js', 'file:' + target + '/index.js'] : []),
              ]
            : ['module:' + imp]),
          ...names.map((a) => 'symbol:' + a),
        ])
      }
      if (n.type === 'CallExpression' || n.type === 'OptionalCallExpression') {
        const id = k(n.callee.property) || k(n.callee)
        if (
          id &&
          typeof id === 'string' &&
          id.length > 2 &&
          ![
            'map',
            'forEach',
            'includes',
            'filter',
            'push',
            'require',
            'log',
            'then',
            'catch',
            'get',
            'set',
            'assign',
            'resolve',
            'toString',
          ].includes(id)
        ) {
          add('call', id, line, (caller || stem) + ' → ' + shorten(take(n.callee), 110), [
            'symbol:' + id,
            ...(caller ? ['symbol:' + caller] : []),
          ])
        }
      }
      if (n.type === 'StringLiteral' && /^[a-zA-Z][\w.-]{3,110}$/.test(n.value))
        add('literal', n.value, line, (caller || stem) + ' ' + n.value, caller ? ['symbol:' + caller] : [])
    })
    for (const c of ast.comments || []) {
      for (const t of c.value.matchAll(/@(care\w+)\s+([^\r\n]+)/g)) {
        const links = t[1] === 'careDoc' ? ['file:' + t[2]] : []
        add(
          t[1] === 'careArea' ? 'area' : 'intent',
          t[1] === 'careArea' ? t[2] : t[1],
          c.loc.start.line,
          t[2],
          links,
        )
      }
    }
    if (file.startsWith('backend/')) require('./backend.cjs')(args)
    if (/^(backend|frontend)\//.test(file)) proposed = require('./tags.cjs').inspect(args) ?? src
  }
  if (file.startsWith('frontend/') && (ast || file.endsWith('.css'))) require('./ui.cjs')(args)
  require('./support.cjs')(args)
  if (file.endsWith('.yaml') && file.startsWith('files/sdf/')) {
    add('skill', stem, 1, 'NLP fallback ' + stem, ['service:NLPService'])
    let yaml
    try {
      yaml = require('js-yaml')
    } catch {}
    if (!yaml || !require('js-yaml/package.json').version.startsWith('5.'))
      add('warning', 'parse', 1, 'YAML analysis requires js-yaml 5')
    else
      try {
        yaml.load(src)
      } catch (e) {
        add('warning', 'yaml', (e.mark?.line || 0) + 1, e.reason || 'Invalid YAML')
      }
  }
  return { rows, ...(sync ? { proposed } : {}) }
}
const allowed = new Set(['Invariant', 'Access', 'Why', 'SideEffect', 'Edge', 'Test', 'Pattern'])
function declarations(file, src) {
  const { ast, code, sfc } = parseFile(file, src)
  if (!ast) return []
  const offset = (sfc?.script || sfc?.scriptSetup)?.loc.start.offset || 0
  const rows = []
  walk(ast, (node, parent) => {
    let name = node.key?.name || node.key?.value || node.id?.name
    if (node.type === 'ExportDefaultDeclaration') name = 'default'
    else if (node.type === 'VariableDeclaration' && node.declarations.length === 1)
      name = node.declarations[0].id?.name
    else if (!/Method$|^(FunctionDeclaration|ClassDeclaration|ClassProperty|ObjectProperty)$/.test(node.type))
      return
    if (!name) return
    const wrapper = parent?.type === 'ExportNamedDeclaration' ? parent : node
    const c = wrapper.leadingComments?.at(-1)
    const doc =
      c?.type === 'CommentBlock' && c.value.startsWith('*') && !code.slice(c.end, wrapper.start).trim()
        ? c
        : null
    rows.push({
      name,
      type: node.type,
      start: node.loc.start.line,
      end: node.loc.end.line,
      at: offset + wrapper.start,
      doc,
      offset,
    })
  })
  return rows
}
function notes(file, src, line) {
  if (!/@care/.test(src) || !/\.(?:vue|[cm]?js|ts)$/.test(file)) return []
  const candidates = declarations(file, src)
    .filter((n) => n.doc && n.start <= line && n.end >= line)
    .sort((a, b) => a.end - a.start - (b.end - b.start))
  for (const n of candidates) {
    const found = []
    for (const raw of n.doc.value.split(/\r?\n/)) {
      const m = raw.match(/^\s*\*?\s*@care([A-Za-z]+)[ \t]+(.+?)\s*$/)
      if (!m || !allowed.has(m[1]) || m[2].length > 140 || /[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(m[2]))
        continue
      if (m[1] === 'Test' && !/^[\w.-]+$/.test(m[2])) continue
      found.push(m[1] + ' ' + m[2])
    }
    if (found.length) return [...new Set(found)].slice(0, 3)
  }
  return []
}

module.exports = { extract, walk, words, parseFile, notes, declarations, extractModuleExports }
