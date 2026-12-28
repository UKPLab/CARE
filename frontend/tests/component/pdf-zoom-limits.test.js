/**
 * Tests for the zoom range of the PDF toolbar.
 *
 * Mounts the real PDFViewControls with the real PDFToolbar on a Happy DOM document. Only the buttons and
 * the form are replaced by small stand-ins, so the +/- buttons are checked against the options of the dropdown.
 *
 * Run from `frontend`: npm run test:unit
 */
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {Window} from 'happy-dom'

const window = new Window()
// Vue reads the DOM globals while it loads, hence the dynamic import below.
Object.assign(globalThis, {
    window,
    document: window.document,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    SVGElement: window.SVGElement,
    Node: window.Node,
})
const {compile, createApp, h, nextTick, ref} = await import('vue')

/** Evaluates a real SFC; every import must be given as a stub. */
function loadComponent(name, stubs) {
    const source = readFileSync(new URL(`../../src/components/annotator/pdfViewer/${name}`, import.meta.url), 'utf8')
    const script = source.match(/<script>([\s\S]*?)<\/script>/)[1]
        .replace(/^import .*$/gm, '')
        .replace('export default', 'return')
    const options = new Function(...Object.keys(stubs), script)(...Object.values(stubs))
    return {...options, render: compile(source.match(/<template>([\s\S]*)<\/template>/)[1])}
}

/** Mounts the zoom controls with an opened toolbar. Unmounts after the test. */
async function mountControls(t, initialScale = 1) {
    const scale = ref(initialScale)
    let form
    const PDFToolbar = loadComponent('PDFToolbar.vue', {
        TopBarButton: {
            props: ['icon', 'text'],
            render() { return h('button', {'data-action': this.icon ?? this.text}) },
        },
        BasicForm: {
            props: ['modelValue', 'fields'],
            emits: ['update:modelValue'],
            created() { form = this },
            render: () => null,
        },
        BasicButton: {render: () => h('button', {'data-action': 'toggle'})},
    })
    const PDFViewControls = loadComponent('PDFViewControls.vue', {PDFToolbar})
    const root = document.createElement('div')
    const app = createApp({
        render: () => h(PDFViewControls, {
            modelValue: scale.value,
            'onUpdate:modelValue': value => { scale.value = value },
            pdfDarkMode: false,
            documentId: 7,
        }),
    })
    Object.assign(app.config.globalProperties, {
        $t: key => key,
        $store: {getters: {'settings/getValue': () => 'light'}},
    })
    app.mount(root)
    t.after(() => app.unmount())

    const click = async action => {
        root.querySelector(`[data-action="${action}"]`).dispatchEvent(new window.Event('click'))
        await nextTick()
        await nextTick()
    }
    await click('toggle')
    return {
        scale,
        click,
        options: () => form.fields[0].options.map(option => option.value),
        shown: () => form.modelValue.zoom,
        /** Picks a dropdown value like the form does: with a new object. */
        select: async zoom => {
            form.$emit('update:modelValue', {zoom})
            await nextTick()
            await nextTick()
        },
    }
}

/** Clicks a button until the scale stops changing and returns every scale on the way. */
async function clickToEnd({scale, click}, action) {
    const seen = [scale.value]
    for (let i = 0; i < 100; i++) {
        await click(action)
        if (scale.value === seen.at(-1)) break
        seen.push(scale.value)
    }
    return seen
}

test('the buttons stay on dropdown values and stop at the ends of the dropdown', async t => {
    const controls = await mountControls(t)
    const options = controls.options()

    for (const [action, limit] of [['plus-lg', options.at(-1)], ['dash-lg', options[0]], ['plus-lg', options.at(-1)]]) {
        const seen = await clickToEnd(controls, action)
        assert.equal(seen.at(-1), limit)
        assert.deepEqual(seen.filter(scale => !options.includes(scale)), [])
    }
})

test('the dropdown follows the buttons and reset returns to the initial zoom', async t => {
    const controls = await mountControls(t)

    await controls.click('plus-lg')
    assert.equal(controls.scale.value, 1.1)
    assert.equal(controls.shown(), 1.1)

    await controls.select(2)
    assert.equal(controls.scale.value, 2)
    await controls.click('common.reset')
    assert.equal(controls.scale.value, 1)
    assert.equal(controls.shown(), 1)
})
