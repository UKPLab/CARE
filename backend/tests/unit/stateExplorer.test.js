// Checks the state explorer's code reading on small example files where the right answer is obvious.
// The example files say in their comments what the right answer is.
const path = require("node:path");

process.env.STATES_ROOT = path.join(__dirname, "fixtures/states");
process.env.STATES_FRONTEND = path.join(__dirname, "fixtures/states/frontend");
const states = require("../integration/states/lib/states.js");
const code = require("../integration/states/lib/code.js");
const {plan} = require("../integration/states/lib/plan.js");
const diagram = require("../integration/states/lib/diagram.js");

const writesOf = (event) => (states.eventsOf("lamp").find((e) => e.event === event && !e.generic)?.writes ?? [])
    .map((w) => `${w.kind} ${w.method} ${JSON.stringify(w.columns)}`).sort();

describe("state explorer on example files", () => {
    test("finds the state columns and gives every other column a reason", () => {
        const {states: found, dropped} = states.stateColumns("lamp");
        // color: a text column the code compares with "gold" (lampOff), changed by lampPaint.
        expect(found.map((s) => s.column)).toEqual(["on", "brokenAt", "boughtAt", "color", "deleted"]);
        const reasons = Object.fromEntries(dropped.map((d) => [d.column, d.reason]));
        expect(reasons).toEqual({
            dusty: "no check found",
            deletedAt: "no check found",
            // A text column with declared values is a candidate, but nothing changes it after creation.
            mode: "no change after creation found (only set when the row is made)",
            size: "no change after creation found (only set when the row is made)",
        });
    });

    test("MetaModel's own writes are read from its code", () => {
        expect(code.metaModel()).toEqual({sideEffects: {deleted: {deletedAt: "set"}}, deleteWrites: {deleted: "yes", deletedAt: "set"}, forceDestroys: true});
    });

    test("knows what each event writes: hooks, aliases, helpers, force delete", () => {
        expect(writesOf("lampOn")).toEqual(['update set in hook {"boughtAt":"any"}', 'update updateById {"on":"yes"}']);
        expect(writesOf("lampOff")).toEqual(['update set in hook {"boughtAt":"any"}', 'update updateById {"on":"no"}']);
        expect(writesOf("lampBreak")).toEqual(['update set in hook {"boughtAt":"any"}', 'update updateById {"brokenAt":"set","dusty":"yes"}']);
        expect(writesOf("lampRemove")).toEqual(['update deleteById {"deleted":"yes","deletedAt":"set"}', 'update set in hook {"boughtAt":"any"}']);
        // force: true is a real delete only (no soft delete, so no update hooks).
        expect(writesOf("lampThrowAway")).toEqual(['destroy deleteById (force) {"(row)":"removed"}']);
        expect(writesOf("lampRepair")).toEqual(['update set in hook {"boughtAt":"any"}', 'update updateById {"brokenAt":"empty"}']);
        expect(writesOf("lampAdd")).toEqual(['create add {"on":"no","boughtAt":"set","color":"any"}', 'create set in hook {"dusty":"yes"}']);
        expect(writesOf("lampList")).toEqual([]);
    });

    test("every event is listed, and the generic writer once per state column and value", () => {
        const all = states.eventsOf("lamp");
        expect(all.filter((e) => !e.generic).map((e) => e.event).sort()).toEqual(
            ["appDataUpdate", "lampAdd", "lampBreak", "lampList", "lampMood", "lampOff", "lampOn", "lampPaint", "lampRemove", "lampRepair", "lampSecret", "lampThrowAway"]);
        const generic = all.filter((e) => e.generic).map((e) => e.generic.create ? "make a row" : `${e.generic.column} ${e.generic.value}`);
        // The hook checks only state columns, so there is no extra "another value" run.
        expect(generic).toEqual(["on no", "on yes", "brokenAt empty", "brokenAt set", "boughtAt empty", "boughtAt set",
            "color gold", "color (other value)", "color empty", "deleted no", "deleted yes", "make a row"]);
    });

    test("reads inputs written as data.x, data[\"x\"] and {x} = data", () => {
        expect(code.inputsOf("lamp", "turnOn")).toEqual(["lampId"]);
        expect(code.inputsOf("lamp", "turnOff")).toEqual(["lampId"]);
        expect(code.inputsOf("lamp", "smash")).toEqual(["lampId"]);
        expect(code.inputsOf("lamp", "paint")).toEqual(["color", "lampId"]);
    });

    test("finds the values the code compares inputs with, and probes them", () => {
        expect(code.inputValuesOf("lamp", "mood")).toEqual({color: ["blue", "red"], level: [2], mode: ["party"]});
        expect(code.inputsOf("lamp", "mood")).toEqual(["color", "lampId", "level", "mode"]);
        const p = plan("lamp", ["lamp"]);
        const labels = [...new Set(p.runs.filter((r) => r.event === "lampPaint").map((r) => r.label))];
        // color: the value the frontend sends, then true. brush.size: an input only the frontend sends.
        expect(labels).toEqual(["lampPaint", "lampPaint (with brush.size = 2)", "lampPaint (with brush.size = true)",
            'lampPaint (with color = "green")', "lampPaint (with color = true)", "lampPaint (without lampId)"]);
    });

    test("reads optional chaining (data?.x) and probes its compared value", () => {
        expect(code.inputsOf("lamp", "secret")).toEqual(["lampId", "override"]);
        expect(code.inputValuesOf("lamp", "secret")).toEqual({override: ["now"]});
        const labels = [...new Set(plan("lamp", ["lamp"]).runs.filter((r) => r.event === "lampSecret").map((r) => r.label))];
        expect(labels).toEqual(["lampSecret", 'lampSecret (with override = "now")', "lampSecret (with override = true)", "lampSecret (without lampId)"]);
    });

    test("ids in rows are named by what they point at", () => {
        const {refName} = require("../integration/states/lib/observe.js");
        const names = {users: {"7": "student", "9": "study owner"}, rows: {study: "3", study_session: "5"}};
        expect(refName("userId", 7, names)).toBe("student");
        expect(refName("userId", 8, names)).toBe("another row");
        expect(refName("studyId", 3, names)).toBe("the study");
        expect(refName("parentStudySessionId", 5, names)).toBe("the study_session");
        expect(refName("studyId", null, names)).toBe("empty");
    });

    test("reads what the frontend sends with each event", () => {
        const {frontendInputs} = require("../integration/states/lib/frontend.js");
        expect(frontendInputs()).toEqual({lampPaint: {inputs: ["brush.size", "color", "lampId"], values: {"brush.size": [2], "color": ["green"]}, places: 1}});
    });

    test("reads the HTTP routes, their inputs and compared values", () => {
        const {routes} = require("../integration/states/lib/routes.js");
        expect(routes().map((r) => ({method: r.method, path: r.path, inputs: r.inputs, values: r.values}))).toEqual([
            {method: "POST", path: "/lamp/:lampId/switch", inputs: {body: ["force"], query: ["mode"], params: ["lampId"]}, values: {"query.mode": ["night"]}},
            {method: "GET", path: "/lamp/list", inputs: {body: [], query: [], params: []}, values: {}},
        ]);
        const runs = plan("lamp", ["lamp"]).runs.filter((r) => r.payload.http);
        expect([...new Set(runs.map((r) => r.label))]).toEqual(["HTTP POST /lamp/:lampId/switch", "HTTP POST /lamp/:lampId/switch (with body.force = true)",
            'HTTP POST /lamp/:lampId/switch (with query.mode = "night")', "HTTP POST /lamp/:lampId/switch (with query.mode = true)", "HTTP GET /lamp/list"]);
        // :lampId is filled by the name rule, like an event input.
        expect(runs[0].payload.http.params).toEqual({lampId: {row: "lamp"}});
    });

    test("the plan lists what it cannot run and what it leaves out", () => {
        const p = plan("lamp", ["lamp"]);
        // no row yet + on, brokenAt, boughtAt, deleted (all checked) x mode (3 declared values) x color (gold, other, empty)
        // ... x size (BIG, other, empty)
        expect(p.states).toHaveLength(1 + 2 ** 4 * 3 * 3 * 3);
        expect(p.runs.find((r) => r.event === "lampPaint").leftOut).toEqual(["brush.size", "color"]);
        expect(p.notRun).toEqual([]);
    });

    test("observe: JSON columns, new rows, removed rows and other rows are all checked", () => {
        const {observe, same} = require("../integration/states/lib/observe.js");
        expect(same({a: 1}, {a: 2})).toBe(false);
        expect(same(new Date(1), new Date(1))).toBe(true);
        const stateOf = (row) => ({on: row.on ? "yes" : "no"});
        const run = {label: "lampPaint", predicted: ["color"], payload: {}, leftOut: []};
        const base = {run, who: "owner", stateOf, made: [], otherChanged: 0, otherRemoved: 0, tables: {}, reply: {success: true}, table: "lamp"};
        const o1 = observe({...base, before: {id: 1, on: false, color: "red", config: {x: 1}}, after: {id: 1, on: false, color: "blue", config: {x: 2}}});
        expect(o1.changed).toEqual(["color", "config"]);
        expect(o1.unpredicted).toEqual(["config"]);
        const o2 = observe({...base, before: {id: 1, on: false}, after: null, made: [{on: true}], otherChanged: 2, otherRemoved: 1});
        expect(o2.unpredicted).toEqual(["(made a row)", "(removed the row)", "(removed other rows)"]);
        const o3 = observe({...base, run: {...run, predicted: []}, before: {id: 1, on: false}, after: {id: 1, on: false}, otherChanged: 1});
        expect(o3.unpredicted).toEqual(["(changed other rows)"]);
    });

    test("arrows: refused runs that changed data, crashes, and non-state columns are all arrows", () => {
        const o = (x) => ({event: "lampOn", who: "owner", from: "on no", to: "on no", reply: "success", crash: false, changed: [], newRows: [],
            otherRows: [], otherTables: [], leftOut: [], noInputs: false, ...x});
        expect(diagram.kindOf(o({}), ["on"])).toBe(null);
        expect(diagram.kindOf(o({to: "on yes"}), ["on"])).toBe("done");
        expect(diagram.kindOf(o({reply: "errors.x", changed: ["color"]}), ["on"])).toBe("REFUSED BUT CHANGED; also changes color");
        expect(diagram.kindOf(o({reply: "errors.server.unexpectedError", crash: true}), ["on"])).toBe("crash");
        expect(diagram.kindOf(o({reply: "errors.server.unexpectedError", crash: true, leftOut: ["x"]}), ["on"])).toBe(null);
        expect(diagram.kindOf(o({otherTables: ["user changed"]}), ["on"])).toBe("done; touches user changed");
        expect(diagram.kindOf(o({late: true, from: "(every state)", to: "(every state)", otherTables: ["mail made"]}), ["on"])).toBe("writes later than the reply; touches mail made");
    });

    test("the CI check: new arrow, gone arrow, a person who gained an arrow, columns, open rows, key", () => {
        const obs = (who, to = "on yes") => ({event: "lampOn", who, from: "on no", to, reply: "success", crash: false, changed: ["on"], newRows: [],
            otherRows: [], otherTables: [], leftOut: [], noInputs: false});
        const build = (list) => diagram.build({table: "lamp", stateColumns: [{column: "on"}], observations: list});
        const d1 = build([obs("owner")]);
        const approve = (d, answer) => ({keyed: d.keyed, columns: d.columns, arrows: d.arrows.map((a) => ({hash: a.hash, answer}))});
        expect(diagram.compare(d1, approve(d1, "allowed")).problems).toEqual([]);
        // A second person can now do it: the old arrow is gone and a new one appears.
        const p2 = diagram.compare(build([obs("owner"), obs("stranger")]), approve(d1, "allowed")).problems;
        expect(p2.filter((x) => x.startsWith("new arrow")).length).toBe(1);
        expect(p2.filter((x) => x.startsWith("approved arrow is gone")).length).toBe(1);
        // Nothing happens any more: the approved arrow is gone.
        expect(diagram.compare(build([]), approve(d1, "allowed")).problems).toEqual([expect.stringMatching(/^approved arrow is gone/)]);
        // "should not exist" still happening: open, not failing. Gone: counted as fixed.
        expect(diagram.compare(d1, approve(d1, "should not exist"))).toEqual({problems: [], open: 1, fixed: 0, notSure: 0});
        expect(diagram.compare(build([]), approve(d1, "should not exist"))).toEqual({problems: [], open: 0, fixed: 1, notSure: 0});
        expect(diagram.compare(d1, {...approve(d1, "allowed"), columns: ["on", "off"]}).problems[0]).toMatch(/^state columns changed/);
        // An approval made with the secret key cannot be checked without it.
        expect(diagram.compare(d1, {...approve(d1, "allowed"), keyed: true}).problems[0]).toMatch(/STATES_KEY/);
        // With a key, ids cannot be recomputed from public information.
        expect(diagram.hashOf("x", "secret")).not.toBe(diagram.hashOf("x", ""));
    });

    test("approval: answers merge, earlier answers stay, refusals only for answered events", () => {
        const {merge} = require("../integration/states/lib/approval.js");
        const obs = (event, who, reply = "success", to = reply === "success" ? "on yes" : "on no") => ({event, who, from: "on no", to, reply, crash: false, changed: reply === "success" ? ["on"] : [],
            newRows: [], otherRows: [], otherTables: [], leftOut: [], noInputs: false});
        const build = (list) => ({...diagram.build({table: "lamp", stateColumns: [{column: "on"}], observations: list}), table: "lamp"});
        const d = build([obs("lampOn", "owner"), obs("lampOff", "owner"), obs("lampOn", "stranger", "errors.denied"), obs("lampOff", "stranger", "errors.denied")]);
        const onId = d.arrows.find((a) => a.event === "lampOn").id;
        const first = merge(d, {[onId]: "allowed"}, null, "me");
        expect(first.unanswered).toBe(1);
        expect(first.approved.arrows.map((a) => a.answer).sort()).toEqual(["allowed", "not sure"]);
        expect(first.approved.refusals).toHaveLength(2);
        expect(merge(d, {nope: "allowed"}, null, "me").errors).toEqual(["not an arrow of the current results: nope"]);
        // lampOff's refusal changes; approving only lampOn keeps the old lampOff refusal, so CI still fails.
        const d2 = build([obs("lampOn", "owner"), obs("lampOff", "owner"), obs("lampOn", "stranger", "errors.denied"), obs("lampOff", "stranger", "errors.other")]);
        const second = merge(d2, {[onId]: "allowed"}, first.approved, "me");
        expect(second.approved.arrows.map((a) => a.answer).sort()).toEqual(["allowed", "not sure"]);
        expect(diagram.compare(d2, second.approved).problems.filter((p) => p.startsWith("refusal changed"))).toHaveLength(2);
        // Accepting lampOff's refusals clears it.
        const third = merge(d2, {}, second.approved, "me", ["lampOff"]);
        expect(diagram.compare(d2, third.approved).problems).toEqual([]);
    });

    test("in CI, problems show ids only, never the person or the state", () => {
        const obs = (who) => ({event: "lampOn", who, from: "on no", to: "on yes", reply: "success", crash: false, changed: ["on"], newRows: [],
            otherRows: [], otherTables: [], leftOut: [], noInputs: false});
        const d1 = diagram.build({table: "lamp", stateColumns: [{column: "on"}], observations: [obs("owner")]});
        const d2 = diagram.build({table: "lamp", stateColumns: [{column: "on"}], observations: [obs("stranger")]});
        const approved = {keyed: d1.keyed, columns: d1.columns, arrows: d1.arrows.map((a) => ({hash: a.hash, answer: "allowed"})), refusals: []};
        const before = process.env.CI;
        process.env.CI = "true";
        try {
            const text = diagram.compare(d2, approved).problems.join("\n");
            expect(text).not.toMatch(/stranger|owner|on no|on yes/);
        } finally {
            if (before === undefined) delete process.env.CI; else process.env.CI = before;
        }
    });

    test("reads: replies and pushed messages show which scene rows and people they carry", () => {
        const {shownIn, observe} = require("../integration/states/lib/observe.js");
        const names = {users: {"7": "study owner"}, rows: {}};
        const scene = {study: {id: 3, name: "s", closed: null}, study_session: {id: 9, start: null, end: null}};
        expect(shownIn({data: [{id: 3, name: "s", closed: null}, {id: 7, userName: "t"}]}, names, scene))
            .toEqual(["the study", "user of study owner"]);
        // A bare id is no row shown; another row with the same id but no shared columns neither.
        expect(shownIn({studyId: 3, x: {id: 9, foo: 1}}, names, scene)).toEqual([]);
        // A row of another table with the same id and the same column names but other values is not shown.
        expect(shownIn({tag: {id: 3, name: "other", closed: null}}, names, scene)).toEqual([]);
        expect(shownIn({tag: {id: 3, createdAt: 1, updatedAt: 1, name: "s"}}, names,
            {study: {id: 3, createdAt: 1, updatedAt: 1, name: "s", closed: null}})).toEqual([]);
        const run = {event: "e", payload: {}, label: "e", predicted: [], leftOut: []};
        const base = {run, who: "other student", stateOf: () => "a", before: [], after: [], made: [], otherChanged: false,
            otherRemoved: false, tables: [], reply: {success: true}, table: "study", names, sceneRows: scene};
        const o = observe({...base, pushed: {"admin": [{event: "studyRefresh", data: [{id: 3, name: "s", closed: null}]}]}});
        expect(o.sent).toEqual(["admin gets studyRefresh: the study"]);
        expect(diagram.kindOf({...o, from: "a", to: "a"}, [])).toMatch(/^answers; sends: admin gets studyRefresh: the study/);
        const refused = observe({...base, reply: {success: false, key: "no", data: {id: 3, name: "s", closed: null}}});
        expect(diagram.kindOf({...refused, from: "a", to: "a"}, [])).toBe("REFUSED BUT SHOWED; shows the study");
    });

    test("parts (STATES_SHARD): every event in exactly one part, parts of similar size, part checks only its events", () => {
        const {shardEvents, baseEvent} = require("../integration/states/lib/plan.js");
        const runs = [..."aaaaabbbccddeefg"].map((x, k) => ({label: k % 2 ? `${x} [study closed yes]` : `${x} (id=1)`}));
        const parts = [1, 2, 3].map((i) => shardEvents(runs, i, 3));
        const all = parts.flatMap((x) => [...x]).sort();
        expect(all).toEqual(["a", "b", "c", "d", "e", "f", "g"]);
        const sizes = parts.map((x) => runs.filter((r) => x.has(baseEvent(r.label))).length);
        expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(2);
        expect([1, 2, 3].map((i) => [...shardEvents(runs, i, 3)])).toEqual(parts.map((x) => [...x]));

        const {eventKeysOf} = require("../integration/states/lib/events.js");
        const d = {keyed: false, columns: ["x"], arrows: [{event: "a", hash: "h1", key: "k1"}, {event: "b [study closed yes]", hash: "h2", key: "k2"},
            {event: "c [after a]", hash: "h3", key: "k3"}],
        refusals: [{key: "a | student | no", hash: "r1"}]};
        const approved = {keyed: false, columns: ["y"], arrows: [{events: eventKeysOf("a"), hash: "h1", answer: "allowed"},
            {events: eventKeysOf("c"), hash: "h9", answer: "allowed"}, {events: eventKeysOf("c [after a]"), hash: "h3", answer: "allowed"}],
        refusals: [{events: eventKeysOf("a"), hash: "r1"}, {events: eventKeysOf("c"), hash: "r9"}]};
        // Full run: b's arrow is new, c's arrow and refusal are gone, columns changed.
        expect(diagram.compare(d, approved).problems).toHaveLength(4);
        // Part with a only: nothing to complain about.
        expect(diagram.compare(d, approved, new Set(["a"])).problems).toEqual([]);
        // Part with b: only b's new arrow.
        expect(diagram.compare(d, approved, new Set(["b"])).problems).toEqual([expect.stringMatching(/^new arrow/)]);
        // Part with c but without a: the pair "c [after a]" did not run there, so it is not expected.
        const partC = {...d, arrows: [], refusals: []};
        expect(diagram.compare(partC, approved, new Set(["c"])).problems).toEqual([expect.stringMatching(/gone/), expect.stringMatching(/refusal changed \(gone\)/)]);
    });

    test("approval after a part of the run keeps every other event's answers; no event names in the file", () => {
        const {merge} = require("../integration/states/lib/approval.js");
        const {eventKeysOf, labelKey} = require("../integration/states/lib/events.js");
        const prior = {table: "t", keyed: false, columns: ["x"],
            arrows: [{events: eventKeysOf("a"), hash: "ha", answer: "allowed"}, {events: eventKeysOf("b"), hash: "hb", answer: "should not exist"},
                {events: eventKeysOf("b [after a]"), hash: "hba", answer: "allowed"}],
            refusals: [{label: labelKey("a"), events: eventKeysOf("a"), hash: "ra"}, {label: labelKey("b"), events: eventKeysOf("b"), hash: "rb"}]};
        // A part that ran only b: b's arrows are replaced, a's and the pair "b [after a]" (a did not run) stay.
        const d = {table: "t", keyed: false, columns: [], partialEvents: ["b"],
            arrows: [{id: "n1", event: "b (with x = true)", hash: "hb2"}], refusals: [{key: "b (with x = true) | student | no", hash: "rb2"}]};
        const {approved} = merge(d, {n1: "allowed"}, prior, "Ita");
        expect(approved.columns).toEqual(["x"]);
        expect(approved.arrows.map((x) => `${x.hash} ${x.answer}`)).toEqual(["ha allowed", "hb2 allowed", "hba allowed"]);
        expect(approved.refusals.map((r) => r.hash).sort()).toEqual(["ra", "rb", "rb2"]);
        // The file holds keys, never event names.
        expect(JSON.stringify(approved)).not.toMatch(/"(a|b|b \(with x = true\))"/);
        // The first approval of a table needs a full run.
        expect(merge(d, {}, null, "Ita").errors).toEqual([expect.stringMatching(/first approval/)]);
    });

    test("text and number columns: declared values, or what the code compares them with", () => {
        const states = require("../integration/states/lib/states.js");
        const c = states.candidates("lamp");
        expect(c.find((x) => x.column === "mode")).toEqual(expect.objectContaining({type: "TEXT", values: ["off", "dim", "bright"]}));
        // Not declared, but compared with "gold" in the code: that text, and every other value.
        expect(c.find((x) => x.column === "color")).toEqual(expect.objectContaining({type: "TEXT", values: ["gold", "(other value)", "empty"]}));
        // A named constant is shown by its name and written as its number.
        expect(c.find((x) => x.column === "size")).toEqual(expect.objectContaining({type: "TEXT", values: ["BIG", "(other value)", "empty"]}));
        expect(states.rawState("lamp", {size: "BIG"})).toEqual({size: 2});
        expect(states.rawState("lamp", {size: "(other value)"})).toEqual({size: 3});
        // What is written for each: the value itself, a value no check compares with, or nothing.
        expect(states.rawState("lamp", {color: "(other value)", mode: "dim", on: "yes"})).toEqual({color: "state explorer other value", mode: "dim", on: "yes"});
    });

    test("server memory: shapes of the server's own fields, numbers and class objects left out", () => {
        const memory = require("../integration/states/lib/memory.js");
        class Socket {}
        const server = {activeRecordings: {}, db: new Socket(), started: Date.now(), cache: new Map()};
        const a = memory.snapshot(server);
        server.started += 1000; // a number (time, counter): not a change
        server.db.extra = 1; // inside a class object: not looked at
        expect(memory.changed(a, memory.snapshot(server))).toEqual([]);
        server.activeRecordings.s1 = {claimedAt: 5, recordingId: null, recorder: new Socket()};
        server.cache.set("k", 1);
        expect(memory.changed(a, memory.snapshot(server))).toEqual(["activeRecordings", "cache"]);
        expect(memory.snapshot(server)).toEqual(memory.snapshot(server));
    });

    test("pair runs: writes of the still running earlier event are not the later event's", () => {
        const obs = (event, reply, otherTables) => ({event, who: "student", from: "a", to: "a", reply, crash: false, changed: [], newRows: [],
            otherRows: [], otherTables, changedRefs: [], madeRefs: "", readsRow: false, leftOut: [], noInputs: false, unpredicted: [], shows: [], sent: [], memory: []});
        const d = diagram.build({stateColumns: [], observations: [
            obs("recorderDelete", "errors.users.adminAccessRequired", []),
            obs("recorderDelete [after recorderStart]", "errors.users.adminAccessRequired", ["trace made"]),
            obs("recorderImport", "errors.users.adminAccessRequired", []),
            obs("recorderImport [after recorderStart]", "success", ["trace made"]),
        ]});
        const kinds = Object.fromEntries(d.arrows.map((a) => [a.event, a.kind]));
        // Same answer as without recorderStart: the trace is the recording's, not a refused change.
        expect(kinds["recorderDelete [after recorderStart]"]).toBe("refused; while recorderStart is active: touches trace made");
        // A different answer: a real effect of the pair, shown as it is.
        expect(kinds["recorderImport [after recorderStart]"]).toMatch(/^done; touches trace made/);
    });

    test("memory in module variables that the code changes is listed", () => {
        expect(code.moduleMemory()).toEqual([{where: "webserver/sockets/lamp.js:3", name: "switches"}]);
    });

    test("same input, same output, also after a fresh load", () => {
        const once = JSON.stringify([states.stateColumns("lamp"), states.eventsOf("lamp"), plan("lamp", ["lamp"])]);
        jest.resetModules();
        const again = require("../integration/states/lib/states.js");
        const againPlan = require("../integration/states/lib/plan.js").plan;
        expect(JSON.stringify([again.stateColumns("lamp"), again.eventsOf("lamp"), againPlan("lamp", ["lamp"])])).toBe(once);
    });
});
