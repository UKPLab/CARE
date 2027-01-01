"use strict";
// Checksums of the core files. tests/unit/socketTable.test.js compares them with core.lock.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const CORE = ["parser.js", "recognizers/index.js"];
const sum = () => CORE.map((f) => `${crypto.createHash("sha256").update(fs.readFileSync(path.join(__dirname, f))).digest("hex")}  ${f}`).join("\n") + "\n";

if (require.main === module) {
    fs.writeFileSync(path.join(__dirname, "core.lock"), sum());
    console.log("core.lock updated. Only a person changes the core: say so in the pull request.");
}
module.exports = {sum};
