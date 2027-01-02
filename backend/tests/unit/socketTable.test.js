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

describe("plain sentences for table rows (say.js)", () => {
    const {sentence, hasCode} = require("../integration/table/say.js");
    const {buildTable, socketNames} = require("../integration/table/parser.js");

    test("fixed rules: known parts in words, nothing added", () => {
        const row = (...situations) => ({kind: "input", parts: situations.map((s) => ({situation: s}))});
        expect(sentence(row("a user who is not an admin"))).toBe("A user who is not an admin.");
        expect(sentence(row("input data.traces: not: t.action"))).toBe("Traces in the message: an item's action is missing.");
        expect(sentence(row("data.templateId is missing"))).toBe("The message has no template id.");
        expect(sentence(row("study.closed is set", "the study_step does not exist"))).toBe("The study's closed is set, and the study_step does not exist.");
        expect(sentence(row('input data.recording: typeof source !== "object"'))).toBe("Recording in the message: source is not an object.");
        // Brackets stay where the meaning needs them; "the sender" stays apart from a row's user id.
        expect(sentence(row("(a || b) && !c"))).toBe("(a, or b), and not c.");
        expect(sentence(row("!(a && b)"))).toBe("Not (a, and b).");
        expect(sentence(row("existingRow.userId !== Number(this.userId)"))).toBe("Existing row's user id is not sender id.");
        // A callback the rules cannot read stays as code, so nothing is hidden.
        expect(hasCode(sentence(row("not: docs.find((d) => d.type === PDF)")))).toBe(true);
    });

    test("every row of every socket file gets a sentence, the same twice; at most 10% keep code", () => {
        let rows = 0;
        let withCode = 0;
        for (const name of socketNames()) {
            for (const e of buildTable(name).events) {
                for (const r of e.rows) {
                    const s = sentence(r);
                    expect(s).toMatch(/^\S.*\.$/);
                    expect(sentence(r)).toBe(s);
                    rows++;
                    if (hasCode(s)) withCode++;
                }
            }
        }
        expect(withCode / rows).toBeLessThanOrEqual(0.1); // about 9% keep code the rules cannot read
    });
});
