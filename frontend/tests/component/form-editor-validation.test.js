/** Required rich-text validation for serialized Quill deltas (#269). */
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'

function loadComponent(path, bindings = {}) {
    const file = readFileSync(new URL(`../../src/${path}`, import.meta.url), 'utf8')
    const script = file.match(/<script>([\s\S]*?)<\/script>/)[1]
        .replace(/^import .*$/gm, '').replace('export default', 'return')
    return new Function(...Object.keys(bindings), script)(...Object.values(bindings))
}

const FormElement = loadComponent('basic/form/Element.vue', {
    FormHelp: {}, LoadIcon: {}, BasicButton: {}, translateMaybeKey: key => key,
})
const Editor = loadComponent('basic/editor/Editor.vue', {Editor: {}})
const FormEditor = loadComponent('basic/form/Editor.vue', {FormElement, Editor})

function validate(data, required = true) {
    const element = {
        options: {required},
        shakeIt() {},
        ...FormElement.data(),
        validate: FormElement.methods.validate,
    }
    const vm = {
        currentData: data,
        $refs: {formElement: element, editor: Editor.methods},
    }
    return {valid: FormEditor.methods.validate.call(vm), empty: element.emptyField}
}

test('a cleared or whitespace-only required editor is empty', () => {
    for (const insert of ['\n', ' \n', '']) {
        assert.deepEqual(validate(JSON.stringify({ops: [{insert}]})), {valid: false, empty: true})
    }
    assert.deepEqual(validate({ops: []}), {valid: false, empty: true})
})

test('non-empty delta content validates in both supported representations', () => {
    const delta = {ops: [{insert: 'Description'}, {insert: '\n'}]}
    assert.deepEqual(validate(JSON.stringify(delta)), {valid: true, empty: false})
    assert.deepEqual(validate(delta), {valid: true, empty: false})
})

test('invalid serialized shapes are empty, while optional fields may be empty', () => {
    assert.deepEqual(validate('"description"'), {valid: false, empty: true})
    assert.deepEqual(validate('{"ops":[]}'), {valid: false, empty: true})
    assert.deepEqual(validate('{"ops":[{"insert":"\\n"}]}', false), {valid: true, empty: false})
})
