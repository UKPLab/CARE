/**
 * "Empty" and "Select multiple" in the value menu of the table search bar: which columns and
 * operators offer them, and how a typed list (`warn, error, `) becomes the chip value.
 *
 * Run from `frontend`: npm run test:unit
 */
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {acceptsEmpty, coerceValue, listAcceptsEmpty, listOperatorFor} from '../src/basic/table/searchTokens.js'
import {draftListItems, draftListText} from '../src/basic/table/search/listDraft.js'

const schema = {
  level: {label: 'Level', type: 'enum', options: ['error', 'warn', 'info']},
  service: {label: 'Service', type: 'text'},
  sessions: {label: 'Sessions', type: 'numeric', operators: ['=', '>', '%', '!=']},
  roles: {label: 'Roles', type: 'enum', list: true, operators: ['=', '!=', '~', '%'], options: ['student', 'user']},
  created: {label: 'Created', type: 'date'},
  timestamp: {label: 'Time', type: 'datetime'},
  closed: {label: 'Closed', type: 'boolean'},
}
const t = (key) => key

test('Empty is offered for =, !=, ~ and %, not for comparisons or dates', () => {
  assert.equal(acceptsEmpty(schema, 'level', '='), true)
  assert.equal(acceptsEmpty(schema, 'level', '!='), true)
  assert.equal(acceptsEmpty(schema, 'service', '~'), true)
  assert.equal(acceptsEmpty(schema, 'closed', '='), true)
  assert.equal(acceptsEmpty(schema, 'sessions', '>'), false)
  assert.equal(acceptsEmpty(schema, 'created', '='), false)
  assert.equal(acceptsEmpty(schema, 'timestamp', '>='), false)
  assert.equal(acceptsEmpty(schema, 'unknown', '='), false)
})

test('Empty on a list operator becomes [null]', () => {
  assert.deepEqual(coerceValue(schema, 'level', 'null', t, '='), [null])
  assert.deepEqual(coerceValue(schema, 'service', 'null', t, '!='), [null])
})

test('Select multiple: = on a plain column becomes "is any of"', () => {
  assert.equal(listOperatorFor(schema, 'level', '='), '%')
  assert.equal(listOperatorFor(schema, 'sessions', '='), '%')
  assert.equal(listOperatorFor(schema, 'level', '%'), '%')
  assert.equal(listOperatorFor(schema, 'level', '!='), '!=')
})

test('Select multiple: a multi-value cell keeps = (exactly) and ~ (has all of)', () => {
  assert.equal(listOperatorFor(schema, 'roles', '='), '=')
  assert.equal(listOperatorFor(schema, 'roles', '~'), '~')
})

test('Select multiple is not offered where a list does not fit', () => {
  assert.equal(listOperatorFor(schema, 'service', '~'), null) // text contains
  assert.equal(listOperatorFor(schema, 'sessions', '>'), null)
  assert.equal(listOperatorFor(schema, 'created', '%'), null) // the calendar picks dates
  assert.equal(listOperatorFor(schema, 'timestamp', '>='), null)
  assert.equal(listOperatorFor(schema, 'closed', '='), null) // yes / no
})

test('Empty mixes with values only in "any of" and "none of"', () => {
  assert.equal(listAcceptsEmpty('%'), true)
  assert.equal(listAcceptsEmpty('!='), true)
  assert.equal(listAcceptsEmpty('='), false)
  assert.equal(listAcceptsEmpty('~'), false)
})

test('the list draft splits into finished items and the one being typed', () => {
  assert.deepEqual(draftListItems('warn, err'), {done: ['warn'], current: 'err'})
  assert.deepEqual(draftListItems('warn, error, '), {done: ['warn', 'error'], current: ''})
  assert.deepEqual(draftListItems(''), {done: [], current: ''})
})

test('the list draft becomes [..] text without empty items or brackets typed by hand', () => {
  assert.equal(draftListText('warn, error, '), '[warn, error]')
  assert.equal(draftListText(' warn ,, error ]'), '[warn, error]')
  assert.equal(draftListText('[warn'), '[warn]')
  assert.equal(draftListText(' , '), '')
})

test('a typed list is coerced like a chip value', () => {
  assert.deepEqual(coerceValue(schema, 'level', draftListText('warn, error, '), t, '%'), ['warn', 'error'])
  assert.deepEqual(coerceValue(schema, 'level', draftListText('warn, null'), t, '%'), ['warn', null])
  assert.deepEqual(coerceValue(schema, 'sessions', draftListText('1, 2'), t, '!='), [1, 2])
  // A word in a number list does not fit: the brackets turn red and Enter keeps the list open.
  assert.equal(coerceValue(schema, 'sessions', draftListText('1, x'), t, '%'), null)
  // Empty and values cannot be mixed in "exactly".
  assert.equal(coerceValue(schema, 'roles', draftListText('student, null'), t, '='), null)
})
