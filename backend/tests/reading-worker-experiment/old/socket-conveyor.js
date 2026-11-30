#!/usr/bin/env node
'use strict';
/**
 * socket-conveyor: deterministic item list for one CARE socket file.
 *
 * For every handler registered with createSocket(...), it lists EVERY statement
 * inside the handler (nested ones too) as one item, with its line and code.
 * No AI, no keyword guessing: the parser walks the whole syntax tree, so the
 * same file always gives the same list.
 *
 * Usage: node socket-conveyor.js <socket-file.js> [--out items.jsonl]
 */
const fs = require('fs');
const path = require('path');
const parser = require('@babel/parser');
const traverse = require('@babel/traverse').default;

const file = process.argv[2];
if (!file) { console.error('usage: node socket-conveyor.js <socket-file.js> [--out items.jsonl]'); process.exit(2); }
const outIdx = process.argv.indexOf('--out');
const outFile = outIdx > -1 ? process.argv[outIdx + 1] : null;

const src = fs.readFileSync(file, 'utf8');
const lines = src.split('\n');
const ast = parser.parse(src, { sourceType: 'unambiguous', plugins: ['classProperties', 'classPrivateMethods', 'optionalChaining'] });

// 1. Registrations: createSocket("event", this.method, options, useTransaction)
const registrations = [];
traverse(ast, {
  CallExpression(p) {
    const c = p.node.callee;
    if (c.type === 'MemberExpression' && c.property.name === 'createSocket') {
      const [ev, fn, , tx] = p.node.arguments;
      if (ev && ev.type === 'StringLiteral' && fn && fn.type === 'MemberExpression') {
        registrations.push({
          event: ev.value,
          handler: fn.property.name,
          transaction: !!(tx && tx.type === 'BooleanLiteral' && tx.value),
          registeredAt: p.node.loc.start.line,
        });
      }
    }
  },
});

// 2. Class methods by name
const methods = {};
traverse(ast, {
  ClassMethod(p) {
    if (p.node.key.type === 'Identifier') methods[p.node.key.name] = p.node;
  },
});

// 3. Every statement inside each handler
const KIND = {
  ExpressionStatement: 'expression', VariableDeclaration: 'variable', IfStatement: 'if',
  ThrowStatement: 'throw', ReturnStatement: 'return', ForStatement: 'loop', ForOfStatement: 'loop',
  ForInStatement: 'loop', WhileStatement: 'loop', DoWhileStatement: 'loop', TryStatement: 'try',
  SwitchStatement: 'switch', BreakStatement: 'break', ContinueStatement: 'continue',
  BlockStatement: null, EmptyStatement: null,
};
const firstLine = (n) => lines[n.loc.start.line - 1].trim();

const items = [];
const handlers = [];
for (const reg of registrations) {
  const m = methods[reg.handler];
  if (!m) { handlers.push({ ...reg, start: null, end: null, missing: true }); continue; }
  const start = m.loc.start.line, end = m.loc.end.line;
  handlers.push({ ...reg, start, end });
  let n = 0;
  traverse(m.body, {
    noScope: true,
    Statement(p) {
      const kind = KIND[p.node.type];
      if (kind === null) return;
      n += 1;
      const item = {
        id: `${reg.event}#${n}`,
        event: reg.event,
        handler: reg.handler,
        line: p.node.loc.start.line,
        endLine: p.node.loc.end.line,
        kind: kind || p.node.type,
        code: firstLine(p.node),
      };
      if (p.node.type === 'IfStatement') {
        item.condition = src.slice(p.node.test.start, p.node.test.end).replace(/\s+/g, ' ');
      }
      items.push(item);
    },
    // nested function bodies (arrow callbacks) are walked too; they are part of the handler
  }, m);
}

// 4. QC: every non-blank, non-comment line of each handler body must be covered by some item
const qc = [];
for (const h of handlers.filter(h => !h.missing)) {
  const covered = new Set();
  for (const it of items.filter(i => i.handler === h.handler)) {
    for (let l = it.line; l <= it.endLine; l++) covered.add(l);
  }
  const uncovered = [];
  for (let l = h.start + 1; l < h.end; l++) {
    const t = lines[l - 1].trim();
    if (!t || t.startsWith('//') || t.startsWith('*') || t.startsWith('/*') || /^[}\])]+[;,]?$/.test(t)) continue;
    if (!covered.has(l)) uncovered.push(l);
  }
  qc.push({ handler: h.handler, uncovered });
}

const result = { file: path.basename(file), handlers, items, qc };
if (outFile) fs.writeFileSync(outFile, items.map(i => JSON.stringify(i)).join('\n') + '\n');

// Readable summary
console.log(`${result.file}: ${handlers.length} handlers, ${items.length} items`);
for (const h of handlers) {
  const c = items.filter(i => i.handler === h.handler).length;
  const q = qc.find(x => x.handler === h.handler);
  console.log(`  ${h.event.padEnd(28)} ${h.handler.padEnd(28)} L${h.start}-${h.end}  tx=${h.transaction ? 'yes' : 'no '}  items=${String(c).padStart(3)}  QC=${q && q.uncovered.length ? 'UNCOVERED ' + q.uncovered.join(',') : 'ok'}`);
}
fs.writeFileSync((outFile || 'items.jsonl').replace(/\.jsonl$/, '') + '.summary.json', JSON.stringify(result, null, 1));
