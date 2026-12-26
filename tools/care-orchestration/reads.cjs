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
      require('./indexer.cjs').atomic(g.state, JSON.stringify(merge([...g.seen, ...g.sent])))
    }
  return out.join('\n')
}
function read(db, root, keys, opts) {
  if (keys.length === 1 && !range.test(keys[0])) {
    const source = excerpt(db, root, keys[0], opts)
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

// A filename is a shortcut only when it identifies a single indexed file.
function sourcePath(db, key) {
  if (
    !key ||
    key.includes('\\') ||
    key.split('/').some((s) => !s || s === '.' || s === '..') ||
    key.startsWith('patterns/')
  )
    throw Error('Use an indexed source path')
  if (db.prepare('select 1 from files where file=?').get(key)) return key
  const paths = db
    .prepare(
      "select file from files where substr(file,-length(?))=? and file not like 'patterns/%' order by file limit 4",
    )
    .all('/' + key, '/' + key)
  if (!paths.length) throw Error('Unknown file ' + key)
  if (paths.length > 1)
    throw Error('Ambiguous file. Specify a longer path. ' + paths.map((r) => r.file).join(', '))
  return paths[0].file
}
function batched(keys, db) {
  if (keys.length > 1 || /^.+\.[\w]+:[^0-9]/.test(keys[0]) || /^[^/:]+\.[\w]+:\d/.test(keys[0])) return true
  if (db && /^.+\.[\w]+:\d/.test(keys[0])) {
    const f = keys[0].slice(0, keys[0].lastIndexOf(':'))
    if (!db.prepare('select 1 from files where file=?').get(f)) return true
  }
  return false
}
function collect(db, root, key, loaded) {
  // Accept common LLM typo `file:start:end` cleanly as `file:start-end`.
  const normalized = key.replace(/^([^:\r\n]+):([1-9]\d*):([1-9]\d*)$/, '$1:$2-$3')
  const parts = normalized.match(/^([^:\r\n]+):([^:\r\n]+)$/)
  if (!parts) throw Error('Use file:line-line, file:template|script|style|all, or file:word+word')
  const file = sourcePath(db, parts[1]),
    selector = parts[2]
  if (!loaded.has(file)) loaded.set(file, fs.readFileSync(resolveFile(db, root, file), 'utf8'))
  const lines = loaded.get(file).split(/\r?\n/)
  const m = selector.match(/^([1-9]\d*)(?:-([1-9]\d*))?$/)
  if (m) {
    const n = +m[1],
      end = m[2] ? +m[2] : Math.min(n + 12, lines.length)
    if (n > end || end > lines.length)
      throw Error(
        'Invalid source range ' +
          key +
          ' (last line ' +
          lines.length +
          '; use ' +
          parts[1] +
          ':1-' +
          lines.length +
          ' or ' +
          parts[1] +
          ':all)',
      )
    return { ranges: [file + ':' + n + '-' + end], missing: [] }
  }
  if (selector === 'all') {
    return { ranges: [file + ':1-' + lines.length], missing: [] }
  }
  const terms = selector.split('+').map((s) => s.trim())
  if (terms.length > 8 || terms.some((s) => !s || s.length > 100 || /^\d/.test(s)))
    throw Error('Use up to eight literal terms per file')
  const spans = [],
    found = new Set(),
    missingNotes = []
  const symStmt = db.prepare(
    'select line,ref,txt from fact where file=? and ref=? COLLATE BINARY order by line limit 4',
  )
  const literalTerms = []
  let sfcBlocks
  const getSfcBlocks = () => {
    if (sfcBlocks !== undefined) return sfcBlocks
    sfcBlocks = null
    if (!file.endsWith('.vue')) return null
    try {
      const { descriptor: d, errors } = require('@vue/compiler-sfc').parse(loaded.get(file), {
        filename: file,
      })
      if (!errors.length) {
        const scripts = [d.script, d.scriptSetup]
          .filter((b) => b?.loc)
          .map((b) => [b.loc.start.line, b.loc.end.line])
        sfcBlocks = {
          template: d.template?.loc ? [[d.template.loc.start.line, d.template.loc.end.line]] : [],
          script: scripts,
          style: (d.styles || []).filter((s) => s?.loc).map((s) => [s.loc.start.line, s.loc.end.line]),
        }
      }
    } catch {}
    return sfcBlocks
  }
  for (const raw of terms) {
    const lower = raw.toLowerCase()
    if (file.endsWith('.vue') && (lower === 'template' || lower === 'script' || lower === 'style')) {
      const allBlocks = getSfcBlocks()
      const blocks = allBlocks?.[lower]
      if (blocks?.length) {
        for (const [a, b] of blocks) spans.push([a, Math.min(lines.length, b)])
        found.add(lower)
      } else {
        found.add(lower)
        missingNotes.push('No <' + lower + '> block in ' + parts[1])
      }
      continue
    }
    // If term matches an exact-case indexed symbol with Lstart-end in this file, return its complete method span (let readRanges paginate if >220L)!
    if (/^[a-zA-Z_$][\w$]{0,64}$/.test(raw)) {
      const symHits = symStmt.all(file, 'symbol:' + raw)
      let resolved = false
      for (const h of symHits) {
        const sm = h.txt.match(/\bL(\d+)-(\d+)/)
        if (sm) {
          const a = Number(sm[1]),
            b = Math.min(lines.length, Number(sm[2]))
          if (a >= 1 && b >= a) {
            spans.push([a, b])
            found.add(lower)
            resolved = true
          }
        }
      }
      if (resolved) continue
    }
    literalTerms.push(lower)
  }
  if (literalTerms.length) {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].toLowerCase()
      const matches = literalTerms.filter((t) => line.includes(t))
      if (!matches.length) continue
      matches.forEach((t) => found.add(t))
      spans.push([Math.max(1, i), Math.min(lines.length, i + 3)])
    }
  }
  return {
    ranges: merge(spans).map(([a, b]) => file + ':' + a + '-' + b),
    missing: terms
      .map((t) => t.toLowerCase())
      .filter((t) => !found.has(t))
      .map((t) => parts[1] + ':' + t),
    notes: missingNotes,
  }
}
function readSelected(db, root, keys, opts = {}) {
  if (!keys.length || keys.length > 32) throw Error('Request 1 to 32 sources')
  const ranges = [],
    warnings = [],
    loaded = new Map()
  for (const key of keys) {
    try {
      const x = collect(db, root, key, loaded)
      ranges.push(...x.ranges)
      if (x.notes?.length) warnings.push(...x.notes)
      if (x.missing.length) warnings.push('No match for ' + x.missing.join(', '))
    } catch (e) {
      if (keys.length === 1 || !/^Invalid source range |^Unknown file |^Ambiguous file\./.test(e.message))
        throw e
      warnings.push(e.message)
    }
  }
  if (ranges.length > 32) warnings.push('Over 32 spans. Narrow the terms.')
  const note = warnings.slice(0, 3).join(' · ') + (warnings.length > 3 ? ' …' : '')
  if (!ranges.length) {
    if (warnings.some((w) => !w.startsWith('No match for ') && !w.startsWith('No <'))) throw Error(note)
    return note
  }
  const lines = (opts.lines ?? 80) - (note ? 1 : 0),
    chars = (opts.chars ?? 5000) - (note ? note.length + 1 : 0)
  if (lines < 2 || chars < 32) return 'Increase --lines or --chars for source and unmatched terms.'
  return [note, readRanges(db, root, ranges.slice(0, 32), { ...opts, lines, chars }, loaded)]
    .filter(Boolean)
    .join('\n')
}

// Pure Node.js cross-platform linear-time search across indexed CARE files.
// Supports single literal or pipe-separated OR terms ("foo|bar") with guaranteed O(n) execution (no ReDoS).
function searchFiles(
  db,
  root,
  pattern,
  { prefix = '', caseSensitive = false, lines = 35, chars = 3200 } = {},
) {
  const query = String(pattern || '').trim()
  if (!query) throw Error('Provide a search pattern')
  if (query.length > 200) throw Error('Search pattern too long (max 200 chars)')

  const normPrefix = String(prefix || '')
    .replaceAll('\\', '/')
    .replace(/^\/+|\/+$/g, '')
  if (normPrefix.split('/').some((s) => s === '..')) throw Error('Invalid path prefix')

  const rawParts = query
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean)
  if (!rawParts.length || rawParts.length > 12) throw Error('Use 1 to 12 pipe-separated search terms')
  const needles = caseSensitive ? rawParts : rawParts.map((s) => s.toLowerCase())
  const matcher = caseSensitive
    ? (line) => needles.some((n) => line.includes(n))
    : (line) => {
        const lc = line.toLowerCase()
        return needles.some((n) => lc.includes(n))
      }

  const allFiles = db.prepare("select file from files where file not like 'patterns/%' order by file").all()
  // Strictly scope to exact file or directory prefix (no arbitrary substring match).
  const files = normPrefix
    ? allFiles.filter((r) => r.file === normPrefix || r.file.startsWith(normPrefix + '/'))
    : allFiles

  const out = []
  let totalMatches = 0
  let totalFiles = 0
  let usedChars = 0
  const maxLines = Math.max(3, Math.min(100, Math.trunc(lines) || 35))
  const maxChars = Math.max(120, Math.min(8192, Math.trunc(chars) || 3200))
  const reserve = 36

  for (const { file } of files) {
    let src
    try {
      src = fs.readFileSync(resolveFile(db, root, file), 'utf8')
    } catch {
      continue
    }
    const rawLines = src.split(/\r?\n/)
    let fileHits = 0
    for (let i = 0; i < rawLines.length; i++) {
      if (!matcher(rawLines[i])) continue
      totalMatches++
      fileHits++
      if (fileHits === 1) totalFiles++
      if (out.length < maxLines - 1) {
        const snippet = rawLines[i].trim().slice(0, 140)
        const entry = `${file}:${i + 1}: ${snippet}`
        if (usedChars + entry.length + 1 <= maxChars - reserve) {
          out.push(entry)
          usedChars += entry.length + 1
        }
      }
    }
  }

  if (!totalMatches) {
    return `No matches for ${JSON.stringify(query)}${normPrefix ? ' under ' + normPrefix : ''}.`
  }
  const omitted = totalMatches - out.length
  if (omitted > 0) {
    out.push(
      `… ${omitted} more match${omitted === 1 ? '' : 'es'} across ${totalFiles} file${totalFiles === 1 ? '' : 's'}`,
    )
  }
  return out.join('\n')
}


function limits(options = {}, lines = 3, chars = 270) {
  return {
    lines: Math.max(1, Math.min(250, Math.trunc(+options.lines) || lines)),
    chars: Math.max(64, Math.min(14000, Math.trunc(+options.chars) || chars)),
  }
}
function fit(text, { lines, chars }) {
  const all = text.trimEnd().split(/\r?\n/)
  if (all.length <= lines && text.length <= chars) return text
  const result = all.slice(0, lines).join('\n')
  return result.slice(0, chars - 1).trimEnd() + '…'
}
function excerpt(db, root, key, options = {}) {
  const { lines, chars } = limits(options, 16, 1300)
  const m = key.match(/^(.+):([1-9]\d*)(?:-([1-9]\d*))?$/)
  let file, start, end
  if (m) {
    file = m[1]
    start = +m[2]
    end = +m[3] || 0
  } else {
    const name = key.replace(/^symbol:/, '')
    const rows = db
      .prepare('select file,line from fact where ref=? order by file,line limit 8')
      .all('symbol:' + name)
    if (rows.length !== 1)
      return rows.length
        ? fit('Select file:line\n' + rows.map((t) => t.file + ':' + t.line).join('\n'), { lines, chars })
        : 'No exact symbol. Use issue or a file:line.'
    ;({ file, line: start } = rows[0])
  }
  const src = fs.readFileSync(resolveFile(db, root, file), 'utf8'),
    all = src.split(/\r?\n/)
  if (start > all.length || (end && end < start)) throw Error('Invalid source range')
  if (!end && /\.(vue|[cm]?js|ts)$/.test(file)) {
    try {
      const fn = require('./extract.cjs').declarations(file, src)
        .filter(
          (n) =>
            n.start <= start &&
            n.end >= start &&
            /Method$|FunctionDeclaration|VariableDeclaration/.test(n.type),
        )
        .sort((a, b) => a.end - a.start - (b.end - b.start))[0]
      if (fn && start === fn.start) end = fn.end
    } catch {}
  }
  end = Math.min(end || start + Math.max(0, lines - 2), all.length)
  if (options.until) end = Math.min(end, +options.until)
  const header = file + ':' + start + '-' + end
  if (lines === 1) return fit(start + ' ' + all[start - 1], { lines, chars })
  const out = [header]
  for (let i = start; i <= end; i++) {
    const line = i + ' ' + all[i - 1]
    const room = chars - out.join('\n').length - 1
    const next = i < end ? '\n… next ' + (i + 1) + '-' + end : ''
    if (i > start && ((out.length === lines - 1 && i < end) || line.length + next.length > room)) {
      out.push('… next ' + i + '-' + end)
      break
    }
    if (line.length + next.length > room) {
      const tail = lines > 2 ? next : ''
      out.push(line.slice(0, Math.max(0, room - tail.length - 1)) + '…' + tail)
      break
    }
    out.push(line)
  }
  return fit(out.join('\n'), { lines, chars })
}
module.exports = { hash, rangeBudget, merge, remaining, readRanges, read, resolveFile, readSelected, sourcePath, batched, searchFiles, excerpt, limits, fit }
