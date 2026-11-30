#!/usr/bin/env node
'use strict';
/**
 * report.js — computes the numbers from a saved run. Never asks the labelling model.
 *
 * Fixed-label runs (prompt v1, the baseline):
 *   node report.js runs/<folder>                               consistency
 *   node report.js runs/<folder> --labels labels/template.csv  + accuracy (CSV columns: Item, Label, [Set])
 *
 * Open runs (prompt v2-open, the main experiment):
 *   node report.js runs/<folder>                               consistency: exact, normalised, meaning
 *   node report.js runs/<folder> --labels labels/template.csv  + writes runs/<folder>/review.csv:
 *                                                                model answer next to your blind Description,
 *                                                                with an empty "Right? (y/n)" column for you
 *   node report.js runs/<folder> --review runs/<folder>/review.csv   accuracy from your y/n marks
 *
 * "Meaning" consistency uses the embedding model in config.json (LM Studio must be running).
 */
const fs = require('fs');
const path = require('path');

const HERE = __dirname;
const config = JSON.parse(fs.readFileSync(path.join(HERE, 'config.json'), 'utf8'));
const runDir = process.argv[2];
if (!runDir || runDir.startsWith('--')) { console.error('usage: node report.js runs/<folder> [--labels labels/<file>.csv] [--review <review.csv>]'); process.exit(2); }
const opt = (n) => { const i = process.argv.indexOf('--' + n); return i > -1 ? process.argv[i + 1] : null; };
const labelsFile = opt('labels'), reviewFile = opt('review');

const setup = JSON.parse(fs.readFileSync(path.join(runDir, 'setup.json'), 'utf8'));
const answers = fs.readFileSync(path.join(runDir, 'answers.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
const MODE = setup.promptMode || 'fixed';
const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const pct = (a, b) => `${a}/${b} (${(100 * a / b).toFixed(1)}%)`;

// group per item
const firsts = [], byItem = {};
for (const a of answers) { if (!byItem[a.id]) { byItem[a.id] = []; firsts.push(a); } byItem[a.id].push(a); }
firsts.sort((x, y) => x.line - y.line);
const runsDone = Math.max(...answers.map(a => a.run));

(async () => {
  console.log(`Run:     ${path.basename(path.resolve(runDir))}`);
  console.log(`Model:   ${setup.model}   prompt ${setup.promptVersion} (${MODE})   temperature ${setup.temperature}   seed ${setup.seed}   shuffle ${setup.shuffle}`);
  console.log(`Input:   ${setup.inputFile} @ ${(setup.careCommit || '').slice(0, 9)}   ${firsts.length} items × ${runsDone} runs`);
  console.log(`QC:      ${answers.filter(a => a.qc !== 'ok').length} of ${answers.length} answers rejected\n`);

  const pick = {};   // representative answer per item (most common normalised label)
  let exact = 0, normal = 0, agreeN = 0;
  const rows = [];
  for (const f of firsts) {
    const list = byItem[f.id];
    const ex = new Set(list.map(a => a.label));
    const counts = {};
    for (const a of list) { const k = a.qc === 'ok' ? norm(a.label) : 'REJECTED'; counts[k] = (counts[k] || 0) + 1; }
    const [top, topN] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    const rep = list.find(a => norm(a.label) === top) || list[0];
    pick[f.id] = rep;
    if (ex.size === 1) exact++;
    if (Object.keys(counts).length === 1) normal++;
    agreeN += topN;
    rows.push({ f, counts, distinct: [...new Set(list.filter(a => a.qc === 'ok').map(a => norm(a.label)))] });
  }

  // meaning consistency (open mode only)
  let meaningOk = null;
  const minSim = {};
  if (MODE === 'open') {
    try {
      const texts = [...new Set(rows.flatMap(r => r.distinct))];
      const vec = await embed(texts);
      meaningOk = 0;
      for (const r of rows) {
        let m = 1;
        for (let i = 0; i < r.distinct.length; i++) for (let j = i + 1; j < r.distinct.length; j++) m = Math.min(m, cos(vec[r.distinct[i]], vec[r.distinct[j]]));
        minSim[r.f.id] = m;
        if (m >= config.meaningThreshold) meaningOk++;
      }
    } catch (e) { console.log(`(meaning consistency skipped: ${e.message})\n`); }
  }

  console.log(`  item                         line  answers across ${runsDone} runs${MODE === 'open' ? '   [lowest meaning similarity]' : ''}`);
  for (const r of rows) {
    const mark = Object.keys(r.counts).length === 1 ? ' ' : (minSim[r.f.id] !== undefined && minSim[r.f.id] >= config.meaningThreshold ? '~' : '!');
    const sim = minSim[r.f.id] !== undefined && Object.keys(r.counts).length > 1 ? `   [${minSim[r.f.id].toFixed(2)}]` : '';
    console.log(`${mark} ${r.f.id.padEnd(27)}${String(r.f.line).padStart(4)}  ${Object.entries(r.counts).map(([k, v]) => `"${k}" ×${v}`).join(', ')}${sim}`);
  }
  const n = firsts.length;
  console.log(`\nConsistency  (! = differs, ~ = differs in words but same meaning)`);
  console.log(`  exact text:   ${pct(exact, n)} items identical in all runs`);
  console.log(`  normalised:   ${pct(normal, n)} items identical after lowercasing / punctuation`);
  if (meaningOk !== null) console.log(`  meaning:      ${pct(meaningOk, n)} items whose answers are all similar ≥ ${config.meaningThreshold} (${config.embeddingModel})`);
  console.log(`  agreement:    ${pct(agreeN, answers.length)} answers equal to their item's most common (normalised) answer`);

  // ---- accuracy -------------------------------------------------------------
  if (labelsFile && MODE === 'fixed') {
    const { hand } = readLabels(labelsFile, 'label');
    accuracy(firsts.filter(f => hand[f.id]).map(f => ({ f, right: norm(pick[f.id].label) === norm(hand[f.id].value), set: hand[f.id].set, note: `model "${pick[f.id].label}", you "${hand[f.id].value}"` })));
  }
  if (labelsFile && MODE === 'open') {
    const { hand } = readLabels(labelsFile, 'description');
    const out = [['Item', 'Set', 'Line', 'Model label', 'Model explanation', 'Your description', 'Right? (y/n)']];
    for (const f of firsts) {
      const h = hand[f.id]; if (!h) continue;
      out.push([f.id, h.set, f.line, pick[f.id].label, pick[f.id].explanation || '', h.value, '']);
    }
    const file = path.join(runDir, 'review.csv');
    fs.writeFileSync(file, out.map(r => r.map(csvCell).join(',')).join('\n') + '\n');
    console.log(`\nReview sheet written: ${file}`);
    console.log(`Fill the last column with y or n, then: node report.js ${runDir} --review ${file}`);
  }
  if (reviewFile) {
    const rowsR = parseCsv(fs.readFileSync(reviewFile, 'utf8'));
    const head = rowsR.shift().map(h => h.trim().toLowerCase());
    const iI = head.indexOf('item'), iS = head.indexOf('set'), iR = head.findIndex(h => h.startsWith('right'));
    const marked = rowsR.filter(r => /^[yn]/i.test((r[iR] || '').trim()));
    accuracy(marked.map(r => ({ f: { id: r[iI], line: '' }, right: /^y/i.test(r[iR].trim()), set: (r[iS] || 'all').trim(), note: 'marked wrong by you' })));
    const unmarked = rowsR.length - marked.length;
    if (unmarked) console.log(`  (${unmarked} rows not marked yet)`);
  }
})().catch(e => { console.error(e.message); process.exit(1); });

function accuracy(list) {
  const groups = {};
  for (const x of list) { const g = groups[x.set || 'all'] ||= { right: 0, total: 0 }; g.total++; if (x.right) g.right++; }
  console.log(`\nAccuracy`);
  for (const [set, g] of Object.entries(groups)) console.log(`  ${set.padEnd(6)} ${pct(g.right, g.total)}`);
  const wrong = list.filter(x => !x.right);
  if (wrong.length) { console.log(`\nWrong`); for (const x of wrong) console.log(`  ${x.f.id}: ${x.note}`); }
}

function readLabels(file, valueCol) {
  const rows = parseCsv(fs.readFileSync(file, 'utf8'));
  const head = rows.shift().map(h => h.trim().toLowerCase());
  const iI = head.indexOf('item'), iV = head.indexOf(valueCol), iS = head.indexOf('set');
  if (iI < 0 || iV < 0) { console.error(`\n${file} needs columns "Item" and "${valueCol[0].toUpperCase() + valueCol.slice(1)}"`); process.exit(2); }
  const hand = {};
  for (const r of rows) if (r[iI] && r[iV] && r[iV].trim()) hand[r[iI].trim()] = { value: r[iV].trim(), set: iS > -1 ? (r[iS] || 'all').trim() : 'all' };
  return { hand };
}

async function embed(texts) {
  if (!texts.length) return {};
  const res = await fetch(`${config.server}/v1/embeddings`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: config.embeddingModel, input: texts }) });
  if (!res.ok) throw new Error(`embeddings HTTP ${res.status} — is ${config.embeddingModel} available in LM Studio?`);
  const data = (await res.json()).data;
  const out = {}; texts.forEach((t, i) => { out[t] = data[i].embedding; }); return out;
}
function cos(a, b) { let d = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; } return d / Math.sqrt(x * y); }
function csvCell(v) { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }
function parseCsv(text) {
  const out = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); out.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); out.push(row); }
  return out.filter(r => r.some(x => x !== ''));
}
