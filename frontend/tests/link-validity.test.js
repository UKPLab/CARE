/**
 * Tests for the password setup link expiry helpers (#541).
 * A preset or a picked date must stay within what the backend accepts (1 hour to 180 days from now).
 *
 * Run from `frontend`: npm run test:unit
 */
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {
  DEFAULT_LINK_EXPIRY,
  LINK_VALIDITY_PRESETS,
  MAX_LINK_VALIDITY_HOURS,
  formatExpiryDate,
  isValidLinkExpiry,
  linkExpiryLabel,
  linkExpiryPayload,
  linkValidityLabel,
  presetExpiryDate,
} from '../src/components/dashboard/users/sharelogin/linkValidity.js'

const t = (key, values) => `${key.split('.').pop()}${values ? `:${values.count ?? values.date}` : ''}`
const HOUR = 3600000
const now = new Date(2026, 11, 1, 10, 0).getTime()
const at = (ms) => new Date(now + ms).toISOString()

test('presets are 1 hour, 1, 2, 3, 7, 14 days and 6 months, all accepted by the backend', () => {
  assert.deepEqual(LINK_VALIDITY_PRESETS, [1, 24, 48, 72, 168, 336, 180 * 24])
  assert.equal(MAX_LINK_VALIDITY_HOURS, 180 * 24)
  assert.ok(LINK_VALIDITY_PRESETS.every((hours) => isValidLinkExpiry({hours, expiresAt: null}, now)))
})

test('starts with the 2-day preset, which is one of the buttons, and no picked date', () => {
  assert.deepEqual(DEFAULT_LINK_EXPIRY, {hours: 48, expiresAt: null})
  assert.ok(LINK_VALIDITY_PRESETS.includes(DEFAULT_LINK_EXPIRY.hours))
})

test('a picked date must be 1 hour to 180 days away', () => {
  assert.equal(isValidLinkExpiry({hours: null, expiresAt: at(HOUR)}, now), true)
  assert.equal(isValidLinkExpiry({hours: null, expiresAt: at(180 * 24 * HOUR)}, now), true)
  assert.equal(isValidLinkExpiry({hours: null, expiresAt: at(30 * 60000)}, now), false)
  assert.equal(isValidLinkExpiry({hours: null, expiresAt: at(-HOUR)}, now), false)
  assert.equal(isValidLinkExpiry({hours: null, expiresAt: at(180 * 24 * HOUR + 60000)}, now), false)
})

test('nothing chosen is invalid', () => {
  assert.equal(isValidLinkExpiry({hours: null, expiresAt: null}, now), false)
})

test('a preset ends that many hours from now, to the minute like the picker', () => {
  assert.equal(presetExpiryDate(48, now + 25_000), at(48 * HOUR))
  assert.equal(isValidLinkExpiry({hours: null, expiresAt: presetExpiryDate(MAX_LINK_VALIDITY_HOURS, now)}, now), true)
})

test('sends either the preset hours or the picked date', () => {
  assert.deepEqual(linkExpiryPayload({hours: 48, expiresAt: null}), {expiryHours: 48})
  assert.deepEqual(linkExpiryPayload({hours: null, expiresAt: '2026-12-24T17:30:00.000Z'}), {expiresAt: '2026-12-24T17:30:00.000Z'})
})

test('labels: presets as durations, picked dates as "until yyyy/mm/dd HH:mm"', () => {
  assert.equal(linkValidityLabel(1, t), 'oneHour')
  assert.equal(linkValidityLabel(24, t), 'oneDay')
  assert.equal(linkValidityLabel(48, t), 'days:2')
  assert.equal(linkValidityLabel(180 * 24, t), 'sixMonths')
  assert.equal(formatExpiryDate(new Date(2026, 11, 24, 18, 5)), '2026/12/24 18:05')
  assert.equal(linkExpiryLabel({hours: 72, expiresAt: null}, t), 'days:3')
  assert.equal(linkExpiryLabel({hours: null, expiresAt: new Date(2026, 11, 24, 18, 5).toISOString()}, t), 'untilDate:2026/12/24 18:05')
})
