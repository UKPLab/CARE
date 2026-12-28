import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {Window} from 'happy-dom'
import {parse} from 'vue/compiler-sfc'

globalThis.window = new Window()
for (const key of ['document', 'Element', 'SVGElement', 'HTMLElement', 'Event']) {
    globalThis[key] = window[key]
}
const {compile, createApp, nextTick} = await import('vue')

// Mount the real input and validation wrapper without loading the app's icons or translations.
function component(name, dependencies) {
    const file = new URL(`../../src/basic/form/${name}.vue`, import.meta.url)
    const {descriptor} = parse(readFileSync(file, 'utf8'))
    const script = descriptor.script.content.replace(/^import .*$/gm, '').replace('export default', 'return')
    const options = new Function(...Object.keys(dependencies), script)(...Object.values(dependencies))
    return {...options, render: compile(descriptor.template.content)}
}

test('template name feedback clears on valid input without another blur', async t => {
    const stub = {render: () => null}
    const translateMaybeKey = key => key
    const FormElement = component('Element', {FormHelp: stub, LoadIcon: stub, BasicButton: stub, translateMaybeKey})
    const inputComponent = component('Default', {FormElement, translateMaybeKey})
    const app = createApp(inputComponent, {
        options: {key: 'name', type: 'text', required: true, pattern: '\\S'},
    })
    Object.assign(app.config.globalProperties, {$t: translateMaybeKey, eventBus: {on() {}, off() {}}})
    const root = document.createElement('div')
    app.mount(root)
    t.after(() => app.unmount())
    const input = root.querySelector('input')
    async function type(value) {
        input.value = value
        input.dispatchEvent(new Event('input'))
        await nextTick()
    }
    await type(' ')
    assert.ok(!root.querySelector('.invalid'))
    input.dispatchEvent(new Event('blur'))
    await nextTick()
    assert.ok(root.querySelector('.invalid'))
    await type('  ')
    assert.ok(root.querySelector('.invalid'))
    await type('  A')
    assert.ok(!root.querySelector('.invalid'))
})
