'use strict'
const fs = require('node:fs'),
  path = require('node:path')
const hash = (x) => require('node:crypto').createHash('sha256').update(x).digest('hex')
function resolveFile(db, root, file) {
  if (!file || file.startsWith('patterns/') || !db.prepare('select 1 from files where file=?').get(file))
    throw Error('Use an indexed source path')
  let target = root
  for (const part of file.split('/')) {
    if (!part || part === '.' || part === '..' || /[\\:\x00-\x1f]/.test(part))
      throw Error('Invalid source path')
    target = path.join(target, part)
    if (fs.lstatSync(target).isSymbolicLink()) throw Error('Use a regular source path')
  }
  const real = fs.realpathSync(target),
    rel = path.relative(root, real)
  if (path.isAbsolute(rel) || rel.startsWith('..') || !fs.statSync(real).isFile())
    throw Error('Outside source checkout')
  return real
}
const range = /^(.+):([1-9]\d*)-([1-9]\d*)$/
// Honor explicitly requested bounded ranges up to 220 lines in one read so
// agents never suffer multi-turn truncation loops on normal components/batches.
function rangeBudget(db, keys) {
  if (keys.length > 1) return [220, 12000]
  const m = keys[0]?.match(range)
  if (m) {
    const count = Number(m[3]) - Number(m[2]) + 1
    if (count >= 16 && count <= 220) return [count + 1, Math.min(12000, Math.max(2900, count * 85))]
    if (count > 220) return [220, 12000]
  }
  return [16, 1300]
}
function merge(spans) {
  const out = []
  for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) {
    const last = out.at(-1)
    if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b)
    else out.push([a, b])
  }
  return out
}
function remaining(spans, seen) {
  const result = []
  for (let [a, b] of merge(spans)) {
    for (const [left, right] of seen) {
      if (left > b) break
      if (right < a) continue
      if (a < left) result.push([a, left - 1])
      a = right + 1
      if (a > b) break
    }
    if (a <= b) result.push([a, b])
  }
  return result
}
function load(file) {
  try {
    const spans = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (
      Array.isArray(spans) &&
      spans.every(
        (x) =>
          Array.isArray(x) && x.length === 2 && x.every(Number.isSafeInteger) && x[0] > 0 && x[1] >= x[0],
      )
    )
      return merge(spans)
  } catch {}
  return []
}
// Suppress only lines previously delivered in this named conversation on the same content.
function readRanges(
  db,
  root,
  keys,
  { lines = 16, chars = 1300, session, id, dir, refresh = false } = {},
  sources,
) {
  if (!keys.length || keys.length > 32) throw Error('Use 1 to 32 source ranges')
  const groups = new Map()
  for (const key of keys) {
    const m = key.match(range)
    if (!m) throw Error('Use path:first-last for each range')
    const [, file, a, b] = m
    let group = groups.get(file)
    if (!group) {
      const src = sources?.get(file) ?? fs.readFileSync(resolveFile(db, root, file), 'utf8')
      const state = session
        ? path.join(dir, 'coverage', hash(JSON.stringify([id, session, file, hash(src)])))
        : null
      group = { raw: src.split(/\r?\n/), spans: [], state, seen: state ? load(state) : [], sent: [] }
      groups.set(file, group)
    }
    if (+a > +b || +b > group.raw.length) throw Error('Invalid source range ' + key)
    group.spans.push([+a, +b])
  }
  const chunks = []
  for (const [file, g] of groups) {
    for (const [a, b] of remaining(g.spans, refresh ? [] : g.seen)) chunks.push({ file, g, a, b })
  }
  if (!chunks.length) return 'Already shown. Use --refresh to repeat.'
  const out = []
  for (const [i, { file, g, a, b }] of chunks.entries()) {
    // Bound allocation even for huge requests. Never mark omitted source as delivered.
    let end = Math.min(b, a + lines - out.length - 2)
    let done = false
    for (; end >= a; end--) {
      const next =
        end < b ? file + ':' + (end + 1) + '-' + b : i + 1 < chunks.length ? 'remaining ranges' : null
      const part = [file + ':' + a + '-' + end, ...g.raw.slice(a - 1, end)]
      const tail = next ? ['… more: ' + next] : []
      if (
        out.length + part.length + tail.length > lines ||
        [...out, ...part, ...tail].join('\n').length > chars
      )
        continue
      out.push(...part)
      g.sent.push([a, end])
      done = true
      if (end < b) {
        out.push(...tail)
        break
      }
      break
    }
    if (!done) {
      if (!out.length) return 'Increase --lines or --chars for a complete source line.'
      out.push('… more: remaining ranges')
      break
    }
    if (end < b) break
  }
  for (const g of groups.values())
    if (g.state && g.sent.length) {
      fs.mkdirSync(path.dirname(g.state), { recursive: true })
      require('../hybrid/indexer.cjs').atomic(g.state, JSON.stringify(merge([...g.seen, ...g.sent])))
    }
  return out.join('\n')
}
function read(db, root, keys, opts) {
  if (keys.length === 1 && !range.test(keys[0])) {
    const source = require('../core/compact.cjs').excerpt(db, root, keys[0], opts)
    const [header, ...body] = source.split('\n'),
      m = header.match(range)
    if (m && /^… next \d+-\d+$/.test(body.at(-1))) return readRanges(db, root, [header], opts)
    if (
      !m ||
      body.length !== +m[3] - +m[2] + 1 ||
      body.some((s, i) => !s.startsWith(+m[2] + i + ' ') || s.endsWith('…'))
    )
      return source
    if (!opts.session) return [header, ...body.map((s) => s.slice(s.indexOf(' ') + 1))].join('\n')
    keys = [header]
  }
  return readRanges(db, root, keys, opts)
}
module.exports = { hash, rangeBudget, merge, remaining, readRanges, read, resolveFile }
