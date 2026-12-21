const {spawn} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('@playwright/test');
const {runtime, localEnvironment} = require('./run-context.cjs');

fs.mkdirSync(runtime, {recursive: true});
const config = path.join(runtime, 'cli.json');
fs.writeFileSync(config, JSON.stringify({
    browser: {
        browserName: 'chromium',
        isolated: true,
        // Use the downloaded test browser rather than an installed Chrome application.
        launchOptions: {executablePath: chromium.executablePath(), headless: true},
        contextOptions: {serviceWorkers: 'block'},
    },
    outputDir: path.join(runtime, 'cli-output'),
    network: {allowedOrigins: ['http://127.0.0.1:*']},
}));

const child = spawn(process.execPath, [
    require.resolve('@playwright/cli/playwright-cli.js'),
    ...(process.argv[2] === 'open' ? ['--config', config] : []), ...process.argv.slice(2),
], {stdio: 'inherit', env: {
    ...localEnvironment(),
    NO_UPDATE_NOTIFIER: '1',
    PWTEST_CLI_GLOBAL_CONFIG: path.join(runtime, 'empty-global-config'),
    PWTEST_DAEMON_SESSION_DIR: path.join(runtime, 'cli-daemon'),
    PLAYWRIGHT_CLI_SESSION: 'care-e2e-smoke',
}});
child.once('error', error => {
    console.error(error.message);
    process.exitCode = 1;
});
child.once('exit', code => { process.exitCode = code ?? 1; });
