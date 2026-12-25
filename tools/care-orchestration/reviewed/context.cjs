'use strict'
const cp = require('node:child_process')
function git(root, ...args) {
  return cp.execFileSync('git', ['--no-optional-locks', '-C', root, ...args], {
    stdio: ['ignore', 'pipe', 'ignore'],
    maxBuffer: 64 * 1024 * 1024,
  })
}
function identity(root) {
  const head = git(root, 'rev-parse', 'HEAD').toString().trim()
  const branch = git(root, 'branch', '--show-current').toString().trim() || 'detached/' + head
  return { head, branch }
}
module.exports = { identity }
