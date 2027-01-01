/**
 * State explorer. For each table with a seed recipe: puts a row in every candidate state, sends EVERY
 * socket event (not only those the code reading links to the table), as every person in the scene, and
 * records what the real server did. The result is the state diagram of what CARE does today, not of what
 * it should do.
 *
 * Writes results/<table>.json and results/<table>.md.
 * Fails when:
 *   - the server changed something the code reading did not predict (the code reading must be taught), or
 *   - approved/<table>.json exists and the diagram differs from it (someone must approve the change).
 *
 * Run with: make test-states   (only some tables: STATES_TABLES=study_session make test-states)
 */
const fs = require("node:fs");
const path = require("node:path");
const {QueryTypes} = require("sequelize");
const {startCare} = require("../helpers/care.js");
const seeds = require("./seeds.js");
const {plan, stateName} = require("./lib/plan.js");
const states = require("./lib/states.js");
const diagram = require("./lib/diagram.js");

const RESULTS = path.join(__dirname, "results");
const APPROVED = path.join(__dirname, "approved");
const IGNORED = new Set(["updatedAt", "createdAt"]);
const EXCUSED = ["(any column)", "(more)", "(changed fields)"];
const tables = (process.env.STATES_TABLES ? process.env.STATES_TABLES.split(",") : Object.keys(seeds)).sort();

const valueOf = (v) => (v === "set" ? new Date() : v === "empty" ? null : v === "yes" ? true : v === "no" ? false : v);
const same = (a, b) => String(a instanceof Date ? a.valueOf() : a) === String(b instanceof Date ? b.valueOf() : b);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

describe.each(tables)("states of %s", (table) => {
    let care;
    let db;
    const users = {};
    const clients = {};
    const seed = seeds[table];
    const p = plan(table, seed.tables);
    const people = Object.keys(seed.people);
    const stateOf = (row) => {
        const s = {};
        for (const c of p.columns) s[c.column] = c.type === "BOOLEAN" ? (row[c.column] ? "yes" : "no") : (row[c.column] == null ? "empty" : "set");
        return s;
    };
    // Reads go around the model cache: plain SQL.
    const rowsWhere = (sql, replacements) => db.query(`SELECT * FROM "${table}" WHERE ${sql} ORDER BY id`, {replacements, type: QueryTypes.SELECT});

    beforeAll(async () => {
        care = await startCare();
        db = care.models[table].sequelize;
        for (const who of people) {
            users[who] = await care.createUser(seed.people[who] || undefined);
            clients[who] = await care.connect(users[who]);
        }
    });
    afterAll(() => care?.stop());

    test("explore every state, event and person", async () => {
        const observations = [];
        for (const run of p.runs) {
            for (const who of people) {
                const scene = await seed.make(care.models, users, run.state);
                const rowOf = (t) => scene.rows[t];
                const explored = scene.rows[table];
                let payload = {};
                if (run.payload.generic) {
                    const g = run.payload.generic;
                    if (g.create) {
                        payload = {table, data: Object.fromEntries(g.parents.map((par) => [par.by, rowOf(par.table).id]))};
                    } else {
                        const row = rowOf(g.table);
                        if (!row) continue; // "no row yet": nothing to update
                        const value = g.valueFrom ? rowOf(g.valueFrom).id : valueOf(g.value);
                        payload = {table: g.table, data: {id: row.id, [g.column]: value}};
                    }
                } else {
                    for (const [input, how] of Object.entries(run.payload)) {
                        let value;
                        if (how.row) value = rowOf(how.row)?.id;
                        if (how.rows) value = rowOf(how.rows) ? [rowOf(how.rows).id] : [];
                        if (how.owner) value = how.owner === "list" ? [users[scene.owner[table]].id] : users[scene.owner[table]].id;
                        const [head, tail] = input.split(".");
                        if (tail) payload[head] = {...(payload[head] ?? {}), [tail]: value};
                        else payload[head] = value;
                    }
                }
                const before = explored ? (await rowsWhere("id = :id", {id: explored.id}))[0] : null;
                await wait(2); // so that rows changed by this run have a later updatedAt than sentAt
                const sentAt = new Date();
                let reply;
                try {
                    reply = await clients[who].send(run.event, payload);
                } catch (e) {
                    reply = {success: false, key: "(no reply in time)"};
                    await wait(1000); // let the event finish before the next scene
                }
                const after = explored ? (await rowsWhere("id = :id", {id: explored.id}))[0] ?? null : null;
                const touched = await rowsWhere(`("updatedAt" >= :t OR "createdAt" >= :t)${explored ? " AND id <> :id" : ""}`, {t: sentAt, id: explored?.id ?? 0});
                const made = touched.filter((r) => r.createdAt >= sentAt);
                const otherChanged = touched.filter((r) => r.createdAt < sentAt);
                const changed = before && after ? Object.keys(after).filter((k) => !IGNORED.has(k) && !same(before[k], after[k])).sort() : [];
                const g = run.payload.generic;
                const excused = (c) => run.predicted.includes(c) || EXCUSED.some((x) => run.predicted.includes(x))
                    || (g && g.table === table && !g.create && c === g.column);
                const unpredicted = changed.filter((c) => !excused(c));
                if (made.length && !run.predicted.includes("(makes a row)") && !(g && g.create)) unpredicted.push("(made a row)");
                if (explored && !after && !run.predicted.includes("(removes a row)")) unpredicted.push("(removed the row)");
                if (otherChanged.length && !run.predicted.length && !(g && g.table === table)) unpredicted.push(`(changed ${otherChanged.length} other row(s))`);
                observations.push({
                    event: run.label, who,
                    from: before ? stateName(stateOf(before)) : "no row yet",
                    to: after ? stateName(stateOf(after)) : (explored ? "row removed" : "no row yet"),
                    reply: reply?.success ? "success" : (reply?.key ?? (reply?.success === false ? "refused" : "no reply")),
                    crash: reply?.key === "errors.server.unexpectedError" || reply?.key === "(no reply in time)",
                    changed,
                    newRows: made.map((r) => stateName(stateOf(r))).sort(),
                    otherRowsChanged: otherChanged.length,
                    leftOut: run.leftOut,
                    unpredicted,
                });
            }
        }
        // Rule a): columns the server was seen changing count too, except through the generic writer.
        const observed = [...new Set(observations.filter((o) => !o.event.startsWith("appDataUpdate (") && o.reply === "success").flatMap((o) => o.changed))];
        const finalStates = states.stateColumns(table, observed).states.filter((s) => p.columns.some((c) => c.column === s.column));
        const result = {
            table,
            note: "What CARE does today, found by running it. Not what it should do.",
            stateColumns: finalStates.map((c) => ({column: c.column, values: c.values, changedAt: c.changedAt, checkedAt: c.checkedAt})),
            dropped: states.stateColumns(table, observed).dropped,
            gaps: [...new Set(states.scanAll().gaps.map((gp) => `${gp.where}: ${gp.what}`))].sort(),
            notRun: p.notRun,
            observations: observations.sort((a, b) => `${a.event}|${a.who}|${a.from}`.localeCompare(`${b.event}|${b.who}|${b.from}`)),
        };
        const d = diagram.build(result);
        fs.mkdirSync(RESULTS, {recursive: true});
        fs.writeFileSync(path.join(RESULTS, `${table}.json`), `${JSON.stringify(result, null, 2)}\n`);
        fs.writeFileSync(path.join(RESULTS, `${table}.diagram.json`), `${JSON.stringify(d, null, 2)}\n`);
        fs.writeFileSync(path.join(RESULTS, `${table}.md`), require("./lib/report.js").markdown(result, d));

        const missed = observations.filter((o) => o.unpredicted.length);
        // In CI (public logs) the person and the state are left out.
        expect(missed.map((o) => (process.env.CI ? `${o.event}: ${o.unpredicted.join(", ")}` : `${o.event} as ${o.who} from "${o.from}": ${o.unpredicted.join(", ")}`))).toEqual([]);

        const approvedFile = path.join(APPROVED, `${table}.json`);
        if (fs.existsSync(approvedFile)) {
            const {problems} = diagram.compare(d, JSON.parse(fs.readFileSync(approvedFile, "utf8")));
            expect(problems).toEqual([]);
        }
    }, 1800000);
});
