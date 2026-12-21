import {defineConfig, devices} from '@playwright/test';
import runContext from './run-context.cjs';
import path from 'node:path';

export default defineConfig({
    testDir: './tests',
    fullyParallel: false,
    workers: 1,
    retries: 0,
    timeout: 60_000,
    expect: {timeout: 15_000},
    reporter: [['list']],
    outputDir: path.join(runContext.runtime, 'test-results'),
    use: {
        baseURL: 'http://127.0.0.1:13000',
        locale: 'en-US',
        headless: true,
        trace: 'off',
        video: 'off',
        screenshot: 'off',
        serviceWorkers: 'block',
    },
    projects: [{name: 'chromium', use: {...devices['Desktop Chrome']}}],
    webServer: {
        command: 'node server.cjs',
        url: 'http://127.0.0.1:13000/login',
        reuseExistingServer: false,
        timeout: 180_000,
        gracefulShutdown: {signal: 'SIGTERM', timeout: 15_000},
    },
});
