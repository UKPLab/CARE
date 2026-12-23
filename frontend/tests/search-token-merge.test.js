/**
 * Several values for one column in the table search bar: a second chip for a column that already
 * has one is merged into it (`=` + `=` → any of, `!=` + `!=` → none of) or replaces it, and the
 * chips read as phrases ("Level is Warning or Error").
 *
 * Run from `frontend`: npm run test:unit
 */
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFileSync} from 'node:fs'
import {canMergeInto, coerceValue, mergeTokens, mergedValues, serializeToken, tokenLabel} from '../src/basic/table/searchTokens.js'

const schema = {
  level: {label: 'Level', type: 'enum', options: ['error', 'warn', 'info']},
  service: {label: 'Service', type: 'text'},
  sessions: {label: 'Sessions', type: 'numeric'},
  timestamp: {label: 'Time', type: 'datetime'},
  assignment: {label: 'Assignment', type: 'enum', operators: ['%'], options: [1, 2, 3]},
  closed: {label: 'Closed', type: 'boolean', operators: ['=']},
}

const chip = (key, operator, value) => ({key, operator, value})

test('= and = become one "any of" chip', () => {
  const merged = mergeTokens(schema, chip('level', '=', 'warn'), chip('level', '=', 'error'))
  assert.deepEqual(merged, chip('level', '%', ['warn', 'error']))
  assert.equal(serializeToken(schema, merged), 'level:%[warn,error]')
})

test('a further value is appended to an "any of" chip, in order', () => {
  const merged = mergeTokens(schema, chip('level', '%', ['warn', 'error']), chip('level', '=', 'info'))
  assert.deepEqual(merged, chip('level', '%', ['warn', 'error', 'info']))
})

test('a value the chip already has changes nothing', () => {
  assert.deepEqual(
    mergeTokens(schema, chip('level', '=', 'warn'), chip('level', '=', 'warn')),
    chip('level', '=', 'warn'),
  )
  assert.deepEqual(
    mergeTokens(schema, chip('level', '%', ['warn', 'error']), chip('level', '=', 'error')),
    chip('level', '%', ['warn', 'error']),
  )
})

test('!= and != become one "none of" chip', () => {
  assert.deepEqual(
    mergeTokens(schema, chip('service', '!=', 'webServer'), chip('service', '!=', 'RPC')),
    chip('service', '!=', ['webServer', 'RPC']),
  )
})

test('empty (null) values merge like any other value', () => {
  // `service:=null` is the one-item list [null].
  assert.deepEqual(
    mergeTokens(schema, chip('service', '=', [null]), chip('service', '=', 'webServer')),
    chip('service', '%', [null, 'webServer']),
  )
})

test('numbers merge to any of', () => {
  assert.deepEqual(
    mergeTokens(schema, chip('sessions', '=', 1), chip('sessions', '=', 3)),
    chip('sessions', '%', [1, 3]),
  )
})

test('chips that cannot be combined are replaced (null)', () => {
  // comparisons: >= then < is not "any of"
  assert.equal(mergeTokens(schema, chip('sessions', '>=', 2), chip('sessions', '<', 5)), null)
  // "contains" text is not a list
  assert.equal(mergeTokens(schema, chip('service', '~', 'web'), chip('service', '~', 'rpc')), null)
  // = and != mean opposite things
  assert.equal(mergeTokens(schema, chip('level', '=', 'warn'), chip('level', '!=', 'error')), null)
  // `=` with a list is "exactly this set", not one value
  assert.equal(mergeTokens(schema, chip('level', '=', ['warn', 'error']), chip('level', '=', 'info')), null)
  // a datetime chip has no "any of"
  assert.equal(
    mergeTokens(schema, chip('timestamp', '>=', '2026-12-01T10:00:00.000Z'), chip('timestamp', '<', '2026-12-02T10:00:00.000Z')),
    null,
  )
  // the column does not allow "any of"
  assert.equal(mergeTokens(schema, chip('closed', '=', true), chip('closed', '=', false)), null)
  // different columns
  assert.equal(mergeTokens(schema, chip('level', '=', 'warn'), chip('service', '=', 'x')), null)
})

test('a column that only allows "any of" merges too', () => {
  assert.deepEqual(
    mergeTokens(schema, chip('assignment', '%', [1]), chip('assignment', '%', [2])),
    chip('assignment', '%', [1, 2]),
  )
})

test('canMergeInto and mergedValues drive the dropdowns', () => {
  assert.equal(canMergeInto(schema, chip('level', '=', 'warn')), true)
  assert.equal(canMergeInto(schema, chip('sessions', '>=', 2)), false)
  assert.equal(canMergeInto(schema, chip('closed', '=', true)), false)
  assert.deepEqual(mergedValues(schema, chip('level', '%', ['warn', 'error'])), ['warn', 'error'])
  assert.deepEqual(mergedValues(schema, chip('sessions', '>=', 2)), [])
})

// ---------- readable chip labels ----------


const en = JSON.parse(readFileSync(new URL('../../utils/modules/i18n/en/common.json', import.meta.url), 'utf8'))
const messages = en.common || en
/** Minimal vue-i18n `t`: dotted key lookup and `{name}` interpolation. */
const t = (key, params = {}) => {
  const text = key.split('.').slice(1).reduce((node, part) => node?.[part], messages)
  if (typeof text !== 'string') return key
  return text.replace(/\{(\w+)\}/g, (_, name) => String(params[name] ?? ''))
}
const labelSchema = {
  level: {label: 'Level', type: 'enum', options: [{value: 'warn', label: 'Warning'}, {value: 'error', label: 'Error'}, {value: 'info', label: 'Info'}]},
  service: {label: 'Service', type: 'text'},
  roles: {label: 'Roles', type: 'text'},
  sessions: {label: 'Sessions', type: 'numeric'},
  createdAt: {label: 'Created', type: 'date'},
  collab: {label: 'Collaborative', type: 'boolean'},
}
const label = (key, operator, value) => tokenLabel(labelSchema, chip(key, operator, value), t, 'en')

test('chip labels read as phrases, without brackets or symbols for lists', () => {
  assert.equal(label('level', '=', 'warn'), 'Level is Warning')
  assert.equal(label('level', '%', ['warn', 'error']), 'Level is Warning or Error')
  assert.equal(label('level', '%', ['warn', 'error', 'info']), 'Level is Warning, Error, or Info')
  assert.equal(label('level', '!=', 'warn'), 'Level is not Warning')
  assert.equal(label('service', '!=', ['webServer', 'RPC']), 'Service is not webServer or RPC')
  assert.equal(label('service', '~', 'web'), 'Service contains web')
  assert.equal(label('roles', '~', ['student', 'tutor']), 'Roles has student and tutor')
  assert.equal(label('roles', '=', ['student', 'tutor']), 'Roles is exactly student and tutor')
  assert.equal(label('collab', '=', true), 'Collaborative is Yes')
})

test('empty values read as "empty"', () => {
  assert.equal(label('service', '=', [null]), 'Service is empty')
  assert.equal(label('service', '!=', [null]), 'Service is not empty')
  assert.equal(label('service', '%', [null, 'webServer']), 'Service is empty or webServer')
})

test('numbers keep the comparison sign, dates use words', () => {
  assert.equal(label('sessions', '>=', 3), 'Sessions ≥ 3')
  assert.equal(label('createdAt', '=', '2026-12-01'), 'Created on 2026-12-01')
  assert.equal(label('createdAt', '>=', '2026-12-01'), 'Created on or after 2026-12-01')
  assert.equal(label('createdAt', '%', ['2026-12-01', '2026-12-03']), 'Created on 2026-12-01 or 2026-12-03')
})

test('"is any of" takes values separated by commas, without brackets', () => {
  const tt = (key) => key
  assert.deepEqual(coerceValue(labelSchema, 'level', 'Warning, Error', tt, '%'), ['warn', 'error'])
  assert.deepEqual(coerceValue(labelSchema, 'service', 'webServer, RPC', tt, '%'), ['webServer', 'RPC'])
  assert.deepEqual(coerceValue(labelSchema, 'service', '[webServer, RPC]', tt, '%'), ['webServer', 'RPC'])
  assert.equal(coerceValue(labelSchema, 'service', 'webServer', tt, '%'), 'webServer')
  // other operators keep a comma as part of the text
  assert.equal(coerceValue(labelSchema, 'service', 'a, b', tt, '~'), 'a, b')
})
