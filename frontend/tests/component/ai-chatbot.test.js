/**
 * Tests for the AI Chatbot panel (#613).
 *
 * Mounts the real panel with the conversation components it shares with the study chat, the real
 * Markdown renderer and the simulated replies. The access rules have their own unit test.
 *
 * Run from `frontend`: npm run test:unit
 */
import assert from 'node:assert/strict'
import {afterEach, test} from 'node:test'
import {
    button, cleanUp, click, h, isVisible, messages, mount, nextTick, press, reactive, resizeTo, type, viewRight, wait, waitFor,
} from './support/chatbotHarness.js'

const AiChatbot = (await import('../../src/components/aiChatbot/AiChatbot.vue')).default
const AiConversationMessage = (await import('../../src/components/aiAssistant/AiConversationMessage.vue')).default
const texts = messages.en.aiChatbot
const ai = messages.en.ai.assistant
// Longer than a whole simulated reply
const REPLY_MS = 2500

afterEach(cleanUp)

/** Mounts the panel inside a parent that controls `open`, like the launcher does. */
async function mountChatbot(options) {
    const state = reactive({open: true, closed: 0, dock: []})
    const parent = {
        render: () => h(AiChatbot, {
            open: state.open,
            onClose: () => {
                state.closed++
                state.open = false
            },
            onDock: width => state.dock.push(width),
        }),
    }
    const mounted = await mount(parent, options)
    await nextTick()
    const {host} = mounted
    return {
        ...mounted,
        state,
        panel: host.querySelector('.ai-chatbot'),
        input: host.querySelector('textarea'),
        messages: () => [...host.querySelectorAll('.conversation-message')],
        last: () => host.querySelector('.conversation-message:last-of-type'),
        // The actions appear with the final text
        answered: () => waitFor(() => host.querySelector('.conversation-message:last-of-type .copy-button')
            && host.querySelector('.conversation-message:last-of-type .ai-markdown'), 'completed reply'),
    }
}

async function ask(chat, question) {
    await type(chat.input, question)
    await press(chat.input, 'Enter')
}

test('the panel is labelled as a preview in the header, the welcome text and below the input', async () => {
    const chat = await mountChatbot()
    assert.equal(chat.panel.getAttribute('aria-label'), texts.title)
    assert.equal(chat.panel.querySelector('header .badge').textContent, texts.preview.badge)
    assert.ok(chat.panel.querySelector('.conversation-body').textContent.includes(texts.preview.notice))
    assert.equal(chat.panel.querySelector('.disclaimer').textContent.trim(), `${texts.preview.disclaimer} ${texts.disclaimer}`)
    assert.equal(document.activeElement, chat.input, 'opening focuses the input')

    await ask(chat, 'Hello')
    assert.ok(chat.panel.querySelector('.disclaimer'), 'stays during the conversation')
    assert.ok(chat.panel.querySelector('header .badge'))
})

test('the welcome screen suggests only questions the user has access to', async () => {
    const chat = await mountChatbot({access: {rights: [viewRight('studies')]}})
    assert.ok(button(texts.questions.createStudy))
    assert.ok(button(texts.questions.manageAssessments))
    assert.equal(button(texts.questions.uploadDocument), undefined)
    assert.equal(button(texts.questions.configureModel), undefined)
    assert.ok(chat.panel.textContent.includes(texts.welcome.title))
})

test('a suggested question is answered with Markdown and a link to the page', async () => {
    const chat = await mountChatbot()
    await click(button(texts.questions.createStudy))
    assert.equal(chat.messages().length, 2)
    assert.ok(chat.last().textContent.includes(ai.thinking))

    await chat.answered()
    assert.equal(chat.last().querySelectorAll('.ai-markdown ol li').length, 5)
    const link = chat.last().querySelector('a.btn')
    assert.equal(link.textContent.trim(), 'Go to Studies')
    await click(link)
    await waitFor(() => chat.router.currentRoute.value.path === '/dashboard/studies', 'navigation')
    assert.equal(chat.state.closed, 0, 'stays open beside the page')
})

test('several questions build one conversation', async () => {
    const chat = await mountChatbot()
    await ask(chat, 'create a study')
    await chat.answered()
    await ask(chat, 'upload a document')
    await chat.answered()
    assert.equal(chat.messages().length, 4)
    assert.equal(chat.last().querySelector('a.btn').textContent.trim(), 'Go to Documents')
})

test('Enter sends; Shift+Enter, word composition and empty input do not', async () => {
    const chat = await mountChatbot()
    const send = () => button(messages.en.common.send)
    assert.equal(send().disabled, true)
    await ask(chat, '   ')
    assert.equal(chat.messages().length, 0)

    await type(chat.input, 'create a study')
    assert.equal((await press(chat.input, 'Enter', {shiftKey: true})).defaultPrevented, false, 'adds a line')
    assert.equal((await press(chat.input, 'Enter', {isComposing: true})).defaultPrevented, false)
    assert.equal(chat.messages().length, 0)

    await press(chat.input, 'Enter')
    assert.equal(chat.messages().length, 2)
    assert.equal(chat.input.value, '')
})

test('a reply is shown while it is written and then replaced by the final text', async () => {
    const chat = await mountChatbot()
    await ask(chat, 'create a study')
    await waitFor(() => chat.last().querySelector('.ai-markdown')?.textContent.length > 0, 'partial text')
    assert.equal(chat.last().querySelector('.copy-button'), null, 'no actions before the reply is complete')
    const partial = chat.last().querySelector('.ai-markdown').textContent
    await chat.answered()
    assert.ok(chat.last().querySelector('.ai-markdown').textContent.length > partial.length)
})

test('the input stays usable while a reply is pending, but a second question waits', async () => {
    const chat = await mountChatbot()
    await ask(chat, 'create a study')
    await ask(chat, 'upload a document')
    assert.equal(chat.messages().length, 2)
    assert.equal(chat.input.value, 'upload a document', 'the draft is kept')
    assert.equal(button(messages.en.common.send), undefined)
})

test('a stopped reply ignores late text and can be requested again', async () => {
    const chat = await mountChatbot()
    await ask(chat, 'create a study')
    await waitFor(() => chat.last().querySelector('.ai-markdown'), 'partial text')
    await click(button(texts.stop))
    assert.ok(chat.last().textContent.includes(ai.responseStopped))
    await wait(REPLY_MS)
    assert.ok(chat.last().textContent.includes(ai.responseStopped))
    assert.equal(chat.last().querySelector('.ai-markdown'), null)

    await click(button(ai.retry))
    assert.equal(chat.messages().length, 2, 'the reply is replaced')
    await chat.answered()
})

test('a failed reply can be requested again, with the rights checked again', async () => {
    const chat = await mountChatbot({access: {rights: [viewRight('studies')]}})
    const question = button(texts.questions.createStudy)
    chat.access.rights = null // makes the access check throw
    await click(question)
    await waitFor(() => chat.last().textContent.includes(ai.responseFailed), 'failed reply')

    chat.access.rights = []
    await click(button(ai.retry))
    await chat.answered()
    assert.equal(chat.last().querySelector('.ai-markdown').textContent.trim(), texts.replies.noAccess)
    assert.equal(chat.last().querySelector('a.btn'), null)
})

test('a new conversation clears the messages and a pending reply never reaches it', async () => {
    const chat = await mountChatbot()
    assert.equal(button(texts.newConversation).disabled, true)
    await ask(chat, 'create a study')
    await waitFor(() => chat.last().querySelector('.ai-markdown'), 'partial text')
    await click(button(texts.newConversation))
    assert.equal(chat.messages().length, 0)
    assert.ok(chat.panel.textContent.includes(texts.welcome.title))

    await ask(chat, 'Hello')
    await wait(REPLY_MS)
    assert.equal(chat.messages().length, 2)
    assert.ok(chat.last().textContent.includes(texts.replies.unknown))
    assert.ok(!chat.last().textContent.includes('To create a study'))
})

test('closing keeps the conversation and lets the pending reply finish', async () => {
    const chat = await mountChatbot()
    await ask(chat, 'create a study')
    await press(chat.input, 'Escape')
    assert.equal(chat.state.closed, 1)
    await waitFor(() => !isVisible(chat.panel), 'hidden panel')
    await chat.answered()
    chat.state.open = true
    await nextTick()
    assert.ok(isVisible(chat.panel))
    assert.equal(chat.messages().length, 2)
})

test('unmounting cancels the pending reply and releases the docked width', async () => {
    const chat = await mountChatbot()
    await ask(chat, 'create a study')
    chat.unmount()
    assert.equal(chat.state.dock.at(-1), 0)
    await wait(REPLY_MS)
})

test('the page link disappears when the user loses access', async () => {
    const chat = await mountChatbot({access: {rights: [viewRight('studies')]}})
    await ask(chat, 'create a study')
    await chat.answered()
    assert.ok(chat.last().querySelector('a.btn'))
    chat.access.rights = []
    await nextTick()
    assert.equal(chat.last().querySelector('a.btn'), null)
})

test('a page link closes the panel where it fills the screen', async () => {
    const chat = await mountChatbot()
    await resizeTo(375)
    await ask(chat, 'create a study')
    await chat.answered()
    await click(chat.last().querySelector('a.btn'))
    assert.equal(chat.state.closed, 1)
})

test('the width changes with the arrow keys and survives closing', async () => {
    const chat = await mountChatbot()
    const handle = chat.panel.querySelector('[role="separator"]')
    const width = () => chat.panel.style.getPropertyValue('--ai-chatbot-width')
    assert.equal(handle.getAttribute('aria-label'), texts.resize)
    await press(handle, 'ArrowLeft')
    assert.equal(width(), '420px')
    assert.equal(handle.getAttribute('aria-valuenow'), '420')
    for (let i = 0; i < 10; i++) {
        await press(handle, 'ArrowRight')
    }
    assert.equal(width(), '320px')

    chat.state.open = false
    await nextTick()
    chat.state.open = true
    await nextTick()
    assert.equal(width(), '320px')
})

test('expanding uses the largest width and restoring returns to the chosen one', async () => {
    const chat = await mountChatbot()
    const width = () => chat.panel.style.getPropertyValue('--ai-chatbot-width')
    await press(chat.panel.querySelector('[role="separator"]'), 'ArrowLeft')
    await click(button(texts.expand))
    assert.equal(width(), '960px')
    await click(button(texts.restore))
    assert.equal(width(), '420px')
    await resizeTo(800)
    assert.equal(button(texts.expand), undefined, 'no room for a larger panel')
})

test('copying confirms success and reports a failure', async () => {
    const chat = await mountChatbot()
    await ask(chat, 'create a study')
    await chat.answered()
    const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    let copied = null
    let fail = false
    Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: {clipboard: {writeText: async text => {
            if (fail) {
                throw new Error('denied')
            }
            copied = text
        }}},
    })
    try {
        await click(button(texts.copy))
        await waitFor(() => button(texts.copied), 'confirmation')
        assert.ok(copied.startsWith('To create a study:'))
        fail = true
        await click(button(texts.copied))
        await waitFor(() => chat.emitted.toast.length === 1, 'toast')
        assert.equal(chat.emitted.toast[0].message, texts.copyFailed)
    } finally {
        Object.defineProperty(globalThis, 'navigator', original)
    }
})

test('a user message is shown as text and no reply needs the server', async () => {
    const chat = await mountChatbot()
    await ask(chat, '<img src=x onerror=alert(1)> create a study')
    assert.equal(chat.panel.querySelector('img'), null)
    assert.ok(chat.messages()[0].textContent.includes('<img src=x'))
    await chat.answered()
    assert.deepEqual(chat.emitted.socket, [])
})

test('assistant text cannot inject markup', async () => {
    const content = '**bold** <script>alert(1)</script> <img src=x onerror=alert(1)> [link](javascript:alert(1))'
    const {host} = await mount(AiConversationMessage, {props: {message: {id: 1, role: 2, status: 1, content}}})
    await waitFor(() => host.querySelector('.ai-markdown strong'), 'Markdown')
    assert.equal(host.querySelector('script, img, a[href^="javascript"]'), null)
})

test('messages of the study chat have no chatbot actions', async () => {
    const {host} = await mount(AiConversationMessage, {props: {message: {id: 1, role: 2, status: 1, content: 'Hello'}}})
    await waitFor(() => host.querySelector('.ai-markdown'), 'Markdown')
    assert.equal(host.querySelector('button, a'), null)
    assert.equal(host.querySelector('.assistant-message').children.length, 1)
})

for (const locale of ['de', 'fr']) {
    test(`the panel is translated (${locale})`, async () => {
        const chat = await mountChatbot({locale})
        const local = messages[locale].aiChatbot
        await ask(chat, local.questions.uploadDocument)
        assert.ok(chat.last().textContent.includes(messages[locale].ai.assistant.thinking))
        await chat.answered()
        assert.ok(chat.panel.querySelector('.disclaimer').textContent.includes(local.disclaimer))
    })
}
