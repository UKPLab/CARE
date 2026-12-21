import {readFileSync} from 'node:fs';
import {test, expect} from '@playwright/test';
import runContext from '../run-context.cjs';
import path from 'node:path';

test('a participant can create a PDF annotation and see it after reloading', async ({page, context}) => {
    await context.routeWebSocket('**/*', socket => {
        const url = new URL(socket.url());
        if (['ws://127.0.0.1:13000', 'ws://127.0.0.1:13001'].includes(url.origin)) {
            socket.connectToServer();
        } else {
            socket.close();
        }
    });
    await context.route('**/*', route => {
        const url = new URL(route.request().url());
        return ['http://127.0.0.1:13000', 'http://127.0.0.1:13001'].includes(url.origin)
            ? route.continue() : route.abort();
    });
    const fixture = JSON.parse(readFileSync(path.join(runContext.runtime, 'fixture.json'), 'utf8'));

    await page.goto('/login');
    try {
        await page.getByLabel('Username', {exact: true}).fill('participant@care-e2e.test');
        await page.getByLabel('Password', {exact: true}).fill(process.env.CARE_E2E_PARTICIPANT_PASSWORD);
    } catch {
        // Never propagate Playwright's fill call log containing a generated password.
        throw new Error('Could not enter disposable login credentials');
    }
    await page.getByRole('button', {name: 'Login', exact: true}).click();
    await expect(page).toHaveURL(/\/dashboard/);

    await page.goto(`/document/${fixture.documentHash}`);
    const annotation = page.locator('.annoBlockquote').filter({hasText: fixture.tagName});
    await expect(annotation).toHaveCount(0);

    const text = page.locator('.textLayer span').filter({hasText: /\w{4}/}).first();
    await expect(text).toBeVisible();
    await text.dblclick();
    const tag = page.getByRole('button', {name: fixture.tagName, exact: true});
    await expect(tag).toBeVisible();
    await text.click();
    await expect(tag).toBeHidden();
    await expect(annotation).toHaveCount(0);

    await text.dblclick();
    await expect(tag).toBeVisible();
    await tag.click();
    await expect(annotation).toHaveCount(1);
    await expect(annotation).toBeVisible();
    await expect(page.locator('.care-highlight').first()).toBeVisible();
    const savedText = await annotation.innerText();

    await page.reload();
    await expect(annotation).toHaveCount(1);
    await expect(annotation).toHaveText(savedText);
    await expect(annotation).toBeVisible();
    await expect(page.locator('.care-highlight').first()).toBeVisible();
});
