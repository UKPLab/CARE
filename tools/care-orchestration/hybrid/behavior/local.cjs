'use strict'
const fs = require('node:fs'),
  path = require('node:path')
const { notes, attach, version } = require('./notes.cjs')
const { hash } = require('../indexer.cjs')
const build = hash(fs.readFileSync(__filename))
function enrich(db, root, raw, budget, seen) {
  if (!raw.startsWith('CARE ')) return raw
  const tagged = attach(db, root, raw, budget)
  const [hdr, ...rest] = tagged.split('\n'),
    [_, old, route] = hdr.split(' ')
  const locations = rest.filter((l) => !l.startsWith('Doc '))
  const extras = new Set(rest.filter((l) => l.startsWith('Doc ')))
  for (const loc of locations) {
    const m = loc.match(/^(.+?):(\d+)(?: (.+))?$/)
    if (!m) continue
    const [, file, num, ref] = m
    let line = +num
    // Registration facts reference a separate handler. Resolve by file AND registration line.
    const handler =
      ref?.startsWith('event:') &&
      db
        .prepare('select txt from fact where file=? and line=? and ref=?')
        .get(file, line, ref)
        ?.txt.match(/\bhandler \S+ L(\d+)-/)
    if (handler) line = Number(handler[1])
    if (!handler) continue
    try {
      const info = db.prepare('select digest from files where file=?').get(file)
      const real = fs.realpathSync(path.resolve(root, file)),
        relative = path.relative(root, real)
      if (!info || relative.startsWith('..') || path.isAbsolute(relative)) continue
      const src = fs.readFileSync(real, 'utf8')
      if (hash(src) !== info.digest) continue
      const entries = notes(file, src, line)
      for (const txt of entries) extras.add('Doc ' + path.basename(file) + ':' + line + ' ' + txt)
    } catch {
      /* Ignore unavailable optional context. */
    }
  }
  const body = [...locations]
  for (const extra of extras) {
    if (body.length >= locations.length + 3) break
    if ([hdr, ...body, extra].join('\n').length <= budget) body.push(extra)
  }
  const receipt = hash(JSON.stringify([old, build, version, body])).slice(0, 24)
  if (receipt === seen) return 'Unchanged. Reuse CARE ' + receipt
  return ['CARE ' + receipt + ' ' + route, ...body].join('\n')
}
module.exports = { enrich }
