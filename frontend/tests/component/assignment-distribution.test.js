/** Regression checks for the bulk assignment confirmation count (#511). */
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'

const file = readFileSync(new URL('../../src/components/dashboard/study/assignment/DistributionStep.vue', import.meta.url), 'utf8')
const script = file.match(/<script>([\s\S]*?)<\/script>/)[1]
    .replace(/^import .*$/gm, '').replace('export default', 'return')
const Distribution = new Function('BasicForm', script)({})
const count = (mode, values = {}) => Distribution.computed.numberOfReviews.call({
    reviewerSelectionMode: {mode},
    assignmentCount: 0,
    selectedAssignments: [{id: 1}, {id: 2}, {id: 3}],
    roleSelection: {},
    reviewerSelection: {},
    sumOf: Distribution.methods.sumOf,
    ...values,
})

test('session-user mode creates one review per selected session', () => {
    assert.equal(count('session_user'), 3)
    assert.equal(count('session_user', {assignmentCount: 12, selectedAssignments: []}), 12)
    assert.equal(count('session_user', {selectedAssignments: []}), 0)
})

test('role and manual reviewer quotas retain their existing calculations', () => {
    assert.equal(count('role', {roleSelection: {1: 2, 2: 1}}), 9)
    assert.equal(count('reviewer', {reviewerSelection: {1: 2, 2: 1}}), 3)
})
