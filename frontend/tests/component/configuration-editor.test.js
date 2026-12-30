/**
 * Regression check for reopening the JSON editor (#548).
 * Uses the real component with a minimal editor and modal double.
 */
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {Window} from 'happy-dom'

const window = new Window()
Object.assign(globalThis, {
    window, document: window.document, Element: window.Element,
    HTMLElement: window.HTMLElement, SVGElement: window.SVGElement,
    Node: window.Node,
})
const {compile, createApp, h, nextTick} = await import('vue')

const source = readFileSync(new URL('../../src/components/dashboard/configurations/ConfigurationEditModal.vue', import.meta.url), 'utf8')
const script = source.match(/<script>([\s\S]*?)<\/script>/)[1]
    .replace(/^import .*$/gm, '').replace('export default', 'return')
const Modal = {
    methods: {openModal() {}, close() {}},
    render() { return h('div', this.$slots.body()) },
}
const BasicButton = {render: () => null}
class Editor {
    constructor() {
        let text = ''
        this.editor = {
            setText(value) { text = value },
            getText() { return text },
            history: {clears: 0, clear() { this.clears++ }},
        }
    }
    getEditor() { return this.editor }
}
const component = new Function('Modal', 'BasicButton', 'Editor', 'resolveApiMessage', script)(
    Modal, BasicButton, Editor, () => 'error',
)
component.render = compile(source.match(/<template>([\s\S]*)<\/template>/)[1])

test('reopening the editor saves the selected configuration content under the matching ID', async () => {
    const requests = []
    const host = document.createElement('div')
    document.body.append(host)
    const app = createApp(component)
    app.config.globalProperties.$t = key => key
    app.config.globalProperties.$socket = {emit(event, payload) { requests.push({event, payload}) }}
    const vm = app.mount(host)
    try {
        vm.open({id: 1, name: 'A', content: {value: 'first'}})
        await nextTick()
        assert.deepEqual(JSON.parse(vm.quillEditor.getEditor().getText()), {value: 'first'})
        const editor = vm.quillEditor.getEditor()
        assert.equal(editor.history.clears, 1)
        // Emulate unsaved edits before closing A.
        vm.quillEditor.getEditor().setText('{"value":"unsaved"}')
        vm.$refs.modal.close()
        vm.open({id: 2, name: 'B', content: {value: 'second'}})
        await nextTick()
        assert.deepEqual(JSON.parse(vm.quillEditor.getEditor().getText()), {value: 'second'})
        assert.equal(editor.history.clears, 2)
        vm.saveConfiguration()
        assert.deepEqual(requests, [{
            event: 'configurationUpdate',
            payload: {configurationId: 2, content: {value: 'second'}},
        }])
    } finally {
        app.unmount()
        host.remove()
    }
})
