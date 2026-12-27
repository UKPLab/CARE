"use strict";
/**
 * First step for a new map: lists what a socket file offers, without judging it.
 *   npm run behaviour:scan -- study_session
 */
const fs = require("node:fs");
const path = require("node:path");
const {events, SOCKETS} = require("./lib/gaps.js");
const {otherWriters, ownTables} = require("./lib/writers.js");

const name = process.argv[2];
const file = path.join(SOCKETS, `${name}.js`);
if (!name || !fs.existsSync(file)) {
    console.error("Usage: npm run behaviour:scan -- <file name in webserver/sockets, without .js>");
    process.exit(1);
}
const socketFile = `webserver/sockets/${name}.js`;
const tables = ownTables(socketFile);

console.log(`Events in ${name}.js. Each one needs an action, or a reason in "skip":`);
events(fs.readFileSync(file, "utf8")).forEach((e) => console.log(`  ${e}`));
console.log(`\nTables that ${name}.js writes (all of them must be in "tables"): ${tables.join(", ") || "none found"}`);
console.log("\nOther places that write to these tables. Each one needs an action with \"via\", or a reason in \"skip\":");
otherWriters(socketFile, tables).forEach((w) => console.log(`  ${w.key}  (${w.tables.join(", ")}; line ${w.lines.join(", ")})`));
