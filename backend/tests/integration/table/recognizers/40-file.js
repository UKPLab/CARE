"use strict";
// A file on disk.
module.exports = {
    kind: "file",
    examples: [{code: "fs.existsSync(filePath)", negate: true, situation: "the file is missing: fs.existsSync(filePath)"}],
    match(code, negate) {
        if (!/\bfs\.\w+|existsSync|readFileSync|statSync/.test(code)) return null;
        return negate ? `the file is missing: ${code}` : `the file exists: ${code}`;
    },
};
