#!/usr/bin/env node
'use strict';
/**
 * Worker: labels every `if` item from the conveyor with ONE label, using a local
 * model in LM Studio. Each item is asked RUNS times with identical settings, so
 * consistency can be measured.
 *
 * Usage:
 *   node worker.js --items study_session.items.jsonl --source ~/CARE/backend/webserver/sockets/study_session.js
 *                  [--model qwen2.5-coder-3b-instruct-mlx] [--runs 10] [--shuffle] [--out results.jsonl]
 *
 * Needs: Node 18+, LM Studio server running on http://localhost:1234 with the model loaded.
 */
const fs = require('fs');
const path = require('path');

const arg = (name, def) => { const i = process.argv.indexOf('--' + name); return i > -1 ? process.argv[i + 1] : def; };
const flag = (name) => process.argv.includes('--' + name);
const expand = (p) => p.replace(/^~(?=\/)/, process.env.HOME);

const ITEMS = expand(arg('items', 'study_session.items.jsonl'));
const SOURCE = expand(arg('source', '~/CARE/backend/webserver/sockets/study_session.js'));
const MODEL = arg('model', 'qwen2.5-coder-3b-instruct-mlx');
const RUNS = Number(arg('runs', 10));
const SHUFFLE = flag('shuffle');
const OUT = arg('out', `results-${MODEL}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.jsonl`);
const URL = arg('url', 'http://localhost:1234/v1/chat/completions');
const PROMPT_VERSION = 'v1';

const LABELS = {
  'ownership': 'compares the owner of a row to the current user (this.userId)',
  'right (hasAccess)': 'checks a named right of the current user (hasAccess)',
  'admin': 'checks whether the current user is an admin (isAdmin)',
  'document-access': 'checks access to a document',
  'input-check': 'a field of the request data (data.*) is missing or invalid',
  'existence': 'a row that was looked up was not found',
  'state-check': 'a row is in the wrong state (closed, finished, draft, already done)',
  'business-rule': 'any other rule of the app (limits, allowed types, quotas)',
  'branch (not a check)': 'does not block anything; only chooses what happens next',
  'other': 'none of the above, or unsure',
};

const SYSTEM = [
  'You classify ONE if-condition from a socket handler of a Node.js web app (CARE).',
  'Answer with exactly one label from this list:',
  ...Object.entries(LABELS).map(([k, v]) => `- ${k}: ${v}`),
  'Reply only with JSON: {"label": "<label>"}.',
].join('\n');

const srcLines = fs.readFileSync(SOURCE, 'utf8').split('\n');
const items = fs.readFileSync(ITEMS, 'utf8').trim().split('\n').map(JSON.parse).filter(i => i.kind === 'if');

function context(item) {
  const from = Math.max(1, item.line - 5), to = Math.min(srcLines.length, item.line + 5);
  const out = [];
  for (let l = from; l <= to; l++) out.push(`${l === item.line ? '>>' : '  '} ${String(l).padStart(4)}  ${srcLines[l - 1]}`);
  return out.join('\n');
}

function userMessage(item) {
  return [
    `Event: ${item.event}   Handler: ${item.handler}`,
    `The if-condition to classify is on line ${item.line} (marked >>): if (${item.condition})`,
    '',
    context(item),
  ].join('\n');
}

const schema = {
  type: 'json_schema',
  json_schema: {
    name: 'label', strict: true,
    schema: { type: 'object', properties: { label: { type: 'string', enum: Object.keys(LABELS) } }, required: ['label'], additionalProperties: false },
  },
};

async function ask(item) {
  const res = await fetch(URL, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODEL, temperature: 0, seed: 42, max_tokens: 30,
      response_format: schema,
      messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: userMessage(item) }],
    }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  const data = await res.json();
  const raw = data.choices[0].message.content;
  let label = null;
  try { label = JSON.parse(raw).label; } catch { /* QC catches it */ }
  return { raw, label };
}

function shuffled(a) {
  const b = a.slice();
  for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; }
  return b;
}

(async () => {
  const out = fs.createWriteStream(OUT);
  const answers = {};
  console.log(`model=${MODEL} prompt=${PROMPT_VERSION} runs=${RUNS} items=${items.length} shuffle=${SHUFFLE}`);
  for (let run = 1; run <= RUNS; run++) {
    const order = SHUFFLE ? shuffled(items) : items;
    for (const item of order) {
      const { raw, label } = await ask(item);
      const qc = Object.prototype.hasOwnProperty.call(LABELS, label) ? 'ok' : 'REJECTED';
      (answers[item.id] ||= []).push(qc === 'ok' ? label : `!${raw}`);
      out.write(JSON.stringify({ run, id: item.id, line: item.line, label, qc, raw, model: MODEL, prompt: PROMPT_VERSION, seed: 42, temperature: 0, at: new Date().toISOString() }) + '\n');
    }
    process.stdout.write(`run ${run}/${RUNS} done\n`);
  }
  out.end();

  // Consistency report
  let consistent = 0, agree = 0, total = 0;
  console.log('\nitem                      line  labels (10 runs)');
  for (const item of items) {
    const a = answers[item.id];
    const counts = a.reduce((m, x) => (m[x] = (m[x] || 0) + 1, m), {});
    const top = Math.max(...Object.values(counts));
    if (Object.keys(counts).length === 1) consistent++;
    agree += top; total += a.length;
    console.log(`${item.id.padEnd(26)}${String(item.line).padStart(4)}  ${Object.entries(counts).map(([k, v]) => `${k} x${v}`).join(', ')}`);
  }
  console.log(`\nFully consistent items: ${consistent}/${items.length} (${(100 * consistent / items.length).toFixed(1)}%)`);
  console.log(`Agreement rate:         ${agree}/${total} (${(100 * agree / total).toFixed(1)}%)`);
  console.log(`Saved every answer to ${path.resolve(OUT)}`);
})().catch(e => { console.error(e.message); process.exit(1); });
