/** Regression checks for client-side filtering in the pagination range (#573). */
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'

const source = readFileSync(new URL('../../src/basic/table/Pagination.vue', import.meta.url), 'utf8')
const script = source.match(/<script>([\s\S]*?)<\/script>/)[1]
    .replace(/^import .*$/gm, '').replace('export default', 'return')
const Pagination = new Function('LoadIcon', script)({})
const rangeText = overrides => Pagination.computed.rangeText.call({
    totalItems: 36,
    filteredItems: null,
    currentPage: 1,
    itemsPerPageSelect: 10,
    windowFirst: 0,
    windowLast: 0,
    $t: (_key, {start, end, total}) => `${start}-${end} of ${total}`,
    ...overrides,
})

test('the filtered row count limits the end while preserving the overall total', () => {
    assert.equal(rangeText({filteredItems: 2}), '1-2 of 36')
    assert.equal(rangeText({currentPage: 2, filteredItems: 12}), '11-12 of 36')
})

test('an empty filter displays a zero range', () => {
    assert.equal(rangeText({filteredItems: 0}), '0-0 of 36')
})

test('all mode uses the filtered count and retains server-side window behavior', () => {
    assert.equal(rangeText({itemsPerPageSelect: 0, filteredItems: 2}), '1-2 of 36')
    assert.equal(rangeText({itemsPerPageSelect: 0, windowFirst: 31, windowLast: 40}), '31-36 of 36')
})

test('pagination without a filter or with a server-side total is unchanged', () => {
    assert.equal(rangeText({}), '1-10 of 36')
    assert.equal(rangeText({currentPage: 4}), '31-36 of 36')
    assert.equal(rangeText({totalItems: 0}), '')
})
