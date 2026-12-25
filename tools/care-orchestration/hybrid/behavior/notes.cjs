'use strict'
const fs = require('node:fs'),
  path = require('node:path')
const { parseFile, walk } = require('../../reviewed/extract.cjs')
const { hash } = require('../indexer.cjs')
const version = hash(fs.readFileSync(__filename))
const allowed = new Set(['Invariant', 'Why', 'SideEffect', 'Edge', 'Test', 'Pattern'])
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
function annotate(file, src, name, tags) {
  const matches = declarations(file, src).filter(
    (n) => n.name === name && /Method$|^FunctionDeclaration$|^ExportDefaultDeclaration$/.test(n.type),
  )
  if (matches.length !== 1) throw Error('Missing or ambiguous ' + file + ' ' + name)
  const { at, doc, offset } = matches[0]
  if (doc && tags.every((t) => doc.value.includes(t))) return src
  if (doc && /@care/.test(doc.value)) throw Error('Review existing tags in ' + file)
  const indent = src.slice(src.lastIndexOf('\n', at - 1) + 1, at).match(/^\s*/)[0]
  const nl = src.includes('\r\n') ? '\r\n' : '\n'
  const lines = tags.map((t) => indent + ' * ' + t + nl).join('')
  if (!doc) return src.slice(0, at) + '/**' + nl + lines + indent + ' */' + nl + indent + src.slice(at)
  const end = offset + doc.end - 2
  return src.slice(0, end).trimEnd() + nl + lines + indent + src.slice(end)
}
function attach(db, root, raw, budget = 900, seen = '') {
  if (!raw.startsWith('CARE ')) return raw
  const [hdr, ...locations] = raw.split('\n'),
    [_, old, route] = hdr.split(' ')
  const receipt = hash(JSON.stringify([version, old, budget])).slice(0, 24)
  if (receipt === seen) return 'Unchanged. Reuse CARE ' + receipt
  let output = ['CARE ' + receipt + ' ' + route, ...locations].join('\n')
  const used = new Set()
  for (const loc of locations) {
    const match = loc.match(/^(.+?):(\d+)(?: |$)/)
    if (!match) continue
    const file = match[1]
    if (!/\.(?:vue|[cm]?js|ts)$/.test(file)) continue
    try {
      const info = db.prepare('select digest from files where file=?').get(file)
      if (!info) continue
      const target = fs.realpathSync(path.resolve(root, file)),
        relative = path.relative(root, target)
      if (path.isAbsolute(relative) || relative.startsWith('..')) continue
      const src = fs.readFileSync(target, 'utf8')
      if (hash(src) !== info.digest) continue
      for (const txt of notes(file, src, +match[2])) {
        const line = '\nDoc ' + path.basename(file) + ':' + match[2] + ' ' + txt
        if (used.size < 3 && !used.has(txt) && output.length + line.length <= budget) {
          output += line
          used.add(txt)
        }
      }
    } catch {
      /* A malformed or unavailable optional note cannot block source retrieval. */
    }
  }
  return output
}
module.exports = { annotate, notes, attach, declarations, version }
