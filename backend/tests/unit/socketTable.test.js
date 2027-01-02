/**
 * Guard rails for the socket table parser (tests/integration/table). They keep the parser from drifting
 * when someone, or an agent, teaches it a new pattern. See tests/integration/table/README.md.
 */
const fs = require("node:fs");
const path = require("node:path");
const DIR = path.join(__dirname, "../integration/table");
const {buildTable, socketNames} = require(path.join(DIR, "parser.js"));
const recognizers = require(path.join(DIR, "recognizers"));
const {sum} = require(path.join(DIR, "lock.js"));

describe("socket table parser", () => {
    test("the core is unchanged, or core.lock was updated on purpose", () => {
        expect(sum()).toBe(fs.readFileSync(path.join(DIR, "core.lock"), "utf8"));
    });

    test("every recognizer has a kind, a match function and at least one example", () => {
        for (const r of recognizers.list) {
            expect(["who", "input", "row", "file", "outside"]).toContain(r.kind);
            expect(typeof r.match).toBe("function");
            expect(r.examples?.length).toBeGreaterThan(0);
        }
    });

    describe.each(recognizers.list.filter((r) => r.examples?.length).map((r) => [r.name, r]))("recognizer %s", (name, r) => {
        test.each((r.examples ?? []).map((ex) => [ex.code, ex]))("names: %s", (code, ex) => {
            const ctx = {rowVars: {}, caught: new Set(), origins: (c) => [c], typesOf: () => ({}), ...ex.ctx};
            expect(recognizers.name(code, ex.negate, ctx)).toEqual({kind: r.kind, situation: ex.situation, recognizer: name});
        });
    });

    describe.each(socketNames().map((n) => [n]))("%s.js", (name) => {
        test("gives the same table twice", () => {
            expect(JSON.stringify(buildTable(name))).toBe(JSON.stringify(buildTable(name)));
        });
        test("matches its saved snapshot (run table.js --update-snapshots after an intended change)", () => {
            const saved = JSON.parse(fs.readFileSync(path.join(DIR, "snapshots", `${name}.json`), "utf8"));
            expect(buildTable(name)).toEqual(saved);
        });
    });

    test("there is a snapshot for every socket file, and no snapshot without one", () => {
        const saved = fs.readdirSync(path.join(DIR, "snapshots")).map((f) => f.replace(/\.json$/, "")).sort();
        expect(saved).toEqual(socketNames());
    });
});
