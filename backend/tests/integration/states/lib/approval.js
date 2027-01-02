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
 *   Saved as {event, hash}: event names are public anyway.
 */
const ANSWERS = new Set(["allowed", "should not exist", "not sure"]);
const eventOf = (key) => key.split(" | ")[0];

const baseEventOf = (label) => label.split(" [")[0].split(" (")[0];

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
    if (errors.length) return {errors};

    const priorAnswers = new Map((prior?.arrows ?? []).map((a) => [a.hash, a.answer]));
    const answered = new Set([...Object.keys(answers).map((id) => byId.get(id).event), ...acceptRefusals]);
    const now = d.refusals.map((r) => ({event: eventOf(r.key), hash: r.hash}));
    const refusals = prior
        ? [...(prior.refusals ?? []).filter((r) => !answered.has(r.event)), ...now.filter((r) => answered.has(r.event))]
        : now;
    const ran = d.partialEvents ? new Set(d.partialEvents) : null;
    const kept = (x) => ran && x.event !== undefined && !ran.has(baseEventOf(x.event));
    const approved = {
        table: d.table,
        approvedBy: by,
        keyed: d.keyed,
        // A part of the run cannot tell whether the state columns changed: keep the approved ones.
        columns: ran && prior ? prior.columns : d.columns,
        // The event is stored so that a part of the run (STATES_SHARD) can check only its own arrows.
        arrows: [...(prior?.arrows ?? []).filter(kept),
            ...d.arrows.map((a) => ({event: a.event, hash: a.hash, answer: answers[a.id] ?? priorAnswers.get(a.hash) ?? "not sure"}))],
        // Refusals of events nobody answered stay as approved before (also those a part did not run).
        refusals: refusals.sort((x, y) => `${x.event}${x.hash}`.localeCompare(`${y.event}${y.hash}`)),
    };
    const unanswered = d.arrows.filter((a) => !answers[a.id] && !priorAnswers.has(a.hash)).length;
    return {approved, unanswered};
}

module.exports = {merge};
