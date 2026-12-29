/**
 * The shared import modal (basic/modal/ImportFormatModal.vue with ImportFilePicker.vue), issue #489 Stage 10:
 * - the chosen file stays chosen when the user goes back to the file step (the stepper recreates its step content and
 *   a browser cannot set a file input's value, so the modal owns the File, its parsed content and the selection);
 * - the Assessments page gives the steps its own words and accepts JSON only, other pages keep the generic texts.
 *
 * The real modal, picker, StepperModal and BasicModal are mounted with the real Vue, vue-i18n, Bootstrap and the
 * English catalogs on a Happy DOM document (File and FileReader included); BasicTable and BasicButton are light
 * stand-ins. No browser test is claimed.
 *
 * Run from `frontend`: npm run test:unit
 *
 * @author Eyad Mohamed
 */
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {afterEach, test} from 'node:test'
import {setTimeout as wait} from 'node:timers/promises'
import {Window} from 'happy-dom'

const window = new Window()
Object.assign(globalThis, {
    window, document: window.document, Element: window.Element, HTMLElement: window.HTMLElement, SVGElement: window.SVGElement,
    Document: window.Document, ShadowRoot: window.ShadowRoot, Node: window.Node, Event: window.Event,
    File: window.File, FileReader: window.FileReader, getComputedStyle: window.getComputedStyle.bind(window),
})

const {compile, createApp, h, nextTick} = await import('vue')
const {createI18n} = await import('vue-i18n')
const {Modal: BootstrapModal} = createRequire(import.meta.url)('bootstrap')

const catalog = name => JSON.parse(readFileSync(new URL(`../../utils/modules/i18n/en/${name}.json`, import.meta.url), 'utf8'))
const MESSAGES = {modals: catalog('modals'), assessmentManagement: catalog('assessmentManagement'), common: catalog('common')}

function loadComponent(path, stubs = {}) {
    const source = readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
    const script = source.match(/<script>([\s\S]*?)<\/script>/)[1]
    const importPattern = /^import\s+([^'"]*?)\s+from\s+['"][^'"]+['"];?[ \t]*$/gm
    const names = [...script.matchAll(importPattern)].flatMap(([, clause]) =>
        clause.replace(/[{}]/g, '').split(',').map(name => name.trim().split(/\s+as\s+/).pop()).filter(Boolean))
    const options = new Function(...names, script.replace(importPattern, '').replace('export default', 'return'))(
        ...names.map(name => stubs[name] ?? {}))
    const template = source.match(/<template>([\s\S]*)<\/template>/)[1]
    return {...options, render: compile(template)}
}

// the import formats of assets/data.js (JSON and YAML); YAML parsing is not needed here
const FORMATS = [
    {key: 'json', extensions: ['.json'], parse: text => JSON.parse(text)},
    {key: 'yaml', extensions: ['.yaml', '.yml'], parse: () => { throw new Error('no YAML here') }},
]
const BasicButton = {
    props: ['text', 'title', 'icon', 'disabled'],
    render() { return h('button', {disabled: this.disabled, title: this.title}, this.$slots.default ? this.$slots.default() : (this.text ?? this.title ?? '')) },
}
// the selection table: a checkbox per row that changes the model array in place, like the real BasicTable
const BasicTable = {
    props: ['columns', 'data', 'options', 'maxTableHeight', 'modelValue'],
    setup(props) {
        const toggle = row => {
            const index = props.modelValue.findIndex(r => r._idx === row._idx)
            if (index >= 0) props.modelValue.splice(index, 1)
            else props.modelValue.push(row)
        }
        return () => h('table', props.data.map(row => h('tr', {'data-row': row._idx}, [
            h('td', h('input', {type: 'checkbox', 'data-select': row._idx, checked: props.modelValue.some(r => r._idx === row._idx), onChange: () => toggle(row)})),
            h('td', row._label),
        ])))
    },
}
const ModalContent = loadComponent('basic/ModalContent.vue')
const BasicModal = loadComponent('basic/Modal.vue', {Modal: BootstrapModal, ModalContent, uuid: () => 'uuid'})
const StepperModal = loadComponent('basic/modal/StepperModal.vue', {BasicModal, BasicButton})
const ImportFilePicker = loadComponent('basic/modal/ImportFilePicker.vue', {getSupportedImportFormats: () => FORMATS})
const importRowsLib = await import('../src/basic/modal/importRows.js')
const ImportFormatModal = loadComponent('basic/modal/ImportFormatModal.vue', {StepperModal, BasicTable, ImportFilePicker, resolveApiMessage: r => r?.message, ...importRowsLib})

const cleanups = []
afterEach(async () => {
    while (cleanups.length) cleanups.pop()()
    await wait(60)
    document.body.innerHTML = ''
})

function mount(props = {}) {
    const selected = []
    const app = createApp({render: () => h(ImportFormatModal, {ref: 'root', onItemsSelected: items => selected.push(items), ...props})})
    app.use(createI18n({legacy: true, locale: 'en', messages: {en: MESSAGES}, missingWarn: false, fallbackWarn: false}))
    app.config.warnHandler = () => {}
    Object.assign(app.config.globalProperties, {eventBus: {emit: () => {}}, $store: {getters: {'auth/getUserId': 1}}, $socket: {emit: () => assert.fail('emit mode only')}})
    const host = document.createElement('div')
    document.body.append(host)
    cleanups.push(() => app.unmount())
    return {modal: app.mount(host).$refs.root, selected}
}

const $ = selector => document.querySelector(selector)
const $$ = selector => [...document.querySelectorAll(selector)]
const text = element => element.textContent.replace(/\s+/g, ' ').trim()
const flush = async () => { await wait(20); await nextTick() }
const button = label => $$('button').find(b => text(b) === label)
async function click(label) {
    const b = button(label)
    assert.ok(b, `button ${label}: have ${$$('button').map(text).join(' | ')}`)
    assert.equal(b.disabled, false, `${label} is disabled`)
    b.dispatchEvent(new window.Event('click', {bubbles: true}))
    await flush()
}
/** Chooses a file in the native input (the browser sets `files`, then fires change). */
async function chooseFile(file) {
    const input = $('input[type="file"]')
    Object.defineProperty(input, 'files', {value: [file], configurable: true})
    input.dispatchEvent(new window.Event('change', {bubbles: true}))
    for (let i = 0; i < 50 && !button('Next')?.disabled === false; i++) await wait(5)
    await flush()
    await flush()
}
const jsonFile = (name, documents, lastModified = 1000) => new File([JSON.stringify(documents)], name, {type: 'application/json', lastModified})
const ASSESSMENTS = [{title: 'Exposé Assessment'}, {title: 'Essay Assessment'}, {title: 'Exam'}]
const ASSESSMENT_LABELS = {
    stepTitle: 'Assessment Selection',
    selectPrompt: 'Select which assessments to import from {file}:',
    confirmQuestion: 'Are you sure you want to import the following assessments?',
}

test('going back to File Selection shows the chosen file; Next works without choosing it again; the selection is kept', async () => {
    const {modal, selected} = mount({labels: ASSESSMENT_LABELS, extensions: ['.json']})
    modal.open(null, null)
    await flush()
    await chooseFile(jsonFile('assessments.json', ASSESSMENTS))
    assert.match(text($('[data-test="selected-file"]')), /assessments\.json/)
    await click('Next')
    // keep two of three
    $('[data-select="2"]').dispatchEvent(new window.Event('change', {bubbles: true}))
    await flush()
    await click('Previous')
    assert.equal($('input[type="file"]').value, '', 'the native input is new and empty (browsers cannot restore it)')
    assert.match(text($('[data-test="selected-file"]')), /Selected: assessments\.json/, 'the chosen file is named again')
    assert.equal(button('Next').disabled, false, 'no need to choose the file again')
    await click('Next')
    assert.deepEqual($$('[data-select]').filter(box => box.checked).map(box => box.dataset.select), ['0', '1'], 'the selection is kept')
    await click('Next')
    await click('Submit')
    assert.equal(selected.length, 1, 'one import, however often the steps were visited')
    assert.deepEqual(selected[0].map(document => document.title), ['Exposé Assessment', 'Essay Assessment'])
})

test('another file replaces the file, its content and the selection; the same file again keeps the selection', async () => {
    const {modal} = mount({labels: ASSESSMENT_LABELS, extensions: ['.json']})
    modal.open(null, null)
    await flush()
    const first = jsonFile('a.json', ASSESSMENTS)
    await chooseFile(first)
    await click('Next')
    $('[data-select="0"]').dispatchEvent(new window.Event('change', {bubbles: true}))
    await flush()
    await click('Previous')
    await chooseFile(jsonFile('a.json', ASSESSMENTS))
    await click('Next')
    assert.deepEqual($$('[data-select]').filter(box => box.checked).map(box => box.dataset.select), ['1', '2'], 'same file again: selection kept')
    await click('Previous')
    await chooseFile(jsonFile('b.json', [{title: 'Other'}], 2000))
    assert.match(text($('[data-test="selected-file"]')), /b\.json/)
    await click('Next')
    assert.deepEqual($$('[data-row]').map(row => text(row)), ['Other'], 'the new content')
    assert.equal($$('[data-select]').filter(box => box.checked).length, 1, 'a new file starts with everything selected')
    assert.match(text($('.modal-body')), /from b\.json:/)
})

test('an invalid file is refused: no file stays chosen and Next is blocked', async () => {
    const {modal} = mount({labels: ASSESSMENT_LABELS, extensions: ['.json']})
    modal.open(null, null)
    await flush()
    const originalError = console.error
    console.error = () => {}
    try {
        await chooseFile(new File(['{broken'], 'broken.json', {type: 'application/json'}))
        await wait(30)
        await flush()
    } finally {
        console.error = originalError
    }
    assert.match(text(document.body), /Failed to parse file/)
    assert.equal($('[data-test="selected-file"]'), null)
    assert.equal(button('Next').disabled, true)
})

test('closing and opening the modal again starts without a file', async () => {
    const {modal} = mount({labels: ASSESSMENT_LABELS, extensions: ['.json']})
    modal.open(null, null)
    await flush()
    await chooseFile(jsonFile('assessments.json', ASSESSMENTS))
    modal.close()
    await flush()
    modal.open(null, null)
    await flush()
    assert.equal($('[data-test="selected-file"]'), null)
    assert.equal(modal.selectedFile, null)
    assert.equal(modal.parsedData, null)
    assert.equal(button('Next').disabled, true)
})

test('Assessments: assessment words in every step and JSON only', async () => {
    const {modal} = mount({labels: ASSESSMENT_LABELS, extensions: ['.json']})
    modal.open(null, null)
    await flush()
    assert.match(text(document.body), /Select file \(\.json\):/, 'the file step names the supported format')
    assert.equal($('input[type="file"]').getAttribute('accept'), '.json')
    assert.match(text(document.body), /Assessment Selection/)
    await chooseFile(jsonFile('exposé.json', ASSESSMENTS))
    await click('Next')
    assert.match(text($('.modal-body')), /Select which assessments to import from exposé\.json:/)
    assert.doesNotMatch(text(document.body), /Item Selection|\bitems\b/)
    await click('Next')
    assert.match(text($('.modal-body')), /Are you sure you want to import the following assessments\?/)
})

test('other pages keep the generic words and every supported format (backward compatible)', async () => {
    const {modal} = mount({})
    modal.open(null, null)
    await flush()
    assert.match(text(document.body), /Select file \(\.json, \.yaml, \.yml\):/)
    assert.match(text(document.body), /Item Selection/)
    await chooseFile(jsonFile('tags.json', [{name: 'Tag set'}]))
    await click('Next')
    assert.match(text($('.modal-body')), /Select which items to import from tags\.json:/)
    await click('Next')
    assert.match(text($('.modal-body')), /Are you sure you want to import the following items\?/)
})

test('the Assessments page passes its words in English, German and French', () => {
    for (const lang of ['en', 'de', 'fr']) {
        const words = JSON.parse(readFileSync(new URL(`../../utils/modules/i18n/${lang}/assessmentManagement.json`, import.meta.url), 'utf8')).assessment
        assert.ok(words.importStepTitle && words.importConfirm, lang)
        assert.match(words.importSelectPrompt, /\{file\}/, `${lang}: the prompt has the file name`)
    }
    const page = readFileSync(new URL('../src/components/dashboard/Assessments.vue', import.meta.url), 'utf8')
    assert.match(page, /:extensions="\['\.json'\]"/)
    assert.match(page, /:labels="importLabels"/)
})

test('selection rows and columns (importRows.js) are what the other import pages had: scalar columns, labels, child counts', () => {
    const items = [{id: 7, name: 'Workflow A', description: 'x', steps: [1, 2], workflow_step: [{}, {}, {}]}, {title: 'T'}, {}]
    assert.deepEqual(importRowsLib.importColumns(items, 'workflow_step'), [
        {name: 'Name', key: 'name', sortable: true}, {name: 'Id', key: 'id', sortable: true},
        {name: 'Description', key: 'description', sortable: true}, {name: 'workflow_step', key: '_childCount', sortable: true},
    ])
    assert.deepEqual(importRowsLib.importColumns([], null), [])
    const rows = importRowsLib.importRows(items, 'workflow_step', index => `Item ${index}`)
    assert.deepEqual(rows.map(row => [row._idx, row._label, row._childCount]), [[0, 'Workflow A', 3], [1, 'T', 0], [2, 'Item 3', 0]])
    assert.deepEqual(importRowsLib.importRows(null, null, () => ''), [])
})
