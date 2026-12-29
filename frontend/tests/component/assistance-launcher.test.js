/**
 * Tests for the corner launcher of the AI Chatbot and the problem report (#613).
 *
 * Mounts the real App with the real launcher, chatbot, report modal and router. Covers which actions
 * are offered, the menu, the report draft, and the space the dashboard leaves free for the panel.
 *
 * Run from `frontend`: npm run test:unit
 */
import assert from 'node:assert/strict'
import {afterEach, test} from 'node:test'
import {
    button, cleanUp, click, isVisible, messages, mount, nextTick, press, resizeTo, type, waitFor, window,
} from './support/chatbotHarness.js'

const App = (await import('../../src/App.vue')).default
const texts = messages.en.aiChatbot
const REPORT = messages.en.problemReport.button

afterEach(cleanUp)

const launcher = () => button(texts.launcher.open)
const menu = () => document.querySelector('#assistanceActions')
const panel = () => document.querySelector('.ai-chatbot')
const directReport = () => document.querySelector('#problemReportButton')
const pagePadding = () => document.querySelector('.page').style.paddingRight

async function mountApp(options) {
    const app = await mount(App, options)
    app.vm.loaded = {users: true, tables: true, settings: true, systemRoles: true}
    await nextTick()
    return app
}

async function openChatbot() {
    await click(launcher())
    await click(button(texts.launcher.chatbot, menu()))
    await waitFor(() => isVisible(panel()), 'chatbot panel')
}

test('the launcher offers exactly the available actions', async () => {
    const {settings, router} = await mountApp()
    assert.ok(launcher(), 'both: menu')
    assert.ok(button(REPORT, menu()))
    assert.equal(directReport(), null)

    settings['problemReport.enabled'] = 'false'
    await nextTick()
    assert.equal(menu(), null, 'chatbot only: no menu')
    assert.ok(button(texts.launcher.chatbot))
    assert.equal(button(REPORT), undefined)

    await router.push('/document/abc')
    assert.equal(document.querySelectorAll('.floating-button').length, 0, 'neither')

    settings['problemReport.enabled'] = 'true'
    await nextTick()
    assert.ok(directReport(), 'report only: direct button')
    assert.equal(menu(), null)
})

test('the chatbot is offered on dashboard pages only', async () => {
    const {router} = await mountApp({path: '/dashboard'})
    for (const path of ['/document/abc', '/session/abc']) {
        await router.push(path)
        assert.equal(button(texts.launcher.chatbot), undefined, path)
        assert.ok(directReport(), path)
    }
    await router.push('/dashboard/documents')
    assert.ok(button(texts.launcher.chatbot))
})

test('the direct chatbot button opens the panel', async () => {
    await mountApp({report: false})
    await click(button(texts.launcher.chatbot))
    await waitFor(() => isVisible(panel()), 'chatbot panel')
    assert.equal(document.querySelector('.floating-button'), null)
})

test('the menu expands and closes by button, Escape, outside press and page change', async () => {
    const {router} = await mountApp()
    const isOpen = () => document.querySelector('.assistance-menu > button').getAttribute('aria-expanded') === 'true'
    const open = async () => {
        await click(launcher())
        assert.ok(isOpen())
        assert.ok(isVisible(menu()))
    }
    assert.equal(isOpen(), false)
    assert.ok(!isVisible(menu()))

    await open()
    await click(button(texts.launcher.close))
    assert.equal(isOpen(), false)

    await open()
    await press(document.body, 'Escape')
    assert.equal(isOpen(), false)
    await nextTick()
    assert.equal(document.activeElement, launcher(), 'Escape returns the focus')

    await open()
    menu().dispatchEvent(new window.Event('pointerdown', {bubbles: true}))
    await nextTick()
    assert.ok(isOpen(), 'a press inside keeps it open')
    document.body.dispatchEvent(new window.Event('pointerdown', {bubbles: true}))
    await nextTick()
    assert.equal(isOpen(), false)

    await open()
    await router.push('/dashboard/documents')
    await nextTick()
    assert.equal(isOpen(), false)
})

test('reporting opens the existing form from the menu and from the direct button', async () => {
    const {router, emitted} = await mountApp()
    // Bootstrap ignores closing until the opening transition has ended
    let shown = 0
    document.addEventListener('shown.bs.modal', () => shown++)
    const closeModal = async () => {
        await click(button(messages.en.common.cancel, document.querySelector('.modal')))
        await waitFor(() => !document.body.classList.contains('modal-open'), 'closed report form')
    }
    await click(launcher())
    await click(button(REPORT, menu()))
    await waitFor(() => shown === 1, 'report form from the menu')
    assert.ok(emitted.socket.includes('problemReportConfig'))
    await closeModal()

    await router.push('/document/abc')
    await click(directReport())
    await waitFor(() => shown === 2, 'report form from the direct button')
    await closeModal()
})

test('an unsent report draft survives leaving the dashboard and using the chatbot', async () => {
    const {router} = await mountApp()
    const draft = () => document.querySelector('#reportDescription')
    await type(draft(), 'The table is empty')
    await openChatbot()
    await router.push('/document/abc')
    await router.push('/dashboard/documents')
    await nextTick()
    assert.equal(draft().value, 'The table is empty')
})

test('closing the panel returns to the launcher and keeps the conversation across pages', async () => {
    const {router} = await mountApp()
    await openChatbot()
    assert.equal(launcher(), undefined, 'the launcher does not cover the panel')
    await click(button(texts.questions.createStudy, panel()))

    await click(button(messages.en.common.close, panel()))
    await waitFor(() => !isVisible(panel()), 'hidden panel')
    assert.equal(document.activeElement, launcher())

    await router.push('/document/abc')
    await router.push('/dashboard/documents')
    await nextTick()
    assert.ok(!isVisible(panel()), 'stays closed')
    await openChatbot()
    assert.equal(panel().querySelector('.message-content').textContent, texts.questions.createStudy)
})

test('changing the dashboard page keeps the panel open, leaving the dashboard closes it', async () => {
    const {router} = await mountApp()
    await openChatbot()
    await router.push('/dashboard/documents')
    await nextTick()
    assert.ok(isVisible(panel()))
    await router.push('/session/abc')
    await waitFor(() => !isVisible(panel()), 'hidden panel')
})

test('the dashboard makes room only for the docked panel and is restored afterwards', async () => {
    const {router} = await mountApp()
    const close = () => click(button(messages.en.common.close, panel()))
    const untouched = document.querySelector('.page').getAttribute('style') || ''
    const assertRestored = label => assert.equal(document.querySelector('.page').getAttribute('style') || '', untouched, label)

    await openChatbot()
    assert.equal(pagePadding(), '400px')
    await close()
    assertRestored('closed')

    await openChatbot()
    await click(button(texts.expand))
    assertRestored('expanded')
    await click(button(texts.restore))
    assert.equal(pagePadding(), '400px')

    await resizeTo(1199)
    await nextTick()
    assertRestored('narrow window')
    await resizeTo(1200)
    await nextTick()
    assert.equal(pagePadding(), '400px')

    await router.push('/document/abc')
    await nextTick()
    assertRestored('left the dashboard')
})

test('resizing the panel moves the dashboard along, up to half of the window', async () => {
    await mountApp()
    await openChatbot()
    const drag = async (from, to) => {
        const fire = (target, type, clientX) => target.dispatchEvent(new window.MouseEvent(type, {bubbles: true, cancelable: true, clientX}))
        fire(document.querySelector('.resize-handle'), 'mousedown', from)
        fire(document, 'mousemove', to)
        await nextTick()
        await nextTick()
        assert.equal(pagePadding(), document.querySelector('.ai-chatbot').style.getPropertyValue('--ai-chatbot-width'), 'no gap during the drag')
        fire(document, 'mouseup', to)
        await nextTick()
        await nextTick()
    }
    await drag(1520, 1420)
    assert.equal(pagePadding(), '500px')
    await drag(1420, 0)
    assert.equal(pagePadding(), '960px', '50% of 1920px')
    await drag(960, 1900)
    assert.equal(pagePadding(), '320px', 'smallest width')
    await drag(1600, 0)

    await resizeTo(1280)
    await nextTick()
    assert.equal(pagePadding(), '640px', 'a smaller window limits the width')
    await resizeTo(1920)
    await nextTick()
    assert.equal(pagePadding(), '960px', 'the chosen width returns with the window')
})

test('logout removes the conversation and releases the space', async () => {
    const {vm, router} = await mountApp()
    await openChatbot()
    await click(button(texts.questions.createStudy, panel()))
    await router.push('/login')
    await nextTick()
    assert.equal(panel(), null)
    assert.equal(vm.dockWidth, 0)

    await router.push('/dashboard')
    vm.loaded = {users: true, tables: true, settings: true, systemRoles: true}
    await nextTick()
    assert.equal(pagePadding(), '')
    await openChatbot()
    assert.equal(panel().querySelectorAll('.conversation-message').length, 0)
    assert.ok(panel().textContent.includes(texts.welcome.title))
})
