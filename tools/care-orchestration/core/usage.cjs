'use strict'
const fs = require('node:fs')
function summarize(rows, rates) {
  if (!rows.length) throw Error('Missing provider usage')
  const seen = new Set(),
    totals = { requests: rows.length, input: 0, cached: 0, output: 0, reasoning: 0 }
  for (const row of rows) {
    if (typeof row.id !== 'string' || !row.id.trim() || seen.has(row.id))
      throw Error('Missing or duplicate request id')
    seen.add(row.id)
    for (const k of ['input', 'cached', 'output', 'reasoning']) {
      const v = row[k]
      if (v == null && ['cached', 'reasoning'].includes(k)) {
        totals[k] = null
        continue
      }
      if (!Number.isSafeInteger(v) || v < 0) throw Error('Invalid ' + k)
      if (totals[k] !== null) totals[k] += v
    }
    if (row.cached > row.input || row.reasoning > row.output)
      throw Error('Breakdown larger than inclusive total')
  }
  totals.uncached = totals.cached === null ? null : totals.input - totals.cached
  totals.nonReasoningOutput = totals.reasoning === null ? null : totals.output - totals.reasoning
  if (rates !== undefined) {
    if (typeof rates !== 'string' || !/^(\d+(\.\d+)?,){2}\d+(\.\d+)?$/.test(rates))
      throw Error('Expected --rate=uncached,cached,output per million')
    const [u, c, o] = rates.split(',').map(Number)
    if (![u, c, o].every(Number.isFinite)) throw Error('Non-finite rate')
    totals.estimatedCost =
      totals.cached === null ? null : (totals.uncached * u + totals.cached * c + totals.output * o) / 1e6
  }
  return totals
}
function main(args, opts) {
  if (args.length !== 1) throw Error('Provide one local JSONL file with per-request usage')
  const rows = fs
    .readFileSync(args[0], 'utf8')
    .split(/\r?\n/)
    .filter((s) => s.trim())
    .map((s) => JSON.parse(s))
  console.log(JSON.stringify(summarize(rows, opts.rate)))
  return 0
}
module.exports = { summarize, main }
