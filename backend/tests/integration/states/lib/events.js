"use strict";
/**
 * Event names inside run labels, and their keys for the approved files.
 *   "recorderDelete (with traceIds = true) [after recorderStart]" -> events recorderDelete and recorderStart.
 * Approved files keep only keys (HMAC with STATES_KEY), never event names: which events have an arrow
 * answered "should not exist" must not be readable in the public repository.
 */
const {hashOf} = require("./hash.js");

const baseEventOf = (label) => label.split(" [")[0].split(" (")[0];

/** The events a run label depends on: its own, and the one sent before it in a pair. */
function eventsOf(label) {
    const after = label.match(/\[after ([^\]]+)\]/);
    return after ? [baseEventOf(label), baseEventOf(after[1])] : [baseEventOf(label)];
}

const eventKey = (event) => hashOf(`event|${event}`);
const labelKey = (label) => hashOf(`label|${label}`);
const eventKeysOf = (label) => eventsOf(label).map(eventKey).sort();

/** True if every event the label depends on ran in this (part of the) run. */
const ranAll = (label, ran) => eventsOf(label).every((e) => ran.has(e));
/** The same for stored keys. */
const ranAllKeys = (keys, ranKeys) => Array.isArray(keys) && keys.every((k) => ranKeys.has(k));

module.exports = {baseEventOf, eventsOf, eventKey, labelKey, eventKeysOf, ranAll, ranAllKeys};
