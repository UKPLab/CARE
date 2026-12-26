'use strict'
const { execFileSync } = require('node:child_process')
const repo = 'UKPLab/CARE'

// Only an entire reference is an instruction to fetch. References inside prose
// or inside the returned issue are plain text and never trigger more requests.
function reference(input) {
  const s = input.trim()
  const m =
    s.match(/^(?:#?|UKPLab\/CARE#)(\d+)$/i) ||
    s.match(/^https:\/\/github\.com\/UKPLab\/CARE\/issues\/(\d+)\/?(?:[?#]\S*)?$/i)
  if (m && Number.isSafeInteger(+m[1]) && +m[1] > 0) return +m[1]
  if (m || /^(?:https?:\/\/github\.com\/\S+|[\w.-]+\/[\w.-]+#\d+|#\d+\S*|-\d+)$/i.test(s))
    throw Error('Expected a positive UKPLab/CARE issue number or https://github.com/UKPLab/CARE/issues/N')
  return null
}

function fetchIssue(number, run = execFileSync) {
  if (!Number.isSafeInteger(number) || number < 1) throw Error('Invalid issue number')
  const url = 'https://github.com/' + repo + '/issues/' + number
  let raw
  try {
    raw = run(
      'gh',
      ['api', '--hostname', 'github.com', '--method', 'GET', 'repos/' + repo + '/issues/' + number],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 15000,
        maxBuffer: 2 * 1024 * 1024,
        windowsHide: true,
        env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GH_DEBUG: '' },
      },
    )
  } catch (e) {
    const detail = String(e.stderr || '')
    const why =
      e.code === 'ENOENT'
        ? 'Install GitHub CLI (gh).'
        : e.code === 'ETIMEDOUT'
          ? 'GitHub timed out.'
          : /HTTP 404/i.test(detail)
            ? 'Issue missing or inaccessible.'
            : /HTTP 429|rate limit/i.test(detail)
              ? 'GitHub rate limit reached.'
              : /HTTP 40[13]|gh auth login|GH_TOKEN/i.test(detail)
                ? 'Check GitHub CLI authentication and repository access.'
                : 'Check GitHub connectivity and gh authentication.'
    throw Error('Cannot read ' + repo + '#' + number + '. ' + why)
  }
  let item
  try {
    item = JSON.parse(raw)
  } catch {
    throw Error('GitHub returned invalid JSON for ' + repo + '#' + number)
  }
  if (item?.pull_request) throw Error(repo + '#' + number + ' is a pull request. Supply an issue number.')
  if (
    item?.number !== number ||
    typeof item.html_url !== 'string' ||
    item.html_url.toLowerCase() !== url.toLowerCase() ||
    typeof item.title !== 'string' ||
    !item.title.trim() ||
    !(item.body === null || typeof item.body === 'string')
  )
    throw Error('GitHub returned a mismatched or incomplete issue for ' + repo + '#' + number)
  return { repository: repo, number, url, title: item.title.trim(), body: item.body || '' }
}

function resolve(input, { offline = false, run } = {}) {
  const number = reference(input)
  if (!number) return { text: input, issue: null }
  if (offline || process.env.CARE_OFFLINE === '1')
    throw Error('GitHub access is disabled. Issue lookup requires GitHub.')
  const issue = fetchIssue(number, run)
  return { issue, text: (issue.title + '\n' + issue.body).trim() }
}
module.exports = { reference, fetchIssue, resolve }
