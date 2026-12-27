"use strict";
/**
 * First step for a new map: lists what a socket file offers, without judging it.
 *   npm run behaviour:scan -- study_session
 * The lists come from the code text. They are a checklist for the map, not a proof.
 */
const fs = require("node:fs");
const path = require("node:path");
const {events, SOCKETS} = require("./lib/gaps.js");

const WRITES = "add|create|bulkCreate|update|updateById|upsert|deleteById|destroy|increment|duplicate\\w*|copy\\w*";
const name = process.argv[2];
const file = path.join(SOCKETS, `${name}.js`);
if (!name || !fs.existsSync(file)) {
    console.error("Usage: npm run behaviour:scan -- <file name in webserver/sockets, without .js>");
    process.exit(1);
}

/** Lines that write to a table through this.models / db.models: [{table, line, text}] */
function writes(source) {
    const pattern = new RegExp(`models(?:\\[["'](\\w+)["']\\]|\\.(\\w+))\\s*\\.(?:${WRITES})\\(`);
    return source.split("\n").flatMap((text, i) => {
        const m = text.match(pattern);
        return m ? [{table: m[1] || m[2], line: i + 1, text: text.trim().slice(0, 110)}] : [];
    });
}

const source = fs.readFileSync(file, "utf8");
const own = writes(source);
const tables = [...new Set(own.map((w) => w.table))];

console.log(`Events in ${name}.js. Each one needs an action in the map, or a reason in "skip":`);
events(source).forEach((e) => console.log(`  ${e}`));
console.log(`\nTables that ${name}.js writes: ${tables.join(", ") || "none found"}`);
own.forEach((w) => console.log(`  ${name}.js:${w.line}  ${w.text}`));
console.log("\nOther socket files that write to the same tables. Add the ones that can break a rule:");
for (const f of fs.readdirSync(SOCKETS).filter((x) => x.endsWith(".js") && x !== `${name}.js`)) {
    writes(fs.readFileSync(path.join(SOCKETS, f), "utf8")).filter((w) => tables.includes(w.table))
        .forEach((w) => console.log(`  ${f}:${w.line}  ${w.text}`));
}
console.log("  app.js  \"appDataUpdate\" can write to every table whose access rules allow it");
