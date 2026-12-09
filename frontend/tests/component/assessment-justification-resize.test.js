/**
 * Regression check: the justification textarea must grow to fit existing text when it mounts.
 * A criterion that is collapsed and reopened while editing remounts the editor with its saved draft,
 * so the textarea must be resized on mount, not only on input.
 */
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {Window} from 'happy-dom'

const window = new Window()
Object.assign(globalThis, {
    window, document: window.document,
    Element: window.Element, HTMLElement: window.HTMLElement,
    SVGElement: window.SVGElement, Node: window.Node,
})

// Happy DOM has no layout: report a tall content height for the textarea.
const CONTENT_HEIGHT = 240
Object.defineProperty(window.HTMLTextAreaElement.prototype, 'scrollHeight', {
    configurable: true,
    get() { return CONTENT_HEIGHT },
})

// Vue's DOM runtime reads `document` on import, so load it after the globals are set.
const {compile, createApp, h, nextTick} = await import('vue')

const url = new URL('../../src/components/study/assessment/AssessmentJustificationEditor.vue', import.meta.url)
const source = readFileSync(url, 'utf8')
const script = source.match(/<script>([\s\S]*?)<\/script>/)[1].replace(/export default/, 'return')
const component = new Function(script)()
component.render = compile(source.match(/<template>([\s\S]*)<\/template>/)[1])

test('justification textarea fits existing text when mounted', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    const text = 'line one\nline two\nline three\nline four\nline five'
    const app = createApp({
        render: () => h(component, {modelValue: text, 'onUpdate:modelValue': () => {}}),
    })
    app.config.globalProperties.$t = key => key
    app.mount(host)
    await nextTick()

    const textarea = host.querySelector('textarea')
    assert.equal(textarea.style.height, `${CONTENT_HEIGHT}px`)
    app.unmount()
})
