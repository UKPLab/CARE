"use strict";
/**
 * First step for a new map: lists what a socket file offers, without judging it.
 *   npm run behaviour:scan -- study_session
 */
const fs = require("node:fs");
const path = require("node:path");
const {events, SOCKETS} = require("./lib/gaps.js");
const {otherWriters, ownTables, withoutComments} = require("./lib/writers.js");

const name = process.argv[2];
const file = path.join(SOCKETS, `${name}.js`);
if (!name || !fs.existsSync(file)) {
    console.error("Usage: npm run behaviour:scan -- <file name in webserver/sockets, without .js>");
    process.exit(1);
}
const socketFile = `webserver/sockets/${name}.js`;
const source = fs.readFileSync(file, "utf8");
const tables = ownTables(socketFile);
const through = ownTables(socketFile, {through: true});

// The models can copy and delete files too.
const modelSource = [...tables, ...through].filter((t) => t !== "*")
    .map((t) => fs.readFileSync(path.join(__dirname, "../../db/models", `${t}.js`), "utf8")).join("\n");

// The checks see the database, the reply, and e-mails. These files need something else.
const problems = [
    tables.includes("*") && "It writes to any table that a message names. Check it as a second way (\"via\") in the map of each table.",
    !tables.length && "It writes to no table that this script can find, so there is nothing to compare.",
    /\.request\(|\bRPC\b|rpcs?\[/i.test(withoutComments(source)) && "It asks another service. Moodle has a stand-in that records the message (\"moodle\" in \"happened\"). PDF and NLP do not run in the tests.",
    /\bfs\.|UPLOAD_PATH/.test(withoutComments(source + modelSource)) && "It reads or writes files, or a model that it uses does. The checks do not see files.",
    /setInterval\(|this\.\w+ = new Map\(|this\.\w+(?:Cache|Recordings?|Replays?)\b/.test(withoutComments(source)) && "It keeps data in memory or works with timers. The checks do not see that.",
    /isAdmin\(/.test(withoutComments(source)) && "It has rules for admins. Use the person \"ada\", who is an admin.",
].filter(Boolean);

console.log(`Events in ${name}.js. Each one needs an action, or a reason in "skip":`);
events(source).forEach((e) => console.log(`  ${e}`));
if (problems.length) console.log(`\nRead this first. The checks may not fit this file, or only a part of it:\n${problems.map((p) => `  ${p}`).join("\n")}`);
console.log(`\nTables that ${name}.js writes (all of them must be in "tables"): ${tables.join(", ") || "none found"}`);
if (through.length) console.log(`Tables that it writes through another model (one situation must do it, or a reason in "notTried"): ${through.join(", ")}`);
if (tables.length && !tables.includes("*")) {
    console.log("\nOther places that write to these tables. Each one needs an action with \"via\", or a reason in \"skip\":");
    otherWriters(socketFile, tables).forEach((w) => console.log(`  ${w.key}  (${w.tables.join(", ")}; line ${w.lines.join(", ")})`));
}
