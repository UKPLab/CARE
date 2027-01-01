/**
 * State explorer. For each table with a seed recipe, puts a row in every state, sends every event that
 * the code says can change the table, as every person in the scene, and records what the real server
 * did. The result is the state diagram: it shows what CARE does today, not what it should do.
 *
 * Writes tests/integration/states/results/<table>.json. Fails if the server changed a column that the
 * code reading (lib/code.js) did not predict: then the code reading missed a write and must be taught.
 *
 * Run with: make test-integration (it runs with the other integration tests).
 * Only some tables: STATES_TABLES=study_session make test-integration
 */
const fs = require("node:fs");
const path = require("node:path");
const {startCare} = require("../helpers/care.js");
const seeds = require("./seeds.js");
const {plan, stateName} = require("./lib/plan.js");

const RESULTS = path.join(__dirname, "results");
const IGNORED = new Set(["updatedAt", "createdAt"]);
const tables = (process.env.STATES_TABLES ? process.env.STATES_TABLES.split(",") : Object.keys(seeds)).sort();

const valueOf = (v) => (v === "set" ? new Date() : v === "empty" ? null : v === "yes" ? true : v === "no" ? false : v);
const same = (a, b) => (a instanceof Date || b instanceof Date ? String(a?.valueOf?.()) === String(b?.valueOf?.()) : JSON.stringify(a) === JSON.stringify(b));

describe.each(tables)("states of %s", (table) => {
    let care;
    const users = {};
    const clients = {};
    const seed = seeds[table];
    const p = plan(table, ["study", table]);
    const stateOf = (row) => {
        if (!row) return null;
        const s = {};
        for (const c of p.columns) s[c.column] = c.type === "BOOLEAN" ? (row[c.column] ? "yes" : "no") : (row[c.column] == null ? "empty" : "set");
        return s;
    };

    beforeAll(async () => {
        care = await startCare();
        for (const who of seed.people) {
            users[who] = await care.createUser();
            clients[who] = await care.connect(users[who]);
        }
    });
    afterAll(() => care?.stop());

    test("explore every state, event and person", async () => {
        const observations = [];
        for (const run of p.runs) {
            for (const who of seed.people) {
                const scene = await seed.make(care.models, users, run.state);
                const rowOf = (t) => scene.rows[t];
                let payload;
                if (run.payload.generic) {
                    const g = run.payload.generic;
                    const row = rowOf(g.table);
                    if (!row) continue;
                    payload = {table: g.table, data: {id: row.id, [g.column]: valueOf(g.value)}};
                } else {
                    payload = {};
                    for (const [input, how] of Object.entries(run.payload)) {
                        let value;
                        if (how.row) value = rowOf(how.row)?.id;
                        if (how.rows) value = [rowOf(how.rows)?.id];
                        if (how.owner) value = [users[scene.owner[table]].id];
                        const [head, tail] = input.split(".");
                        if (tail) payload[head] = {...(payload[head] ?? {}), [tail]: value};
                        else payload[head] = value;
                    }
                }
                const explored = scene.rows[table];
                const before = explored ? await care.models[table].findByPk(explored.id, {raw: true}) : null;
                let reply;
                try {
                    reply = await clients[who].send(run.event, payload);
                } catch (e) {
                    reply = {success: false, key: "(no reply in time)"};
                }
                const after = await scene.find();
                const others = await care.models[table].findAll({where: {studyId: scene.rows.study.id}, raw: true});
                // Rows this event made besides the explored one (for "no row yet": besides the first new row).
                const newRows = others.filter((r) => (explored ? r.id !== explored.id : r.id !== after?.id));
                const changed = before && after ? Object.keys(after).filter((k) => !IGNORED.has(k) && !same(before[k], after[k])).sort() : [];
                observations.push({
                    event: run.label, who, from: run.stateName,
                    to: after ? stateName(stateOf(after)) : (explored ? "row removed" : "no row yet"),
                    reply: reply?.success ? "success" : (reply?.key ?? (reply?.success === false ? "refused" : "no reply")),
                    crash: reply?.key === "errors.server.unexpectedError" || reply?.key === "(no reply in time)",
                    changed,
                    unpredicted: changed.filter((c) => !run.predicted.includes(c) && !run.predicted.includes("(any column)") && !run.predicted.includes("(more)")
                        && !(run.payload.generic && c === run.payload.generic.column)),
                    newRows: newRows.map((r) => stateName(stateOf(r))).sort(),
                });
            }
        }
        const result = {
            table,
            note: "What CARE does today, found by running it. Not what it should do.",
            stateColumns: p.columns.map((c) => ({column: c.column, values: c.values, changedAt: c.changedAt, checkedAt: c.checkedAt})),
            states: p.states,
            notRun: p.skipped,
            observations: observations.sort((a, b) => `${a.event}|${a.who}|${a.from}`.localeCompare(`${b.event}|${b.who}|${b.from}`)),
        };
        fs.mkdirSync(RESULTS, {recursive: true});
        fs.writeFileSync(path.join(RESULTS, `${table}.json`), `${JSON.stringify(result, null, 2)}\n`);

        const missed = observations.filter((o) => o.unpredicted.length);
        expect(missed.map((o) => `${o.event} as ${o.who} from "${o.from}" changed ${o.unpredicted.join(", ")}`)).toEqual([]);
    }, 600000);
});
