"use strict";
/** Order and numbers of the questions. The risky questions come first, because a person may stop early. */
const {questionsOf, coversOf, isBase} = require("./engine.js");

const LETTERS = "abcdef";
const VALUES = {y: "yes", yes: "yes", n: "no", no: "no", "?": "unsure", unsure: "unsure"};

/** [{number, title, risky, questions: [{...question, number, parts: [{letter, cover, text}]}]}] */
function batchesOf(map) {
    const pick = (risky) => map.batches.map((b) => ({title: b.title, risky, questions: b.questions.filter((q) => Boolean(q.risky) === risky)}))
        .filter((b) => b.questions.length);
    return [...pick(true), ...pick(false)].map((b, i) => ({
        ...b, number: i + 1,
        questions: b.questions.map((q, n) => ({
            ...q, number: n + 1,
            parts: coversOf(q).map((cover, k) => ({letter: LETTERS[k], cover, text: Array.isArray(q.covers) ? null : q.covers[cover]})),
        })),
    }));
}

/** The question as the developer reads it. One part needs no letter. */
function questionText(q) {
    return [`${q.number}. ${q.text}`, ...(q.parts.length > 1 ? q.parts.map((p) => `   ${p.letter}) ${p.text}`) : [])].join("\n");
}

/** "n" or "n b=y" -> [[cover, value]]. Null if a part has no answer or the text is not clear. */
function parseAnswer(q, text) {
    const out = new Map();
    for (const word of text.trim().toLowerCase().split(/[\s,]+/).filter(Boolean)) {
        const [left, right] = word.includes("=") ? word.split("=") : [null, word];
        const value = VALUES[right];
        const parts = q.parts.filter((p) => left === null || p.letter === left);
        if (!value || !parts.length) return null;
        parts.forEach((p) => out.set(p.cover, value));
    }
    return out.size === q.parts.length ? [...out] : null;
}

/** Plain words for a situation: "Copy a session for another student (who: ben, study: closed)" */
function label(map, name) {
    const [action, rest] = [name.slice(0, name.indexOf("/")), name.slice(name.indexOf("/") + 1)];
    if (rest === "normal") return `${map.actions[action].title} (normal case)`;
    const own = questionsOf(map).find((q) => coversOf(q).includes(name));
    const words = own && !Array.isArray(own.covers) ? own.covers[name] : null;
    return `${map.actions[action].title}${isBase(name) ? "" : ` (${rest.split("+").map((p) => p.replace("=", ": ")).join(", ")})`}${words ? ` – ${words}` : ""}`;
}

module.exports = {batchesOf, questionText, parseAnswer, label, VALUES};
