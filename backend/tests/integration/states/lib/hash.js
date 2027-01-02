"use strict";
/** HMAC-SHA256 with STATES_KEY (plain SHA-256 without it, for local use only). */
const crypto = require("node:crypto");

const hashOf = (text, key = process.env.STATES_KEY) => (key
    ? crypto.createHmac("sha256", key).update(text).digest("hex")
    : crypto.createHash("sha256").update(text).digest("hex"));

module.exports = {hashOf};
