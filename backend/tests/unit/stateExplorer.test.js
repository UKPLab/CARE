// Checks the state explorer's code reading on small example files where the right answer is obvious.
// The example files say in their comments what the right answer is.
const path = require("node:path");

process.env.STATES_ROOT = path.join(__dirname, "fixtures/states");
const states = require("../integration/states/lib/states.js");
const code = require("../integration/states/lib/code.js");
const {plan} = require("../integration/states/lib/plan.js");
const diagram = require("../integration/states/lib/diagram.js");

const writesOf = (event) => (states.eventsOf("lamp").find((e) => e.event === event && !e.generic)?.writes ?? [])
    .map((w) => `${w.kind} ${w.method} ${JSON.stringify(w.columns)}`).sort();

describe("state explorer on example files", () => {
    test("finds the state columns and gives every other column a reason", () => {
        const {states: found, dropped} = states.stateColumns("lamp");
        expect(found.map((s) => s.column)).toEqual(["on", "brokenAt", "boughtAt", "deleted"]);
        const reasons = Object.fromEntries(dropped.map((d) => [d.column, d.reason]));
        expect(reasons).toEqual({
            dusty: "no check found",
            deletedAt: "no check found",
            color: "not looked at (type STRING)",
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
            ["appDataUpdate", "lampAdd", "lampBreak", "lampList", "lampOff", "lampOn", "lampPaint", "lampRemove", "lampRepair", "lampThrowAway"]);
        const generic = all.filter((e) => e.generic).map((e) => e.generic.create ? "make a row" : `${e.generic.column} ${e.generic.value}`);
        // The hook checks only state columns, so there is no extra "another value" run.
        expect(generic).toEqual(["on no", "on yes", "brokenAt empty", "brokenAt set", "boughtAt empty", "boughtAt set", "deleted no", "deleted yes", "make a row"]);
    });

    test("reads inputs written as data.x, data[\"x\"] and {x} = data", () => {
        expect(code.inputsOf("lamp", "turnOn")).toEqual(["lampId"]);
        expect(code.inputsOf("lamp", "turnOff")).toEqual(["lampId"]);
        expect(code.inputsOf("lamp", "smash")).toEqual(["lampId"]);
        expect(code.inputsOf("lamp", "paint")).toEqual(["color", "lampId"]);
    });

    test("the plan lists what it cannot run and what it leaves out", () => {
        const p = plan("lamp", ["lamp"]);
        expect(p.states).toHaveLength(1 + 2 ** 4); // no row yet + on, brokenAt, boughtAt, deleted (all checked)
        expect(p.runs.find((r) => r.event === "lampPaint").leftOut).toEqual(["color"]);
        expect(p.notRun).toEqual([]);
    });

    test("the CI check finds a new arrow, a gone arrow, and a person who gained an arrow", () => {
        const result = (who) => ({table: "lamp", stateColumns: [{column: "on"}], observations: [
            {event: "lampOn", who, from: "on no", to: "on yes", reply: "success", crash: false, changed: ["on"], newRows: [], otherRowsChanged: 0, leftOut: []},
        ]});
        const d1 = diagram.build(result("owner"));
        const approved = {columns: ["on"], arrows: d1.arrows.map((a) => ({hash: a.hash, key: a.key, answer: "allowed"}))};
        expect(diagram.compare(d1, approved).problems).toEqual([]);
        const d2 = diagram.build({...result("owner"), observations: [...result("owner").observations, ...result("stranger").observations]});
        const problems = diagram.compare(d2, approved).problems;
        expect(problems.some((x) => x.startsWith("new arrow"))).toBe(true);
        expect(problems.some((x) => x.startsWith("approved arrow is gone"))).toBe(true);
    });

    test("same input, same output, also after a fresh load", () => {
        const once = JSON.stringify([states.stateColumns("lamp"), states.eventsOf("lamp"), plan("lamp", ["lamp"])]);
        jest.resetModules();
        const again = require("../integration/states/lib/states.js");
        const againPlan = require("../integration/states/lib/plan.js").plan;
        expect(JSON.stringify([again.stateColumns("lamp"), again.eventsOf("lamp"), againPlan("lamp", ["lamp"])])).toBe(once);
    });
});
