const {randomBytes} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

// Set once in the runner, then inherit in its web server and test workers.
process.env.CARE_E2E_RUN_DIR ||= path.join(__dirname, '.runtime',
    `verify-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomBytes(4).toString('hex')}`);
const runtime = path.resolve(process.env.CARE_E2E_RUN_DIR);
if (!runtime.startsWith(path.join(__dirname, '.runtime') + path.sep)) {
    throw new Error('E2E runtime must be inside e2e/.runtime');
}
fs.mkdirSync(runtime, {recursive: true, mode: 0o700});
for (const name of ['CARE_E2E_ADMIN_PASSWORD', 'CARE_E2E_PARTICIPANT_PASSWORD', 'CARE_E2E_SESSION_SECRET']) {
    process.env[name] ||= randomBytes(32).toString('hex');
}
process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1';

function localEnvironment() {
    return Object.fromEntries(Object.entries(process.env).filter(([name]) =>
        ['PATH', 'TMPDIR', 'SystemRoot'].includes(name) || name.startsWith('CARE_E2E_')));
}

module.exports = {runtime, localEnvironment};
