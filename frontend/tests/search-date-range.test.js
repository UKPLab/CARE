/**
 * "between" on date chips: a range of calendar days, both ends included, picked or typed like the
 * datetime range; and every date operator has a word in the dropdown, "is any of" included.
 *
 * Run from `frontend`: npm run test:unit
 */
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {DATE_OPERATOR_HINTS, coerceValue, operatorsFor, serializeToken} from '../src/basic/table/searchTokens.js'

const schema = {
  lastLoginAt: {label: 'Last Login', type: 'date'},
  timestamp: {label: 'Time', type: 'datetime'},
}
const t = (key) => key

test('date chips offer between', () => {
  assert.ok(operatorsFor(schema, 'lastLoginAt').includes('..'))
})

test('a date range takes two days in order, the same day included', () => {
  assert.deepEqual(coerceValue(schema, 'lastLoginAt', '[2026-11-01, 2026-12-15]', t, '..'), ['2026-11-01', '2026-12-15'])
  assert.deepEqual(coerceValue(schema, 'lastLoginAt', '[2026-12-01, 2026-12-01]', t, '..'), ['2026-12-01', '2026-12-01'])
  assert.equal(coerceValue(schema, 'lastLoginAt', '[2026-12-15, 2026-11-01]', t, '..'), null)
  assert.equal(coerceValue(schema, 'lastLoginAt', '[2026-12-15]', t, '..'), null)
  assert.equal(serializeToken(schema, {key: 'lastLoginAt', operator: '..', value: ['2026-11-01', '2026-12-15']}), 'lastLoginAt:..[2026-11-01,2026-12-15]')
})

test('a datetime range still needs the end after the start', () => {
  assert.equal(coerceValue(schema, 'timestamp', '[2026-12-01 14:00, 2026-12-01 14:00]', t, '..'), null)
})

test('every date operator has a word in the dropdown', () => {
  for (const operator of [...operatorsFor(schema, 'lastLoginAt'), ...operatorsFor(schema, 'timestamp')]) {
    assert.ok(DATE_OPERATOR_HINTS[operator], `no hint for ${operator}`)
  }
})

test('"Empty" on a date chip reads "is empty"', async () => {
  const {tokenLabel} = await import('../src/basic/table/searchTokens.js')
  const labels = {'common.searchChip.is': '{key} is {value}', 'common.searchChip.empty': 'empty', 'common.searchChip.compare': '{key} {operator} {value}', 'common.searchOp.on': 'on'}
  const tt = (key, params = {}) => (labels[key] || key).replace(/\{(\w+)\}/g, (_, n) => String(params[n] ?? ''))
  assert.equal(tokenLabel(schema, {key: 'lastLoginAt', operator: '=', value: [null]}, tt, 'en'), 'Last Login is empty')
  assert.equal(tokenLabel(schema, {key: 'lastLoginAt', operator: '=', value: '2026-12-01'}, tt, 'en'), 'Last Login on 2026-12-01')
})
