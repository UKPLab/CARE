"use strict";
/**
 * Writes the changes of one run as text that is the same in every run, so that it can be saved and compared:
 *   study_session (session): end: empty → now
 * Numbers and times differ in every run. So a row number becomes the name that the map gave it, and a time
 * becomes its distance from now.
 */
const TIME = /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/;
const RANDOM = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/i;
const NOISE = new Set(["updatedAt", "createdAt"]);
const HOUR = 60 * 60 * 1000;

const words = (name) => name.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z]+/).filter((w) => w && !["id", "max", "min"].includes(w));

/** All numbers that the map knows: [{value, name}], for example {value: 17, name: "study.stepId"}. */
function knownNumbers(ctx, prefix = "") {
    return Object.entries(ctx ?? {}).flatMap(([k, v]) => {
        const name = prefix ? `${prefix}.${k}` : k;
        if (typeof v === "number") return [{value: v, name}];
        return v && typeof v === "object" && !(v instanceof Date) ? knownNumbers(v, name) : [];
    });
}

function describer({ctx, people, actedAt, rows}) {
    const known = knownNumbers(ctx);
    const created = rows.filter((r) => !r.old);
    /** Name of a row. The field "studySessionId" fits the name "sessionId", because both end with "session". */
    const rowName = (number, field) => {
        const last = words(field).at(-1);
        const person = Object.entries(people).find(([, p]) => p.id === number);
        if (person && /user|creator|owner|author/i.test(field)) return person[0];
        const match = known.find((k) => k.value === number && words(k.name).at(-1) === last);
        if (match) return match.name.replace(/\.?[iI]d$/, "") || last;
        if (created.some((r) => r.id === number && words(r.table).at(-1) === last)) return `the new ${last}`;
        return null;
    };
    const value = (v, field) => {
        if (v === null || v === undefined || v === "") return "empty";
        if (typeof v === "number" && /Id(Max|Min)?$/.test(field)) return rowName(v, field) ?? "a row that the map does not name";
        if (typeof v === "string" && TIME.test(v)) {
            const hours = (new Date(v) - actedAt) / HOUR;
            if (Math.abs(hours) < 0.02) return "now";
            const [amount, unit] = Math.abs(hours) >= 23 ? [Math.round(hours / 24), "days"] : [Math.round(hours * 10) / 10, "hours"];
            return `${amount > 0 ? "+" : ""}${amount} ${unit}`;
        }
        if (field === "hash" || (typeof v === "string" && RANDOM.test(v))) return "a random text";
        return JSON.stringify(v);
    };
    return {rowName, value};
}

/** The text of every changed row. Sorted, so the order of the writes does not matter. */
function describe(rows, facts) {
    const {rowName, value} = describer({...facts, rows});
    return rows.flatMap((r) => {
        const row = r.old ?? r.new;
        const name = typeof r.id === "number" ? rowName(r.id, `${r.table}Id`) : null;
        const fields = Object.keys(row).filter((f) => f !== "id" && !NOISE.has(f));
        if (!r.old) return [`new ${r.table}: ${fields.filter((f) => r.new[f] !== null && r.new[f] !== false).map((f) => `${f} = ${value(r.new[f], f)}`).join(", ")}`];
        if (!r.new) return [`${r.table} (${name ?? "not named in the map"}): removed`];
        return fields.filter((f) => JSON.stringify(r.old[f]) !== JSON.stringify(r.new[f]))
            .map((f) => `${r.table} (${name ?? "not named in the map"}): ${f}: ${value(r.old[f], f)} → ${value(r.new[f], f)}`);
    }).sort();
}

module.exports = {describe};
