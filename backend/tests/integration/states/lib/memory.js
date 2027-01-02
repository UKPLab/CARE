"use strict";
/**
 * A picture of the state the server keeps in memory, for the state explorer. The explorer runs the server
 * in its own process, so it can look at the server object directly: no read event is needed.
 *
 * For every own field of the server (server.activeRecordings, server.cache, ...), a description of its
 * shape: keys, texts and yes/no values, the size of lists, maps and sets. Numbers are left out (times,
 * counters, timer ids) and objects of a class (sockets, database, services) are named, not opened, so that
 * only data the code keeps changes the picture. Same input, same output.
 */
const MAX_DEPTH = 3;
const MAX_KEYS = 50;

function describe(v, depth) {
    if (v === null || v === undefined) return v === null ? "null" : "undefined";
    const t = typeof v;
    if (t === "string") return v.length > 60 ? `text(${v.length})` : v;
    if (t === "boolean") return v;
    if (t === "number" || t === "bigint") return "#";
    if (t === "function" || t === "symbol") return `(${t})`;
    if (v instanceof Date) return "(date)";
    if (Array.isArray(v)) return depth >= MAX_DEPTH ? `list(${v.length})` : {list: v.length, items: v.slice(0, 5).map((x) => describe(x, depth + 1))};
    if (v instanceof Map) return depth >= MAX_DEPTH ? `map(${v.size})` : {map: v.size, keys: [...v.keys()].slice(0, MAX_KEYS).map(String).sort()};
    if (v instanceof Set) return `set(${v.size})`;
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) return `<${proto?.constructor?.name ?? "object"}>`;
    if (depth >= MAX_DEPTH) return `object(${Object.keys(v).length})`;
    const keys = Object.keys(v).sort();
    const out = {};
    for (const k of keys.slice(0, MAX_KEYS)) out[k] = describe(v[k], depth + 1);
    if (keys.length > MAX_KEYS) out["(more)"] = keys.length - MAX_KEYS;
    return out;
}

/** {field: "<json of its shape>"} for every own field of the server. */
function snapshot(server) {
    const out = {};
    for (const k of Object.keys(server).sort()) out[k] = JSON.stringify(describe(server[k], 0));
    return out;
}

/** Fields whose picture differs between two snapshots. */
const changed = (a, b) => Object.keys({...a, ...b}).filter((k) => a[k] !== b[k]).sort();

module.exports = {snapshot, changed, describe};
