'use strict'
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')

function checkCmd(cmd, args) {
  try {
    const out = cp.execFileSync(cmd, args, { encoding: 'utf8', windowsHide: true, timeout: 8000 }).trim()
    return { ok: true, detail: out.split(/\r?\n/)[0].slice(0, 120) }
  } catch (e) {
    return {
      ok: false,
      detail: String(e.stderr || e.message || 'failed')
        .split(/\r?\n/)[0]
        .slice(0, 120),
    }
  }
}

function diagnose(db, root, id, stats, home, opts = {}) {
  const checks = []
  const [nodeMajor] = process.versions.node.split('.').map(Number)
  const nodeOk = nodeMajor >= 24
  checks.push({
    name: 'Node.js runtime',
    status: nodeOk ? 'ok' : 'warn',
    detail: `v${process.versions.node} (CARE Orchestration requires Node 24+)`,
  })

  checks.push({
    name: 'CARE checkout',
    status:
      fs.existsSync(path.join(root, 'frontend')) && fs.existsSync(path.join(root, 'backend')) ? 'ok' : 'fail',
    detail: `${root} (${id.branch} @ ${id.head.slice(0, 12)})`,
  })

  const fileCount = db.prepare('select count(*) n from files').get().n
  const factCount = db.prepare('select count(*) n from fact').get().n
  const uiLabels = db.prepare('select count(*) n from ui_label').get().n
  const parseWarnings = db.prepare("select count(*) n from fact where ref='warning:parse'").get().n
  checks.push({
    name: 'Static SQLite index',
    status: fileCount > 0 && parseWarnings === 0 ? 'ok' : fileCount > 0 ? 'warn' : 'fail',
    detail: `${fileCount} files, ${factCount} facts, ${uiLabels} hashed UI labels, ${parseWarnings} parse warnings (${stats.ms}ms check, ${stats.parsed} reparsed)`,
  })

  if (opts.offline || process.env.CARE_OFFLINE === '1') {
    checks.push({
      name: 'GitHub CLI (gh)',
      status: 'ok',
      detail: 'Skipped (--offline mode enabled)',
    })
  } else {
    const gh = checkCmd('gh', ['auth', 'status'])
    checks.push({
      name: 'GitHub CLI (gh)',
      status: gh.ok ? 'ok' : 'warn',
      detail: gh.ok
        ? 'Authenticated (live issue fetch enabled)'
        : `Unavailable (${gh.detail}) — use --offline for local queries`,
    })
  }

  // Test runners check
  const fePkg = path.join(root, 'frontend/package.json')
  const bePkg = path.join(root, 'backend/package.json')
  checks.push({
    name: 'Test suites',
    status: fs.existsSync(fePkg) && fs.existsSync(bePkg) ? 'ok' : 'warn',
    detail: `frontend/package.json=${fs.existsSync(fePkg) ? 'ok' : 'missing'}, backend/package.json=${fs.existsSync(bePkg) ? 'ok' : 'missing'}`,
  })

  const overall = checks.some((c) => c.status === 'fail')
    ? 'fail'
    : checks.some((c) => c.status === 'warn')
      ? 'warn'
      : 'ok'
  return { status: overall, checks }
}

function formatDoctor(result) {
  const lines = [`CARE doctor [${result.status.toUpperCase()}]`]
  for (const c of result.checks) {
    const tag = c.status === 'ok' ? 'OK  ' : c.status === 'warn' ? 'WARN' : 'FAIL'
    lines.push(`  [${tag}] ${c.name}: ${c.detail}`)
  }
  return lines.join('\n')
}

module.exports = { diagnose, formatDoctor }
