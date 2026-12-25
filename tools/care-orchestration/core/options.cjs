'use strict'
function flags(argv) {
  const stop = argv.indexOf('--'),
    raw = stop < 0 ? argv : argv.slice(0, stop)
  const args = raw.filter((t) => !t.startsWith('--')).concat(stop < 0 ? [] : argv.slice(stop + 1))
  const opts = {}
  for (const t of raw.filter((t) => t.startsWith('--'))) {
    const [, k, v] = t.match(/^--([\w-]+)(?:=(.*))?$/) || []
    if (
      !k ||
      ![
        'root',
        'lines',
        'chars',
        'tokens',
        'offset',
        'session',
        'seen',
        'next',
        'receipt',
        'more',
        'compact',
        'case',
        'notes',
        'log',
        'strict',
        'refresh',
        'json',
        'rate',
        'out',
        'offline',
        'numbered',
        'help',
        'all',
        'with',
        'base',
        'head',
        'md',
        'markdown',
      ].includes(k)
    )
      throw Error('Unknown option ' + t)
    opts[k] = v ?? true
  }
  return { args, opts }
}
module.exports = { flags }
