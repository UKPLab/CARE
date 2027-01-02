/**
 * State explorer. For each table with a seed recipe: puts a row in every candidate state, sends EVERY
 * socket event (not only those the code reading links to the table), as every person in the scene, and
 * records what the real server did: the row, other rows of the table, and every other table. The result
 * is the state diagram of what CARE does today, not of what it should do.
 *
 * Writes results/<table>.json, results/<table>.diagram.json and results/<table>.md (git-ignored).
 * Fails when:
 *   - the server changed something the code reading did not predict (the code reading must be taught), or
 *   - approved/<table>.json exists and the diagram differs from it (someone must answer the new arrows).
 *
 * Run with: make test-states   (only some tables: STATES_TABLES=study_session make test-states)
 */
const fs = require("node:fs");
const path = require("node:path");
const {QueryTypes} = require("sequelize");
const {startCare} = require("../helpers/care.js");
const seeds = require("./seeds.js");
const {plan, baseEvent, shardEvents} = require("./lib/plan.js");
const states = require("./lib/states.js");
const diagram = require("./lib/diagram.js");
const {observe} = require("./lib/observe.js");
const report = require("./lib/report.js");
const memoryOf = require("./lib/memory.js");

const RESULTS = path.join(__dirname, "results");
const APPROVED = path.join(__dirname, "approved");
const REPLY_TIMEOUT_MS = 5000; // the same as in helpers/care.js
const SETTLE_MS = 25; // writes that run after the reply (setImmediate, afterCommit) land in the same run
const QUIET_MS = 300; // after all runs of an event: the change log must be quiet this long ...
const MAX_LATE_MS = 3000; // ... waiting at most this long, for writes that come later
// CI and the nightly run explore the tables listed in seeds.js. Any other table can be explored locally,
// with a recipe made from the schema: STATES_TABLES=recording make test-states.
const tables = (process.env.STATES_TABLES ? process.env.STATES_TABLES.split(",") : seeds.listed()).sort();

const valueOf = (v) => (v === "set" ? new Date() : v === "empty" ? null : v === "yes" ? true : v === "no" ? false : v);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

describe.each(tables)("states of %s", (table) => {
    let care;
    let db;
    let watched; // tables with createdAt and updatedAt, other than the explored one
    const seed = seeds.recipe(table);
    const p = plan(table, seed.tables);
    // STATES_ONLY=<regex>: only the events whose label matches (for trying one event locally; CI runs all).
    if (process.env.STATES_ONLY) {
        p.runs = p.runs.filter((r) => new RegExp(process.env.STATES_ONLY).test(r.label));
        p.notRun = p.notRun.filter((r) => new RegExp(process.env.STATES_ONLY).test(r.event));
    }
    // STATES_SHARD=i/n: this is part i of n (CI runs the parts in parallel). A part checks only the arrows
    // and refusals of its own events; whether the state columns changed is checked by the full run.
    const shard = /^(\d+)\/(\d+)$/.exec(process.env.STATES_SHARD ?? "");
    const shardSet = shard ? shardEvents(p.runs, Number(shard[1]), Number(shard[2])) : null;
    if (shardSet) p.runs = p.runs.filter((r) => shardSet.has(baseEvent(r.label)));
    const partial = Boolean(shardSet || process.env.STATES_ONLY);
    const people = Object.keys(seed.people);
    const stateOf = (row) => {
        const s = {};
        for (const c of p.columns) {
            s[c.column] = c.type === "BOOLEAN" ? (row[c.column] ? "yes" : "no")
                : c.type === "TEXT" ? (row[c.column] == null ? "empty"
                    : c.raw ? (Object.entries(c.raw).find(([name, v]) => name !== "(other value)" && v === row[c.column])?.[0] ?? "(other value)")
                        : c.values.includes(row[c.column]) ? row[c.column] : "(other value)")
                    : (row[c.column] == null ? "empty" : "set");
        }
        return s;
    };
    // Reads go around the model cache: plain SQL.
    const select = (sql, replacements) => db.query(sql, {replacements, type: QueryTypes.SELECT});
    const rowsWhere = (sql, replacements) => select(`SELECT * FROM "${table}" WHERE ${sql} ORDER BY id`, replacements);
    const lastSeq = async () => (await select("SELECT coalesce(max(seq), 0)::bigint AS n FROM states_changes"))[0].n;
    const changesSince = (seq) => select("SELECT tbl, op, row_id FROM states_changes WHERE seq > :seq ORDER BY seq", {seq});
    beforeAll(async () => {
        care = await startCare();
        db = care.models[table].sequelize;
        // A change log filled by database triggers: sees every insert, update and delete, also by raw SQL
        // and in tables without updatedAt. Test database only (make test-states recreates it).
        // "Sessions" (login sessions) is left out: the session store writes it at random moments.
        await db.query(`CREATE TABLE IF NOT EXISTS states_changes (seq bigserial PRIMARY KEY, tbl text, op text, row_id text);
            CREATE OR REPLACE FUNCTION states_log() RETURNS trigger AS $$ BEGIN
              INSERT INTO states_changes (tbl, op, row_id) VALUES (TG_TABLE_NAME, TG_OP,
                CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD)->>'id' ELSE to_jsonb(NEW)->>'id' END);
              RETURN NULL; END $$ LANGUAGE plpgsql;`);
        watched = (await select(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public'
            AND table_type = 'BASE TABLE' AND table_name NOT IN ('states_changes', 'Sessions', 'SequelizeMeta') ORDER BY table_name`)).map((r) => r.t);
        for (const t of watched) {
            await db.query(`DROP TRIGGER IF EXISTS states_log ON "${t}"; CREATE TRIGGER states_log AFTER INSERT OR UPDATE OR DELETE ON "${t}" FOR EACH ROW EXECUTE FUNCTION states_log();`);
        }
    });
    afterAll(() => care?.stop());

    test("every run can be built (checked before anything is sent)", () => {
        // Each table a run's inputs point at is in every scene, or made because the run needs it.
        const broken = p.runs.filter((r) => r.needs.some((t) => !seed.base.includes(t) && !seed.tables.includes(t)));
        expect(broken.map((r) => r.label)).toEqual([]);
        const unreferenced = p.runs.filter((r) => Object.values(r.payload).some((x) => x && [x.row, x.rows, x.field, x.whole, x.table, x.valueFrom]
            .filter(Boolean).some((t) => !seed.base.includes(t) && !r.needs.includes(t))));
        expect([...new Set(unreferenced.map((r) => r.label))]).toEqual([]);
    });

    test("explore every state, event and person", async () => {
        const observations = [];
        // Memory: some state lives only in the server's memory (running recordings, claims). Read events of
        // the socket files that write this table, with no inputs and no writes, are asked before and after
        // every run by an extra admin ("memory watcher"). A changed answer is part of the arrow. A probe whose
        // answer changes with nothing sent in between (timers, clocks) is dropped and listed in the report.
        const watcher = await care.connect(await care.createUser("admin"));
        const volatile = new Set();
        // The server's own memory (server.<field>), looked at directly. Fields that change by themselves
        // (seen while nothing was sent) are dropped, like volatile read events.
        const volatileFields = new Set();
        const probeAll = async () => {
            const out = {};
            for (const e of p.memoryProbes) {
                if (volatile.has(e)) continue;
                try { out[e] = JSON.stringify(await watcher.send(e, {})); } catch { out[e] = "(no reply)"; }
            }
            return out;
        };
        // Fresh people for every event, so that one event cannot change the people for the next one.
        const labels = [...new Set(p.runs.map((r) => r.label))];
        const memoryEvents = []; // events that keep state in memory, with a run and person that succeeded
        // All runs of one event. With `pre`, every run first sends that memory-keeping event (as the person
        // it succeeded with, on the same scene): pairs such as recorderStart, then recorderStop.
        const exploreLabel = async (label, pre = null) => {
            const users = {};
            const clients = {};
            const isHttp = label.startsWith("HTTP ");
            for (const who of people) {
                users[who] = await care.createUser(seed.people[who] || undefined);
                clients[who] = isHttp ? await care.http(users[who]) : await care.connect(users[who]);
            }
            if (p.memoryProbes.length) {
                const a = await probeAll();
                await wait(SETTLE_MS);
                const b = await probeAll();
                for (const e of Object.keys(a)) if (a[e] !== b[e]) volatile.add(e);
            }
            {
                const a = memoryOf.snapshot(care.server);
                await wait(SETTLE_MS);
                for (const f of memoryOf.changed(a, memoryOf.snapshot(care.server))) volatileFields.add(f);
            }
            // One run: a fresh scene, the event sent by `who`, and what the server did.
            const once = async (run, who) => {
                const scene = await seed.make(care.models, users, run.state, run.parent, run.needs);
                const rowOf = (t) => scene.rows[t];
                const explored = scene.rows[table];
                let payload = {};
                const g = run.payload.generic;
                const valueFor = (how) => {
                    if (how.row) return rowOf(how.row)?.id;
                    if (how.rows) return rowOf(how.rows) ? [rowOf(how.rows).id] : [];
                    if (how.field) return rowOf(how.field)?.[how.column];
                    if (how.whole) return rowOf(how.whole);
                    if (how.owner) return how.owner === "list" ? [users[scene.owner[table]].id] : users[scene.owner[table]].id;
                    if (how.socket) {
                        const sid = clients[scene.owner[table]]?.id?.();
                        return how.socket === "list" ? (sid ? [sid] : []) : sid;
                    }
                    if ("value" in how) return how.value;
                    return undefined;
                };
                if (run.payload.http) {
                    const h = run.payload.http;
                    payload = {
                        path: h.path.replace(/:(\w+)/g, (_, k) => encodeURIComponent(String(valueFor(h.params[k])))),
                        body: Object.fromEntries(Object.entries(h.body).map(([k, how]) => [k, valueFor(how)])),
                        query: Object.fromEntries(Object.entries(h.query).map(([k, how]) => [k, valueFor(how)])),
                    };
                } else if (g && g.create) {
                    payload = {table, data: Object.fromEntries(g.parents.map((par) => [par.by, rowOf(par.table).id]))};
                } else if (g) {
                    payload = {table: g.table, data: {id: rowOf(g.table).id, [g.column]: g.valueFrom ? rowOf(g.valueFrom).id : valueOf(states.rawValue(g.table, g.column, g.value))}};
                } else {
                    for (const [input, how] of Object.entries(run.payload)) {
                        const value = valueFor(how);
                        const [head, tail] = input.split(".");
                        if (tail) payload[head] = {...(payload[head] ?? {}), [tail]: value};
                        else payload[head] = value;
                    }
                }
                if (pre) {
                    const pp = {};
                    for (const [input, how] of Object.entries(pre.run.payload)) {
                        const [head, tail] = input.split(".");
                        if (tail) pp[head] = {...(pp[head] ?? {}), [tail]: valueFor(how)};
                        else pp[head] = valueFor(how);
                    }
                    try { await clients[pre.who].send(pre.run.event, pp); } catch { /* its own runs report it */ }
                    await wait(SETTLE_MS);
                }
                // A fresh login per HTTP run (a route such as /auth/logout ends the login it is sent with),
                // made before the change log is read, so that the login's own writes are not counted.
                if (run.payload.http) { clients[who] = await care.http(users[who]); await wait(SETTLE_MS); }
                const before = explored ? (await rowsWhere("id = :id", {id: explored.id}))[0] : null;
                const seq = await lastSeq();
                const memBefore = p.memoryProbes.length ? await probeAll() : {};
                const serverBefore = memoryOf.snapshot(care.server);
                // Everything the server pushes to any of the people during this run.
                const recorders = isHttp ? {} : Object.fromEntries(people.map((x) => [x, clients[x].record()]));
                let reply;
                try {
                    if (run.payload.http) {
                        const res = await clients[who][run.payload.http.method.toLowerCase()](payload.path).query(payload.query).send(payload.body).timeout(REPLY_TIMEOUT_MS);
                        reply = res.status < 400 ? {success: true, data: res.body} : {success: false, key: `HTTP ${res.status}${typeof res.body?.message === "string" ? ` ${res.body.message}` : ""}`, data: res.body};
                        if (res.status >= 500) reply.key = "errors.server.unexpectedError";
                    } else {
                        reply = await clients[who].send(run.event, payload);
                    }
                    await wait(SETTLE_MS);
                } catch (e) {
                    reply = {success: false, key: "(no reply in time)"};
                    await wait(REPLY_TIMEOUT_MS + 1000); // let the event finish before the next run
                }
                const pushed = Object.fromEntries(Object.entries(recorders).map(([x, r]) => { r.stop(); return [x, r.events]; }));
                // The server's memory is looked at before the watcher asks its read events, so that they are
                // never inside the window that is compared.
                const serverAfter = memoryOf.snapshot(care.server);
                const memAfter = p.memoryProbes.length ? await probeAll() : {};
                const memory = Object.keys(memBefore).filter((e) => !volatile.has(e) && e in memAfter && memBefore[e] !== memAfter[e]).sort()
                    .map((e) => `${e} answers differently`);
                for (const f of memoryOf.changed(serverBefore, serverAfter)) if (!volatileFields.has(f)) memory.push(`server.${f} changed`);
                const log = await changesSince(seq);
                const mine = log.filter((c) => c.tbl === table);
                const ids = (op) => [...new Set(mine.filter((c) => c.op === op).map((c) => c.row_id))].filter((id) => !explored || id !== String(explored.id));
                let after = explored ? (await rowsWhere("id = :id", {id: explored.id}))[0] ?? null : null;
                const madeIds = ids("INSERT").filter((id) => !ids("DELETE").includes(id));
                let made = madeIds.length ? await rowsWhere("id IN (:ids)", {ids: madeIds}) : [];
                if (!explored && made.length) { after = made[0]; made = made.slice(1); } // "no row yet": the first new row is the row
                const otherChanged = ids("UPDATE").filter((id) => !madeIds.includes(id) && !(after && id === String(after.id))).length;
                const otherRemoved = ids("DELETE").filter((id) => !madeIds.includes(id)).length;
                const tablesTouched = {};
                for (const c of log.filter((x) => x.tbl !== table)) {
                    (tablesTouched[c.tbl] = tablesTouched[c.tbl] ?? []).push({INSERT: "made", UPDATE: "changed", DELETE: "removed"}[c.op]);
                }
                // Names for ids, so that "the copy belongs to the study owner" and "to someone else" differ.
                const names = {users: Object.fromEntries(Object.entries(users).map(([n, u]) => [String(u.id), n])),
                    rows: Object.fromEntries(Object.entries(scene.rows).filter(([, r]) => r).map(([t, r]) => [t, String(r.id)]))};
                return observe({
                    run, who, stateOf, before, after, made, otherChanged, otherRemoved, tables: tablesTouched, reply, table, names,
                    sceneRows: scene.rows, pushed, memory,
                });
            };
            // Memory kept by the event: after its first success, the same run once more with a fresh scene (new
            // rows, same people and sockets). The database cannot explain a different answer then, because the
            // rows are new: the event keeps state in the server's memory. From then on the people get fresh
            // sockets before every run of this event, so that one run cannot change the next one.
            let keepsMemory = Boolean(pre);
            let retried = isHttp || Boolean(pre);
            const freshSockets = async () => {
                for (const who of people) { clients[who].close(); clients[who] = await care.connect(users[who]); }
            };
            for (const plain of p.runs.filter((r) => r.label === label)) {
                const run = pre ? {...plain, label: `${plain.label} [after ${pre.run.label}]`} : plain;
                for (const who of people) {
                    if (keepsMemory) await freshSockets();
                    const o = await once(run, who);
                    if (!retried && o.reply === "success") {
                        retried = true;
                        const again = await once(run, who);
                        if (again.reply !== o.reply) {
                            keepsMemory = true;
                            // One pair run per event (not per input variant of it).
                            if (!memoryEvents.some((m) => m.run.event === run.event)) memoryEvents.push({run, who});
                            o.memory = [...o.memory, `a second try with new rows gets ${again.reply}`];
                        }
                    }
                    observations.push(o);
                }
            }
            // Writes that come later than SETTLE_MS (timers, background work): wait until the change log has
            // been quiet for QUIET_MS (at most MAX_LATE_MS) and give what came as one more arrow of this event.
            const afterRuns = await lastSeq();
            for (let waited = 0, seen = afterRuns; waited < MAX_LATE_MS; waited += QUIET_MS) {
                await wait(QUIET_MS);
                const n = await lastSeq();
                if (n === seen) break;
                seen = n;
            }
            const late = (await changesSince(afterRuns)).filter((c) => c.tbl !== "states_changes");
            if (late.length) {
                const tablesTouched = {};
                for (const c of late) (tablesTouched[c.tbl] = tablesTouched[c.tbl] ?? []).push({INSERT: "made", UPDATE: "changed", DELETE: "removed"}[c.op]);
                observations.push({
                    event: label, who: "(later, anyone)", from: "(every state)", to: "(every state)", reply: "success", crash: false, changed: [], newRows: [],
                    otherRows: [], otherTables: Object.keys(tablesTouched).sort().map((t) => `${t} ${[...new Set(tablesTouched[t])].sort().join("+")}`),
                    changedRefs: [], madeRefs: "", readsRow: false, leftOut: [], noInputs: false, unpredicted: [], late: true,
                });
            }
            if (!isHttp) Object.values(clients).forEach((c) => c.close());
        };
        for (const label of labels) await exploreLabel(label);
        // Pairs: each memory-keeping event, then every other event of the same socket file.
        for (const m of memoryEvents) {
            for (const label of labels.filter((l) => l !== m.run.label && p.runs.some((r) => r.label === l && r.socket === m.run.socket))) {
                await exploreLabel(label, m);
            }
        }
        // Rule a): columns the server was seen changing count too, except through the generic writer.
        const observed = [...new Set(observations.filter((o) => !o.event.startsWith("appDataUpdate (") && o.reply === "success").flatMap((o) => o.changed))];
        const final = states.stateColumns(table, observed);
        const result = {
            table,
            note: "What CARE does today, found by running it. Not what it should do.",
            stateColumns: final.states.filter((s) => p.columns.some((c) => c.column === s.column))
                .map((c) => ({column: c.column, values: c.values, changedAt: c.changedAt, checkedAt: c.checkedAt})),
            dropped: final.dropped,
            gaps: [...new Set(states.scanAll().gaps.map((gp) => `${gp.where}: ${gp.what}`))].sort(),
            notRun: p.notRun,
            memory: {probes: p.memoryProbes, dropped: [...volatile].sort(), serverFieldsDropped: [...volatileFields].sort(),
                notWatched: require("./lib/code.js").moduleMemory().map((m) => `${m.where} (${m.name})`)},
            runs: {planned: p.runs.length * people.length, observed: observations.filter((o) => !o.late && !o.event.includes(" [after ")).length,
                pairs: observations.filter((o) => o.event.includes(" [after ")).length},
            observations: observations.sort((a, b) => `${a.event}|${a.who}|${a.from}`.localeCompare(`${b.event}|${b.who}|${b.from}`)),
        };
        const d = diagram.build(result);
        // A part of the run: approve.js then keeps the approved answers of every other event.
        if (partial) d.partialEvents = [...new Set(p.runs.map((r) => baseEvent(r.label)))].sort();
        fs.mkdirSync(RESULTS, {recursive: true});
        fs.writeFileSync(path.join(RESULTS, `${table}.json`), `${JSON.stringify(result, null, 2)}\n`);
        fs.writeFileSync(path.join(RESULTS, `${table}.diagram.json`), `${JSON.stringify(d, null, 2)}\n`);
        fs.writeFileSync(path.join(RESULTS, `${table}.md`), report.markdown(result, d));

        // All checks together, so that one failure does not hide the other.
        const problems = [];
        if (result.runs.planned !== result.runs.observed) problems.push(`planned ${result.runs.planned} runs, observed ${result.runs.observed}`);
        for (const o of observations.filter((x) => x.unpredicted.length)) {
            // In CI (public logs) the person and the state are left out.
            problems.push(process.env.CI ? `not predicted: ${o.event}: ${o.unpredicted.join(", ")}` : `not predicted: ${o.event} as ${o.who} from "${o.from}": ${o.unpredicted.join(", ")}`);
        }
        const approvedFile = path.join(APPROVED, `${table}.json`);
        const approvedData = fs.existsSync(approvedFile) ? JSON.parse(fs.readFileSync(approvedFile, "utf8")) : null;
        if (approvedData && approvedData.keyed && !process.env.STATES_KEY && process.env.CI) {
            // A pull request from a fork gets no secrets: skip the approval check, the nightly run does it.
            process.stdout.write(`\n${table}: approval check skipped (STATES_KEY is not available here, e.g. a pull request from a fork).\n`);
        } else if (approvedData) {
            const c = diagram.compare(d, approvedData, partial ? new Set(p.runs.map((r) => baseEvent(r.label))) : null);
            problems.push(...c.problems);
            // stdout, not console.log: jest --silent hides console.log.
            process.stdout.write(`\n${table}: ${d.arrows.length} arrows, ${c.open} open (should not exist), ${c.fixed} fixed, ${c.notSure} not sure.\n`);
        } else {
            process.stdout.write(`\n${table}: ${d.arrows.length} arrows, not approved yet (no approved/${table}.json).\n`);
        }
        expect([...new Set(problems)]).toEqual([]);
    }, 5400000); // 90 min, inside the 120 min of the nightly job
});
