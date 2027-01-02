"use strict";
/**
 * Merges the developer's answers into the approved diagram. Pure function: unit-tested, used by approve.js.
 *
 * - Answers are given by arrow id (as in results/<table>.md), for some or all arrows.
 * - Answers already approved are kept for arrows that still exist.
 * - Arrows without any answer are saved as "not sure" (open, not failing CI).
 * - Refusals are saved without questions: on the first approval all of them; later only those of the
 *   events the developer answered arrows for. Refusals of other events stay as approved before, so a
 *   refusal that changed there still fails CI (re-approve it with --accept-refusals <event>).
 * - Arrows and refusals are saved with keys of their events and labels (HMAC, lib/events.js), never with
 *   event names: which events have an arrow answered "should not exist" must not be readable.
 */
const ANSWERS = new Set(["allowed", "should not exist", "not sure"]);
const eventOf = (key) => key.split(" | ")[0];

const {eventKeysOf, labelKey, ranAllKeys, eventKey} = require("./events.js");

/**
 * @param {Object} d the current diagram; d.partialEvents set when only some events were run (STATES_ONLY,
 *   STATES_SHARD): then only those events' arrows and refusals are replaced, everything else stays as approved.
 */
function merge(d, answers, prior, by, acceptRefusals = []) {
    const byId = new Map(d.arrows.map((a) => [a.id, a]));
    const errors = [];
    for (const [id, v] of Object.entries(answers)) {
        if (!byId.has(id)) errors.push(`not an arrow of the current results: ${id}`);
        else if (!ANSWERS.has(v)) errors.push(`answer for ${id} must be: allowed, should not exist, not sure`);
    }
    if (prior && prior.keyed !== d.keyed) errors.push("the approved file was made with a different STATES_KEY setting");
    // A part of the run knows only its own events: the first approval of a table needs a full run.
    if (d.partialEvents && !prior) errors.push("the first approval of a table needs a full run (make test-states without STATES_ONLY or SHARD)");
    if (errors.length) return {errors};

    const priorAnswers = new Map((prior?.arrows ?? []).map((a) => [a.hash, a.answer]));
    const answered = new Set([...Object.keys(answers).map((id) => labelKey(byId.get(id).event)), ...acceptRefusals.map(labelKey)]);
    const now = d.refusals.map((r) => ({label: labelKey(eventOf(r.key)), events: eventKeysOf(eventOf(r.key)), hash: r.hash}));
    const refusals = prior
        ? [...(prior.refusals ?? []).filter((r) => !answered.has(r.label)), ...now.filter((r) => answered.has(r.label))]
        : now;
    // After a part of the run, approved arrows whose events did not all run stay as they were.
    const ranKeys = d.partialEvents ? new Set(d.partialEvents.map(eventKey)) : null;
    const kept = (x) => ranKeys && !ranAllKeys(x.events, ranKeys);
    const approved = {
        table: d.table,
        approvedBy: by,
        keyed: d.keyed,
        // A part of the run cannot tell whether the state columns changed: keep the approved ones.
        columns: ranKeys && prior ? prior.columns : d.columns,
        // Event keys are stored so that a part of the run (STATES_SHARD) can check only its own arrows.
        arrows: [...(prior?.arrows ?? []).filter(kept),
            ...d.arrows.map((a) => ({events: eventKeysOf(a.event), hash: a.hash, answer: answers[a.id] ?? priorAnswers.get(a.hash) ?? "not sure"}))]
            .sort((x, y) => x.hash.localeCompare(y.hash)),
        // Refusals of events nobody answered stay as approved before (also those a part did not run).
        refusals: refusals.sort((x, y) => x.hash.localeCompare(y.hash)),
    };
    const unanswered = d.arrows.filter((a) => !answers[a.id] && !priorAnswers.has(a.hash)).length;
    return {approved, unanswered};
}

module.exports = {merge};
