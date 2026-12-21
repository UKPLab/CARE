const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {chromium} = require('@playwright/test');
const {runtime, localEnvironment} = require('./run-context.cjs');

const executable = chromium.executablePath();
const result = {browser: chromium.name(), executable, isolated: true, headless: true, passed: false};
const server = http.createServer((request, response) => {
    response.writeHead(200, {'Content-Type': 'text/html'});
    response.end('<!doctype html><title>CARE E2E wrapper smoke</title><main>Disposable local smoke page</main>');
});

function cli(args) {
    return new Promise((resolve, reject) => {
        const child = spawn('npm', ['run', 'browser', '--', ...args], {
            cwd: __dirname, env: {...localEnvironment(), NO_UPDATE_NOTIFIER: '1'},
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        let output = '';
        child.stdout.on('data', data => { output += data; });
        child.stderr.on('data', data => { output += data; });
        child.once('error', reject);
        child.once('exit', code => code === 0 ? resolve(output) : reject(new Error(output)));
    });
}

(async () => {
    if (!fs.existsSync(executable)) throw new Error('Playwright Chromium is missing; do not install or fall back');
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    result.url = `http://127.0.0.1:${server.address().port}`;
    try {
        result.open = await cli(['open', result.url]);
        result.check = await cli(['run-code', `async page => {
            if (await page.title() !== 'CARE E2E wrapper smoke') throw new Error('Unexpected local page');
            if (page.context().browser().browserType().name() !== 'chromium') throw new Error('Unexpected browser');
            const userAgent = await page.evaluate(() => navigator.userAgent);
            if (!userAgent.includes('HeadlessChrome')) throw new Error('Browser is not headless');
            return {title: await page.title(), browser: 'chromium', headless: true};
        }`]);
        if (result.open.includes('### Error') || result.check.includes('### Error')) {
            throw new Error('CLI reported a browser error');
        }
        result.passed = true;
    } catch (error) {
        result.error = error.message;
        throw error;
    } finally {
        try {
            result.close = await cli(['close']);
        } catch (error) {
            result.cleanupError = error.message;
            result.passed = false;
        }
        await new Promise(resolve => server.close(resolve));
        fs.writeFileSync(path.join(runtime, 'smoke-result.json'), JSON.stringify(result, null, 2));
    }
    console.log(JSON.stringify({passed: result.passed, browser: result.browser,
        isolated: true, headless: true, result: path.join(runtime, 'smoke-result.json')}));
})().catch(error => {
    server.close();
    console.error(error.message);
    process.exitCode = 1;
});
