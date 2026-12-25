'use strict'
const fs = require('node:fs')
const { resolveFile } = require('../cli/ranges.cjs')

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

module.exports = { searchFiles }
