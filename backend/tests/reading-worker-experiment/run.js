#!/usr/bin/env node
'use strict';
/**
 * run.js — runs the model, nothing else.
 *
 * Asks the model to label every `if` item of one frozen input file, RUNS times,
 * and saves every answer plus the exact setup into a new folder under runs/.
 * Counting and scoring is done by report.js, so old runs can always be re-checked.
 *
 * Usage:
 *   node run.js --input study_session                 (uses config.json for everything else)
 *   node run.js --input study_session --model qwen2.5-coder-0.5b-instruct-mlx --runs 10 --shuffle
 *   node run.js --input study_session --prompt v1          (fixed-label baseline)
 *
 * Needs: Node 18+, LM Studio server running with the model loaded.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const HERE = __dirname;
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > -1 ? process.argv[i + 1] : d; };
const flag = (n) => process.argv.includes('--' + n);
const read = (p) => fs.readFileSync(path.join(HERE, p), 'utf8');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

const config = JSON.parse(read('config.json'));
const INPUT = arg('input');
if (!INPUT) { console.error('usage: node run.js --input <study_session|template> [--model M] [--runs N] [--shuffle]'); process.exit(2); }
const MODEL = arg('model', config.model);
const RUNS = Number(arg('runs', config.runs));
const SHUFFLE = flag('shuffle');
const PROMPT = arg('prompt', config.promptVersion);

const source = JSON.parse(read('inputs/source.json'));
const fileInfo = source.files[INPUT];
if (!fileInfo) { console.error(`unknown input "${INPUT}". Known: ${Object.keys(source.files).join(', ')}`); process.exit(2); }

const codeText = read(`inputs/${INPUT}.js`);
const codeLines = codeText.split('\n');
const itemsText = read(`inputs/${fileInfo.items}`);
const items = itemsText.trim().split('\n').map(JSON.parse).filter(i => i.kind === config.itemKind);
const promptText = read(`prompts/${PROMPT}.json`);
const prompt = JSON.parse(promptText);
const MODE = prompt.mode || 'fixed';
const LABELS = prompt.labels || {};

// --- prompt building -------------------------------------------------------
const fill = (lines, vars) => lines.join('\n').replace(/\{(\w+)\}/g, (_, k) => vars[k]);
const labelList = MODE === 'open' ? '' : Object.entries(LABELS).map(([k, v]) => `- ${k}: ${v}`).join('\n');
const SYSTEM = fill(prompt.system, { LABELS: labelList });

function context(item) {
  const n = config.contextLines, from = Math.max(1, item.line - n), to = Math.min(codeLines.length, item.line + n);
  const out = [];
  for (let l = from; l <= to; l++) out.push(`${l === item.line ? '>>' : '  '} ${String(l).padStart(4)}  ${codeLines[l - 1]}`);
  return out.join('\n');
}
const userMessage = (item) => fill(prompt.user, { EVENT: item.event, HANDLER: item.handler, LINE: item.line, CONDITION: item.condition, CONTEXT: context(item) });

const responseFormat = MODE === 'open'
  ? { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema: { type: 'object', properties: { label: { type: 'string' }, explanation: { type: 'string' } }, required: ['label', 'explanation'], additionalProperties: false } } }
  : { type: 'json_schema', json_schema: { name: 'label', strict: true, schema: { type: 'object', properties: { label: { type: 'string', enum: Object.keys(LABELS) } }, required: ['label'], additionalProperties: false } } };

// --- reproducible shuffle (seeded, so a shuffled run can be repeated exactly) ---
function mulberry32(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function seededShuffle(list, seed) { const r = mulberry32(seed), b = list.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; }

// --- setup record ------------------------------------------------------------
async function modelInfo() {
  try {
    const r = await fetch(`${config.server}/api/v0/models`);
    const j = await r.json();
    return (j.data || []).find(m => m.id === MODEL) || null;
  } catch { return null; }
}
function lmsVersion() {
  try { return execFileSync(path.join(os.homedir(), '.lmstudio/bin/lms'), ['version'], { encoding: 'utf8' }).trim(); } catch { return 'unknown'; }
}

async function ask(item) {
  const res = await fetch(`${config.server}/v1/chat/completions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODEL, temperature: config.temperature, seed: config.seed, max_tokens: MODE === 'open' ? (config.maxTokensOpen || 120) : config.maxTokens,
      response_format: responseFormat,
      messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: userMessage(item) }],
    }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  const raw = (await res.json()).choices[0].message.content;
  let label = null, explanation = null;
  try { const j = JSON.parse(raw); label = typeof j.label === 'string' ? j.label.trim() : null; explanation = j.explanation || null; } catch { /* rejected below */ }
  const ok = MODE === 'open'
    ? !!label && label.split(/\s+/).length <= (prompt.maxLabelWords || 6)
    : Object.prototype.hasOwnProperty.call(LABELS, label);
  return { raw, label, explanation, qc: ok ? 'ok' : 'rejected' };
}

(async () => {
  const info = await modelInfo();
  if (!info) { console.error(`Model "${MODEL}" not found on ${config.server}. Is the LM Studio server running?`); process.exit(1); }
  if (info.state && info.state !== 'loaded') { console.error(`Model "${MODEL}" is not loaded (state: ${info.state}). Load it in LM Studio first.`); process.exit(1); }

  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
  const runDir = path.join(HERE, 'runs', `${stamp}_${INPUT}_${MODEL}_${PROMPT}${SHUFFLE ? '_shuffled' : ''}`);
  fs.mkdirSync(runDir, { recursive: true });

  const setup = {
    startedAt: new Date().toISOString(),
    input: INPUT, inputFile: fileInfo.path, careCommit: fileInfo.lastCommit, careBlob: fileInfo.gitBlob,
    inputSha256: sha(codeText), itemsSha256: sha(itemsText), itemCount: items.length,
    model: MODEL, modelInfo: info, lmStudio: lmsVersion(),
    promptVersion: PROMPT, promptMode: MODE, promptSha256: sha(promptText),
    temperature: config.temperature, seed: config.seed, maxTokens: config.maxTokens, contextLines: config.contextLines,
    runs: RUNS, shuffle: SHUFFLE,
    machine: { platform: os.platform(), release: os.release(), cpu: os.cpus()[0]?.model, memoryGB: Math.round(os.totalmem() / 2 ** 30), node: process.version },
  };
  fs.writeFileSync(path.join(runDir, 'setup.json'), JSON.stringify(setup, null, 2));

  const out = fs.createWriteStream(path.join(runDir, 'answers.jsonl'));
  console.log(`run folder: ${path.relative(HERE, runDir)}`);
  console.log(`model=${MODEL} prompt=${PROMPT} (${MODE}) items=${items.length} runs=${RUNS} shuffle=${SHUFFLE}`);
  for (let run = 1; run <= RUNS; run++) {
    const order = SHUFFLE ? seededShuffle(items, config.seed + run) : items;
    for (const item of order) {
      const a = await ask(item);
      out.write(JSON.stringify({ run, id: item.id, line: item.line, label: a.label, explanation: a.explanation, qc: a.qc, raw: a.raw, at: new Date().toISOString() }) + '\n');
    }
    console.log(`  run ${run}/${RUNS} done`);
  }
  await new Promise(r => out.end(r));
  setup.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(runDir, 'setup.json'), JSON.stringify(setup, null, 2));
  console.log(`\nNext: node report.js ${path.relative(HERE, runDir)}`);
})().catch(e => { console.error(e.message); process.exit(1); });
