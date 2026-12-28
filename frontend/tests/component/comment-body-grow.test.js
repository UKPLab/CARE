/**
 * Regression tests for the comment field, which must be as tall as its text: a long note opened for
 * editing stayed two lines high.
 *
 * Mounts the real CommentBody on a Happy DOM document. Happy DOM has no layout, so the sizes of a textarea
 * are derived from its lines here.
 *
 * Run from `frontend`: npm run test:unit
 */
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {Window} from 'happy-dom'

const window = new Window()
// Vue reads the DOM globals while it loads, hence the dynamic imports below.
Object.assign(globalThis, {
    window,
    Document: window.Document,
    ShadowRoot: window.ShadowRoot,
    document: window.document,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    SVGElement: window.SVGElement,
    Node: window.Node,
    Event: window.Event,
})

const LINE_HEIGHT = 20
const BORDER = 2
const textHeight = el => el.value.split('\n').length * LINE_HEIGHT
const boxHeight = el => parseFloat(el.style.height) || LINE_HEIGHT + BORDER
Object.defineProperties(window.HTMLTextAreaElement.prototype, {
    offsetHeight: {get() { return boxHeight(this) }},
    clientHeight: {get() { return boxHeight(this) - BORDER }},
    // As in the browser, never less than the visible height: a field only shrinks if its height is reset first.
    scrollHeight: {get() { return Math.max(textHeight(this), this.clientHeight) }},
})

const {compile, createApp, h, nextTick, reactive} = await import('vue')

const lines = count => Array(count).fill('text').join('\n')

/** Evaluates the options object and the template of an SFC; its imports are empty. */
function loadComponent(path) {
    const source = readFileSync(new URL(`../../src/${path}`, import.meta.url), 'utf8')
    const script = source.match(/<script>([\s\S]*?)<\/script>/)[1]
    const importPattern = /^import\s+\{?\s*(\w+)\s*\}?\s+from\s+['"][^'"]+['"];?[ \t]*$/gm
    const names = [...script.matchAll(importPattern)].map(([, name]) => name)
    const body = script.replace(importPattern, '').replace(/export default/, 'return')
    const options = new Function(...names, body)(...names.map(() => ({})))
    return {...options, render: compile(source.match(/<template>([\s\S]*)<\/template>/)[1])}
}

const CommentBody = loadComponent('components/annotator/sidebar/card/CommentBody.vue')

/** Mounts a component in a pane and unmounts it after the test. Returns the pane. */
function mount(t, render, comment = null) {
    const pane = document.body.appendChild(document.createElement('div'))
    const app = createApp({render})
    Object.assign(app.config.globalProperties, {
        $t: key => key,
        $socket: {emit: () => {}},
        $store: {
            getters: {
                'table/comment/get': () => comment,
                'settings/getValue': () => 'false',
                'service/get': () => null,
            },
        },
    })
    t.after(() => {
        app.unmount()
        pane.remove()
    })
    return {pane, start: () => app.mount(pane)}
}

/** Mounts a comment that is not being edited yet. */
function mountComment(t, text) {
    const comment = reactive({id: 1, text})
    const props = reactive({commentId: 1, editing: false, collapsed: false})
    const {pane, start} = mount(t, () => h(CommentBody, {...props}), comment)
    start()
    return {comment, props, field: () => pane.querySelector('textarea')}
}

/** Waits for the render and the resize after it. */
async function settle() {
    await nextTick()
    await nextTick()
}

function type(field, text) {
    field.value = text
    field.dispatchEvent(new window.Event('input'))
}

/** Asserts that the text fits without a scrollbar and without an empty line below it. */
function assertFits(field) {
    assert.ok(field.clientHeight >= textHeight(field), `${field.clientHeight}px for ${textHeight(field)}px of text`)
    assert.ok(field.clientHeight < textHeight(field) + LINE_HEIGHT, `${field.clientHeight}px for ${textHeight(field)}px of text`)
}

test('a long comment opened for editing shows its whole text, without focus', async t => {
    const {props, field} = mountComment(t, lines(15))

    props.editing = true
    await settle()

    assert.notEqual(document.activeElement, field())
    assertFits(field())
})

test('the comment field follows typed text, replaced text and a manual resize', async t => {
    const {comment, props, field} = mountComment(t, 'text')
    props.editing = true
    await settle()

    type(field(), lines(8))
    await settle()
    assertFits(field())

    field().style.height = '30px'
    type(field(), lines(9))
    await settle()
    assertFits(field())

    comment.text = lines(3)
    await settle()
    assertFits(field())
})

test('a comment that is expanded again while edited shows its whole text', async t => {
    const {props, field} = mountComment(t, lines(15))
    Object.assign(props, {editing: true, collapsed: true})
    await settle()

    props.collapsed = false
    await settle()

    assertFits(field())
})
