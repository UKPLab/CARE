// Checks the state explorer's code reading on tiny example files where the right answer is obvious.
// The expected answers were written before the program was run on these files.
const path = require("node:path");

process.env.STATES_ROOT = path.join(__dirname, "fixtures/states");
const states = require("../integration/states/lib/states.js");
const code = require("../integration/states/lib/code.js");

describe("state explorer on example files", () => {
    test("finds the state columns and drops the rest with a reason", () => {
        const {states: found, dropped} = states.stateColumns("lamp");
        expect(found.map((s) => s.column)).toEqual(["on", "brokenAt", "deleted"]);
        const reasons = Object.fromEntries(dropped.map((d) => [d.column, d.reason]));
        expect(reasons.boughtAt).toMatch(/only set when the row is made/);
        expect(reasons.dusty).toBe("never checked");
        expect(reasons.color).toBeUndefined(); // text columns are not looked at
    });

    test("knows what each event writes, with MetaModel's side effect", () => {
        const byEvent = Object.fromEntries(states.eventsOf("lamp").filter((e) => !e.generic).map((e) => [e.event, e.writes[0].columns]));
        expect(byEvent.lampOn).toEqual({on: "yes"});
        expect(byEvent.lampOff).toEqual({on: "no"});
        expect(byEvent.lampBreak).toEqual({brokenAt: "set", dusty: "yes"});
        expect(byEvent.lampRemove).toEqual({deleted: "yes", deletedAt: "set"});
        expect(byEvent.lampAdd).toEqual({on: "no", boughtAt: "set", color: "any"});
        expect(byEvent.lampList).toBeUndefined(); // reads only
    });

    test("reads the inputs of a handler", () => {
        expect(code.inputsOf("lamp", "turnOn")).toEqual(["lampId"]);
        expect(code.inputsOf("lamp", "paint")).toEqual(["color", "lampId"]);
    });

    test("same input, same output", () => {
        const once = JSON.stringify([states.stateColumns("lamp"), states.eventsOf("lamp")]);
        jest.resetModules();
        const again = require("../integration/states/lib/states.js");
        expect(JSON.stringify([again.stateColumns("lamp"), again.eventsOf("lamp")])).toBe(once);
    });
});
