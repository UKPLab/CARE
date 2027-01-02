"use strict";
/**
 * Turns a parser row into one plain sentence, by fixed rules (no AI): the same row always gives the same
 * sentence. It only rewords; it adds nothing and never says what should happen. A part it cannot
 * reword fully keeps the code words it could not translate, so nothing is hidden.
 *
 * Not part of the locked core (core.lock): changing the wording changes no table row.
 */

/** participantSocketIds -> participant socket ids, study_session -> study session. */
const words = (name) => name.replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2").toLowerCase();

/** A code expression in words, as far as the fixed rules go. */
function expr(code) {
    let t = code.trim();
    // Outer brackets and a leading "not".
    while (/^\((.*)\)$/.test(t) && balanced(t.slice(1, -1))) t = t.slice(1, -1).trim();
    const or = split(t, "||");
    if (or.length > 1) return or.map(expr).join(", or ");
    const and = split(t, "&&");
    // An "or" inside an "and" keeps its brackets, so that the meaning stays the same.
    if (and.length > 1) return and.map((x) => (split(bare(x), "||").length > 1 ? `(${expr(x)})` : expr(x))).join(", and ");
    if (t.includes("=>")) return t; // a callback: the rules do not read it
    if (t.startsWith("!") && !t.startsWith("!=")) {
        const inner = t.slice(1).trim();
        const group = split(bare(inner), "||").length > 1 || split(bare(inner), "&&").length > 1;
        return group ? `not (${expr(inner)})` : `not ${expr(inner)}`;
    }
    const isArray = t.match(/^Array\.isArray\((.+)\)$/);
    if (isArray) return `${term(isArray[1])} is a list`;
    const type = t.match(/^typeof (.+?) (===|!==) ["'](\w+)["']$/);
    if (type) return `${term(type[1])} ${type[2] === "!==" ? "is not" : "is"} ${/^[aeiou]/.test(type[3]) ? "an" : "a"} ${type[3]}`;
    const cmp = t.match(/^(.+?)\s*(===|!==|==|!=|>=|<=|>|<)\s*(.+)$/);
    if (cmp) {
        const [, a, op, b] = cmp;
        if (/^(null|undefined)$/.test(b)) return `${term(a)} ${op.startsWith("!") ? "is given" : "is empty"}`;
        const say = {"===": "is", "==": "is", "!==": "is not", "!=": "is not", ">=": "is at least", "<=": "is at most", ">": "is more than", "<": "is less than"}[op];
        return `${term(a)} ${say} ${term(b)}`;
    }
    const re = t.match(/^(\/.+\/\w*)\.test\((.+)\)$/);
    if (re && balanced(re[2])) return `${term(re[2])} matches the pattern ${re[1]}`;
    const inc = t.match(/^(.+)\.includes\((.+)\)$/);
    if (inc) return `${term(inc[1])} contains ${term(inc[2])}`;
    const exists = t.match(/^fs\.existsSync\((.+)\)$/);
    if (exists) return `the file ${term(exists[1])} exists`;
    return term(t);
}

/** One value in words: data.x -> x in the message, this.models["t"].y -> t's y, "a" -> "a". */
function term(code) {
    let t = code.trim();
    if (/^(['"]).*\1$/.test(t)) return `"${t.slice(1, -1)}"`;
    if (/^-?\d+(\.\d+)?$/.test(t)) return t;
    if (t === "true" || t === "false") return t === "true" ? "yes" : "no";
    if (t === "this.userId") return "the sender";
    t = t.replace(/\bthis\.userId\b/g, "senderId"); // keep "the sender" apart from a row's userId
    if (/^(Date\.now\(\)|new Date\(\))$/.test(t)) return "now";
    const date = t.match(/^new Date\((.+)\)$/);
    if (date) return term(date[1]);
    t = t.replace(/\bdata\[['"](\w+)['"]\]/g, "data.$1");
    t = t.replace(/\bthis\.models\[['"](\w+)['"]\]\./g, (_, m) => `${m}.`).replace(/\bthis\./g, "");
    // Type conversions read as their value; Number.isInteger as a whole number.
    const conv = t.match(/^(Number|String|Boolean|parseInt|parseFloat)\((.+)\)$/);
    if (conv && balanced(conv[2])) return term(conv[2]);
    const int = t.match(/^Number\.isInteger\((.+)\)$/);
    if (int && balanced(int[1])) return `${term(int[1])} is a whole number`;
    // Any other simple call: its name and its arguments in words, "check document access (document's id)".
    const call = t.match(/^([A-Za-z_][\w.]*)\((.*)\)$/);
    if (call && balanced(call[2]) && !call[2].includes("=>")) {
        const args = split(call[2], ",").map((a) => term(a));
        const name = call[1].split(".").filter((x) => x !== "this").map(words).join(" ");
        return args.length ? `${name} (${args.join(", ")})` : name;
    }
    const len = t.match(/^(.+)\.length$/);
    if (len) return `the number of ${term(len[1])}`;
    const dataField = t.match(/^data\.([\w.]+)$/);
    if (dataField) return `${words(dataField[1].split(".").join(" "))} in the message`;
    if (/^[a-z]\.\w/.test(t)) return `an item's ${term(t.slice(2))}`; // a one-letter loop variable
    if (/^[\w.]+$/.test(t)) return t.split(".").filter((x) => x !== "dataValues").map(words).join("'s ").replace(/'s _previous data values's /, " before the change, ");
    return t; // code the rules do not cover stays as it is
}

/** The expression without its outer brackets. */
function bare(code) {
    let t = code.trim();
    while (/^\((.*)\)$/.test(t) && balanced(t.slice(1, -1))) t = t.slice(1, -1).trim();
    return t;
}

/** Splits on a top-level operator (not inside brackets or strings). */
function split(t, op) {
    const out = [];
    let depth = 0, quote = null, last = 0;
    for (let i = 0; i < t.length; i++) {
        const c = t[i];
        if (quote) { if (c === quote && t[i - 1] !== "\\") quote = null; continue; }
        if (c === "'" || c === '"' || c === "`") quote = c;
        else if ("([{".includes(c)) depth++;
        else if (")]}".includes(c)) depth--;
        else if (depth === 0 && t.startsWith(op, i)) { out.push(t.slice(last, i)); last = i + op.length; i += op.length - 1; }
    }
    out.push(t.slice(last));
    return out.map((x) => x.trim()).filter(Boolean);
}

const balanced = (t) => split(`${t}`, "\u0000").length === 1 && [...t].reduce((d, c) => (d < 0 ? d : d + ("([{".includes(c) ? 1 : ")]}".includes(c) ? -1 : 0)), 0) === 0;

/** One part of a row ("a user who is not an admin", "input data.x: not: y", ...) in words. */
function part(situation) {
    let s = situation.trim();
    let m;
    if ((m = s.match(/^input data\.([\w.]+): (.+)$/))) return `${words(m[1].split(".")[0])} in the message: ${part(m[2])}`;
    if ((m = s.match(/^input ([\w.]+): (.+)$/))) return `${words(m[1])} in the message: ${part(m[2])}`;
    if ((m = s.match(/^not: ([\w.]+|data\[['"]\w+['"]\])$/))) return `${term(m[1])} is missing`;
    if ((m = s.match(/^not: (.+)$/))) return `not (${expr(m[1])})`;
    if ((m = s.match(/^data\.([\w.]+) is (missing|given)$/))) return `the message ${m[2] === "missing" ? "has no" : "has"} ${words(m[1].split(".").join(" "))}`;
    if ((m = s.match(/^(.+), through (.+)$/))) return `${part(m[1])} (through ${expr(m[2])})`;
    if ((m = s.match(/^number of (\w+) rows: (.+)$/))) return `the number of ${words(m[1])} rows: ${expr(m[2])}`;
    if ((m = s.match(/^(\w+)\.(\w+) compared with now: (.+)$/))) return `the ${words(m[1])}'s ${words(m[2])} compared with now: ${expr(m[3])}`;
    if ((m = s.match(/^the file is missing: (.+)$/))) return `the file is missing (${expr(m[1])})`;
    if ((m = s.match(/^a user for whom (.+) (fails|passes)$/))) return `a user for whom the check ${expr(m[1])} ${m[2]}`;
    if ((m = s.match(/^another user: (.+)$/))) return `another user (${expr(m[1])})`;
    if ((m = s.match(/^(\w+)\.(\w+) is (set|empty|true|false)$/))) return `the ${words(m[1])}'s ${words(m[2])} is ${m[3] === "true" ? "yes" : m[3] === "false" ? "no" : m[3]}`;
    // Already in words (from a recognizer): keep it.
    if (/^[a-z][a-z .,'()-]*$/i.test(s) && !/[=!<>&|[\]]/.test(s) && !/\w\.\w/.test(s)) return s;
    return expr(s);
}

/** The sentence of a whole row: its parts, joined. */
function sentence(row) {
    if (row.kind === "normal") return "None of the other situations: the usual case.";
    const text = row.parts.map((p) => part(p.situation)).join(", and ");
    return `${text[0].toUpperCase()}${text.slice(1)}.`.replace(/^"(\w)/, (_, c) => `The field "${c}`);
}

/** True if the sentence still holds code the rules did not translate. */
const hasCode = (text) => /===|!==|&&|\|\||\[['"]|\bthis\.|=>|\w\(|\{\s*\}/.test(text);

module.exports = {sentence, part, expr, hasCode};
