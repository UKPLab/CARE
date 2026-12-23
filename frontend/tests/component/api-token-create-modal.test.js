/**
 * Tests for the "unsaved secret" warning of the create API key dialog (#346).
 *
 * Mounts the real ApiTokenCreateModal with the real BasicModal, ConfirmModal, BasicButton, Vue, vue-i18n and
 * Bootstrap on a Happy DOM document. axios, the rights table and the icons are replaced.
 * While the secret is on screen, every way of closing (Close button, header X, Escape, backdrop click) must open
 * the confirm dialog and keep the key dialog open, before and after the eye button was used.
 *
 * The grouped rights view (one checkbox per feature, extras beside it) is tested with a light table stub that
 * renders BasicTable's component columns, so the real ApiTokenRightGroupCell is used.
 * The keys list (ApiTokens.vue) is tested at the end for its "Expires soon" / "Expired" badge.
 *
 * Run from `frontend`: npm run test:unit
 */
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {afterEach, test} from 'node:test'
import {setTimeout as wait} from 'node:timers/promises'
import {Window} from 'happy-dom'

const window = new Window()
// Vue and Bootstrap read the DOM globals while they load, hence the dynamic imports below.
Object.assign(globalThis, {
    window,
    document: window.document,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    SVGElement: window.SVGElement,
    Node: window.Node,
    Document: window.Document,
    ShadowRoot: window.ShadowRoot,
    Event: window.Event,
    KeyboardEvent: window.KeyboardEvent,
    MouseEvent: window.MouseEvent,
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    getComputedStyle: window.getComputedStyle.bind(window),
})

const vueRuntime = await import('vue')
const {compile, createApp, h} = vueRuntime
const {createI18n} = await import('vue-i18n')
const {Modal: BootstrapModal} = createRequire(import.meta.url)('bootstrap')

const MESSAGES = {
    common: JSON.parse(readFileSync(new URL('../../../utils/modules/i18n/en/common.json', import.meta.url), 'utf8')),
    modals: JSON.parse(readFileSync(new URL('../../../utils/modules/i18n/en/modals.json', import.meta.url), 'utf8')),
    dashboard: JSON.parse(readFileSync(new URL('../../../utils/modules/i18n/en/dashboard.json', import.meta.url), 'utf8')),
}
const SECRET = 'care_0123456789abcdef'
// Longer than Bootstrap's emulated transitions on Happy DOM.
const SETTLE_MS = 60

/** Parse an ES import clause into { local, exported, isNamed } entries. */
function parseImportBindings(clause) {
    const entries = []
    const braceMatch = clause.match(/\{([^}]*)\}/)
    const defaultPart = clause.replace(/\{[^}]*\}/, '').split(',').map(s => s.trim()).find(Boolean)
    if (defaultPart && !defaultPart.startsWith('*')) {
        entries.push({local: defaultPart, exported: 'default', isNamed: false})
    }
    if (braceMatch) {
        for (const item of braceMatch[1].split(',').map(s => s.trim()).filter(Boolean)) {
            const [exported, local = exported] = item.split(/\s+as\s+/)
            entries.push({local, exported, isNamed: true})
        }
    }
    return entries
}

/** Evaluates the script and template of a Vue SFC, replacing the given imports with stubs. */
function loadComponent(path, stubs = {}) {
    return loadUrl(new URL(`../../src/${path}`, import.meta.url), stubs)
}

/** loadComponent for a file URL; relative .vue imports that are not stubbed are loaded the same way. */
function loadUrl(url, stubs) {
    const source = readFileSync(url, 'utf8')
    const script = source.match(/<script>([\s\S]*?)<\/script>/)[1]
    const importPattern = /^import\s+([^'"]*?)\s+from\s+['"]([^'"]+)['"];?[ \t]*$/gm
    const names = []
    const values = []
    for (const [, clause, specifier] of script.matchAll(importPattern)) {
        for (const {local, exported, isNamed} of parseImportBindings(clause)) {
            names.push(local)
            let dependency = specifier === 'vue' ? vueRuntime : null
            if (!(local in stubs) && specifier.startsWith('.') && specifier.endsWith('.vue')) {
                dependency = {default: loadUrl(new URL(specifier, url), stubs)}
            }
            values.push(stubs[local] ?? dependency?.[isNamed ? exported : 'default'] ?? {})
        }
    }
    const body = script.replace(importPattern, '').replace(/export default/, 'return')
    const component = new Function(...names, body)(...values)
    component.render = compile(source.match(/<template>([\s\S]*)<\/template>/)[1])
    return component
}

const LoadIconStub = {props: ['iconName'], render() { return h('span', {'data-icon': this.iconName}) }}
const EmptyStub = {render: () => null}

const BasicModal = loadComponent('basic/Modal.vue', {Modal: BootstrapModal, uuid: () => 'uuid'})
const BasicButton = loadComponent('basic/Button.vue', {LoadIcon: LoadIconStub})
const ConfirmModal = loadComponent('basic/modal/ConfirmModal.vue', {Modal: BasicModal, BasicButton})

const cleanups = []
let errors = []
window.addEventListener('error', event => {
    errors.push(event.error ?? event.message)
    event.preventDefault()
})

afterEach(async () => {
    while (cleanups.length) {
        cleanups.pop()()
    }
    await wait(SETTLE_MS)
    document.body.innerHTML = ''
    document.body.removeAttribute('style')
    document.body.removeAttribute('class')
    errors = []
})

async function waitFor(condition, label) {
    const deadline = Date.now() + 3000
    while (Date.now() < deadline) {
        if (condition()) {
            return
        }
        await wait(5)
    }
    assert.fail(`Timed out waiting for ${label}`)
}

/** Mounts the dialog, creates a key and waits until its secret is on screen. */
async function mountWithSecret() {
    const axios = {
        get: async () => ({data: {rights: [{name: 'backend.rest.read', description: ''}], roles: []}}),
        post: async () => ({data: {token: {id: 1}, secret: SECRET}}),
    }
    const ApiTokenCreateModal = loadComponent('components/dashboard/apiTokens/ApiTokenCreateModal.vue', {
        BasicTable: EmptyStub,
        BasicButton,
        LoadIcon: LoadIconStub,
        Modal: BasicModal,
        ConfirmModal,
        axios,
        getServerURL: () => '',
        resolveApiMessage: () => '',
    })
    const app = createApp(ApiTokenCreateModal)
    app.use(createI18n({legacy: true, locale: 'en', messages: {en: MESSAGES}, missingWarn: false, fallbackWarn: false}))
    app.config.warnHandler = () => {}
    app.config.errorHandler = error => errors.push(error)
    app.config.globalProperties.eventBus = {emit: () => {}}
    const host = document.createElement('div')
    document.body.append(host)
    cleanups.push(() => app.unmount())
    const vm = app.mount(host)

    vm.open()
    const modal = vm.$refs.modal
    await waitFor(() => modal.isShown, 'key dialog to open')
    vm.name = 'script'
    vm.selectedRights = [{name: 'backend.rest.read'}]
    // Like a mouse click: the Create button takes the focus, and is gone once the secret shows.
    const create = [...modal.$refs.Modal.querySelectorAll('.modal-footer button')].find(b => b.textContent.trim() === 'Create')
    await vm.$nextTick()
    create.focus()
    create.click()
    await waitFor(() => modal.$refs.Modal.querySelector('#apiTokenSecret'), 'secret to show')
    return {vm, modal, element: modal.$refs.Modal}
}

/** Clicks the eye button like a mouse does: it takes the focus, then gets the click. */
function clickEye(element) {
    const eye = element.querySelector('.input-group button')
    eye.focus()
    eye.dispatchEvent(new MouseEvent('mousedown', {bubbles: true}))
    eye.click()
}

/** Abort and Confirm of the warning. */
function confirmButtons(confirm) {
    return [...confirm.$refs.Modal.querySelectorAll('.modal-footer button')]
}

const CLOSE_PATHS = {
    closeButton: element => [...element.querySelectorAll('.modal-footer button')].find(b => b.textContent.trim() === 'Close').click(),
    headerX: element => element.querySelector('.btn-close').click(),
    // The key goes where the focus is, as in a browser.
    escape: () => (document.activeElement || document.body)
        .dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})),
    backdrop: element => {
        element.dispatchEvent(new MouseEvent('mousedown', {bubbles: true}))
        element.dispatchEvent(new MouseEvent('click', {bubbles: true}))
    },
}

for (const [pathName, closeVia] of Object.entries(CLOSE_PATHS)) {
    for (const eyeClicks of [0, 1, 2]) {
        test(`${pathName} asks before closing while the secret is on screen (eye clicked ${eyeClicks} times)`, async () => {
            const {vm, modal, element} = await mountWithSecret()
            for (let i = 0; i < eyeClicks; i++) {
                clickEye(element)
                await wait(SETTLE_MS)
            }
            assert.equal(vm.secretVisible, eyeClicks % 2 === 1)

            closeVia(element)
            const confirm = vm.$refs.closeConfirm.$refs.confirmation
            await waitFor(() => confirm.isShown, 'the unsaved secret warning')
            await wait(SETTLE_MS)
            assert.equal(modal.isShown, true, 'key dialog must stay open')
            assert.equal(vm.createdSecret, SECRET)

            // Abort keeps the dialog and the secret; a second close asks again.
            confirmButtons(confirm)[0].click()
            await waitFor(() => !confirm.isShown, 'the warning to close')
            await wait(SETTLE_MS)
            assert.equal(modal.isShown, true)
            closeVia(element)
            await waitFor(() => confirm.isShown, 'the warning on the second close')

            // Confirm closes the dialog and drops the secret.
            confirmButtons(confirm)[1].click()
            await waitFor(() => !modal.isShown, 'key dialog to close after confirming')
            assert.equal(vm.createdSecret, '')
            assert.deepEqual(errors.map(String), [])
        })
    }
}

test('without a secret on screen the dialog closes at once', async () => {
    const axios = {get: async () => ({data: {rights: [], roles: []}}), post: async () => ({})}
    const ApiTokenCreateModal = loadComponent('components/dashboard/apiTokens/ApiTokenCreateModal.vue', {
        BasicTable: EmptyStub, BasicButton, LoadIcon: LoadIconStub, Modal: BasicModal, ConfirmModal, axios,
        getServerURL: () => '', resolveApiMessage: () => '',
    })
    const app = createApp(ApiTokenCreateModal)
    app.use(createI18n({legacy: true, locale: 'en', messages: {en: MESSAGES}, missingWarn: false, fallbackWarn: false}))
    app.config.warnHandler = () => {}
    app.config.globalProperties.eventBus = {emit: () => {}}
    const host = document.createElement('div')
    document.body.append(host)
    cleanups.push(() => app.unmount())
    const vm = app.mount(host)
    vm.open()
    const modal = vm.$refs.modal
    await waitFor(() => modal.isShown, 'key dialog to open')
    modal.$refs.Modal.querySelector('.btn-close').click()
    await waitFor(() => !modal.isShown, 'key dialog to close')
    assert.equal(vm.$refs.closeConfirm.$refs.confirmation.isShown, false)
})


// ---------- Grouped rights (one checkbox per feature) ----------

const D = 'frontend.dashboard.'
const GROUP_KEYS = 'dashboard.apiTokens.groups.'
// The rights and groups as GET /auth/api-tokens/rights sends them (shape of listTokenRightChoices).
const RIGHTS = ['documents.view', 'documents.upload', 'assignments.replaceDeleteSubmissions', 'assignments.viewAll',
    'assignments.view', 'submissions.view', 'session_overview.view'].map(name => ({name: D + name, description: name + ' text'}))
const group = (key, rights, extras, note = false) => ({
    key,
    label: GROUP_KEYS + key + '.name',
    description: GROUP_KEYS + key + '.allows',
    note: note ? GROUP_KEYS + key + '.note' : null,
    rights,
    extras: extras.map(([extraKey, extraRights]) => ({key: extraKey, label: `${GROUP_KEYS}${key}.extras.${extraKey}`, rights: extraRights})),
})
const GROUPS = [
    group('documents', [D + 'documents.view'], [
        ['upload', [D + 'documents.upload']],
        ['replace', [D + 'assignments.replaceDeleteSubmissions']],
        ['all', [D + 'assignments.viewAll']],
    ]),
    // Not attachable for this owner: neither the row nor the extra may show.
    group('projects', [D + 'projects.view'], [], true),
    group('assignments', [D + 'assignments.view'], [['all', [D + 'assignments.viewAll']], ['edit', [D + 'assignments.edit']]]),
    group('submissions', [D + 'submissions.view'], [['replace', [D + 'assignments.replaceDeleteSubmissions']]]),
]
const UNGROUPED = [{right: D + 'session_overview.view', label: GROUP_KEYS + 'ungrouped.sessionsReadOnly'}]
const ROLES = [{id: 3, name: 'student', rights: [D + 'submissions.view', D + 'documents.view']}]

// The English texts of the new keys, used only while they are not in the shared en/dashboard.json yet.
const GROUP_TEXTS = {
    featureColumn: 'Feature (read & write)',
    moreOptions: 'More options',
    alsoIn: 'also: {features}',
    usedBy: 'Used by',
    advancedToggle: 'Choose individual rights (advanced)',
    groupsHelp: 'Ticking a feature lets the key read and change your own items of it.',
    partialHelp: 'A dash means some options of a feature are picked, but not the feature itself.',
    expiryState: {soon: 'Expires soon', expired: 'Expired'},
    groups: {
        documents: {name: 'Documents', allows: 'Read documents', extras: {upload: 'Upload files', replace: "Replace a document's file", all: "Everyone's documents"}},
        projects: {name: 'Projects', allows: 'Projects', note: 'Listing also works with Documents.'},
        assignments: {name: 'Assignments', allows: 'Read your assignments', extras: {all: "Everyone's assignments and submissions", edit: "Edit others' assignments"}},
        submissions: {name: 'Submissions', allows: 'Read your submissions', extras: {replace: "Delete others' submissions"}},
        ungrouped: {sessionsReadOnly: 'Study sessions (read only)'},
        other: {name: 'Other'},
    },
}

/** Deep merge: keys already in `target` (the shared JSON) win. */
function fillMissing(target, defaults) {
    for (const [key, value] of Object.entries(defaults)) {
        if (typeof value === 'object') {
            target[key] = fillMissing(target[key] && typeof target[key] === 'object' ? target[key] : {}, value)
        } else if (!(key in target)) {
            target[key] = value
        }
    }
    return target
}
const GROUP_MESSAGES = structuredClone(MESSAGES)
fillMissing(GROUP_MESSAGES.dashboard.apiTokens, GROUP_TEXTS)

/** Stands in for BasicTable: renders every row, component columns with their real component. */
function tableStub(tables) {
    return {
        props: ['columns', 'data', 'modelValue', 'options', 'maxTableHeight'],
        emits: ['update:modelValue'],
        mounted() { tables.push(this) },
        unmounted() { tables.splice(tables.indexOf(this), 1) },
        render() {
            return h('table', {class: this.options?.selectableRows ? 'advanced-table' : 'group-table'}, this.data.map(row =>
                h('tr', {'data-row': row.id}, this.columns.map(column => h('td', {'data-col': column.key},
                    column.type === 'component'
                        ? [h(column.typeOptions.component, column.typeOptions.props(row))]
                        : String(row[column.key] ?? ''))))))
        },
    }
}

/** Mounts the dialog with the grouped rights (as GET /auth/api-tokens/rights sends them) and opens it. */
async function mountGrouped(data = {rights: RIGHTS, roles: ROLES, groups: GROUPS, ungrouped: UNGROUPED}) {
    const posts = []
    const tables = []
    const axios = {
        get: async () => ({data}),
        post: async (url, body) => {
            posts.push(body)
            return {data: {token: {id: 1}, secret: SECRET}}
        },
    }
    const ApiTokenCreateModal = loadComponent('components/dashboard/apiTokens/ApiTokenCreateModal.vue', {
        BasicTable: tableStub(tables), BasicButton, LoadIcon: LoadIconStub, Modal: BasicModal, ConfirmModal, axios,
        getServerURL: () => '', resolveApiMessage: () => '',
    })
    const app = createApp(ApiTokenCreateModal)
    app.use(createI18n({legacy: true, locale: 'en', messages: {en: GROUP_MESSAGES}, missingWarn: false, fallbackWarn: false}))
    app.config.warnHandler = () => {}
    app.config.errorHandler = error => errors.push(error)
    app.config.globalProperties.eventBus = {emit: () => {}}
    const host = document.createElement('div')
    document.body.append(host)
    cleanups.push(() => app.unmount())
    const vm = app.mount(host)
    vm.open()
    await waitFor(() => vm.$refs.modal.isShown, 'key dialog to open')
    const element = vm.$refs.modal.$refs.Modal
    await waitFor(() => element.querySelector('#apiTokenGroup-' + data.groups[0].key), 'feature rows')
    return {vm, element, posts, tables}
}

const box = (element, id) => element.querySelector('#' + id)
/** Ticks or unticks a checkbox like a click does. */
async function setBox(vm, element, id, checked) {
    const input = box(element, id)
    assert.ok(input, `checkbox ${id}`)
    input.checked = checked
    input.dispatchEvent(new Event('change', {bubbles: true}))
    await vm.$nextTick()
}
const shown = (element) => [...element.querySelectorAll('.group-table tr')].map(row => row.dataset.row)
// The "Other" row of session_overview.view (an ungrouped right).
const OTHER = 'other-frontend-dashboard-session_overview-view'
const partialHint = (element) => /A dash means/.test(element.textContent)

test('grouped view: one row per attachable feature, extras the owner lacks are hidden', async () => {
    const {element} = await mountGrouped()
    assert.deepEqual(shown(element), ['documents', 'assignments', 'submissions', OTHER])
    const extrasOf = key => [...element.querySelectorAll(`.group-table tr[data-row="${key}"] [data-extra]`)].map(e => e.dataset.extra)
    assert.deepEqual(extrasOf('documents'), ['upload', 'replace', 'all'])
    // assignments.edit is not among the owner's rights.
    assert.deepEqual(extrasOf('assignments'), ['all'])
    assert.match(element.querySelector('.group-table tr[data-row="documents"]').textContent, /Documents[\s\S]*documents\.view/)
    assert.match(element.textContent, /0 of 7 rights selected/)
    assert.deepEqual(errors.map(String), [])
})

test('ticking a feature selects its right; ticking an extra ticks its feature too', async () => {
    const {vm, element} = await mountGrouped()
    await setBox(vm, element, 'apiTokenGroup-assignments', true)
    assert.deepEqual(vm.selectedNames, [D + 'assignments.view'])
    await setBox(vm, element, 'apiTokenGroup-documents-upload', true)
    assert.deepEqual(vm.selectedNames, [D + 'documents.view', D + 'documents.upload', D + 'assignments.view'])
    assert.equal(box(element, 'apiTokenGroup-documents').checked, true)
    assert.equal(box(element, 'apiTokenGroup-documents-upload').checked, true)
    assert.match(element.textContent, /3 of 7 rights selected/)
    // Unticking the extra keeps the feature.
    await setBox(vm, element, 'apiTokenGroup-documents-upload', false)
    assert.deepEqual(vm.selectedNames, [D + 'documents.view', D + 'assignments.view'])
    assert.equal(box(element, 'apiTokenGroup-documents').checked, true)
})

test('a shared right ticks in both places, shows "also", and stays while another ticked feature uses it', async () => {
    const {vm, element} = await mountGrouped()
    const documentsAll = element.querySelector('.group-table tr[data-row="documents"] [data-extra="all"]')
    assert.match(documentsAll.textContent, /also: Assignments/)
    assert.doesNotMatch(documentsAll.textContent, /Submissions/)
    assert.match(element.querySelector('.group-table tr[data-row="documents"] [data-extra="replace"]').textContent, /also: Submissions/)

    await setBox(vm, element, 'apiTokenGroup-documents-all', true)
    // The right shows ticked in both places; Assignments itself is not ticked, so its box shows a dash.
    assert.equal(box(element, 'apiTokenGroup-assignments-all').checked, true)
    assert.equal(box(element, 'apiTokenGroup-assignments').checked, false)
    assert.equal(box(element, 'apiTokenGroup-assignments').indeterminate, true)
    await setBox(vm, element, 'apiTokenGroup-assignments', true)
    assert.equal(box(element, 'apiTokenGroup-assignments-all').checked, true)
    assert.equal(box(element, 'apiTokenGroup-assignments').indeterminate, false)

    // Unticking Documents drops its own right but keeps viewAll: Assignments still has it ticked.
    await setBox(vm, element, 'apiTokenGroup-documents', false)
    assert.deepEqual(vm.selectedNames, [D + 'assignments.viewAll', D + 'assignments.view'])
    assert.equal(box(element, 'apiTokenGroup-assignments-all').checked, true)
    // Now no other ticked feature uses it.
    await setBox(vm, element, 'apiTokenGroup-assignments', false)
    assert.deepEqual(vm.selectedNames, [])
})

test('presets only set the selection, and both views follow', async () => {
    const {vm, element, tables} = await mountGrouped()
    const preset = element.querySelector('#apiTokenPreset')
    assert.deepEqual([...preset.options].map(option => option.textContent.trim()), ['Nothing selected', 'All my rights', 'Role: student'])
    preset.value = 'role:3'
    preset.dispatchEvent(new Event('change', {bubbles: true}))
    await vm.$nextTick()
    assert.deepEqual(vm.selectedNames, [D + 'documents.view', D + 'submissions.view'])
    assert.equal(box(element, 'apiTokenGroup-documents').checked, true)
    assert.equal(box(element, 'apiTokenGroup-submissions').checked, true)
    assert.equal(box(element, 'apiTokenGroup-assignments').checked, false)

    preset.value = 'all'
    preset.dispatchEvent(new Event('change', {bubbles: true}))
    await vm.$nextTick()
    assert.equal(vm.selectedNames.length, RIGHTS.length)
    assert.match(element.textContent, /7 of 7 rights selected/)
    for (const id of ['apiTokenGroup-documents-all', 'apiTokenGroup-assignments-all', 'apiTokenGroup-submissions-replace', 'apiTokenGroup-' + OTHER]) {
        assert.equal(box(element, id).checked, true, id)
    }

    await setBox(vm, element, 'apiTokenAdvanced', true)
    const advanced = tables.find(table => table.options.selectableRows)
    assert.equal(advanced.modelValue.length, RIGHTS.length)
})

test('the advanced list has every right with its feature, and shares the selection with the grouped view', async () => {
    const {vm, element, tables} = await mountGrouped()
    await setBox(vm, element, 'apiTokenGroup-documents', true)
    await setBox(vm, element, 'apiTokenAdvanced', true)
    assert.equal(element.querySelector('.group-table'), null)
    const advanced = tables.find(table => table.options.selectableRows)
    assert.deepEqual(advanced.data.map(row => row.name), RIGHTS.map(right => right.name))
    const usedBy = Object.fromEntries(advanced.data.map(row => [row.name.replace(D, ''), row.usedBy]))
    assert.equal(usedBy['documents.view'], 'Documents')
    assert.equal(usedBy['documents.upload'], 'Documents: Upload files')
    assert.equal(usedBy['assignments.viewAll'], "Documents: Everyone's documents; Assignments: Everyone's assignments and submissions")
    assert.equal(usedBy['session_overview.view'], 'Study sessions (read only)')
    assert.deepEqual(advanced.modelValue.map(row => row.name), [D + 'documents.view'])

    // Ticking a row in the list (what BasicTable emits) shows in the grouped view.
    advanced.$emit('update:modelValue', [...advanced.modelValue, advanced.data.find(row => row.name === D + 'documents.upload')])
    await vm.$nextTick()
    assert.deepEqual(vm.selectedNames, [D + 'documents.view', D + 'documents.upload'])
    await setBox(vm, element, 'apiTokenAdvanced', false)
    assert.equal(box(element, 'apiTokenGroup-documents-upload').checked, true)
    assert.deepEqual(errors.map(String), [])
})

test('Create sends the selected rights', async () => {
    const {vm, element, posts} = await mountGrouped()
    vm.name = 'sync script'
    await setBox(vm, element, 'apiTokenGroup-submissions-replace', true)
    await setBox(vm, element, 'apiTokenGroup-assignments', true)
    const create = [...element.querySelectorAll('.modal-footer button')].find(b => b.textContent.trim() === 'Create')
    assert.equal(create.disabled, false)
    create.click()
    await waitFor(() => posts.length === 1, 'the create request')
    assert.equal(posts[0].name, 'sync script')
    assert.deepEqual(posts[0].rights, [D + 'assignments.replaceDeleteSubmissions', D + 'assignments.view', D + 'submissions.view'])
    await waitFor(() => element.querySelector('#apiTokenSecret'), 'secret to show')
})

test('an extra without its feature shows ticked, the feature box a dash, and the hint explains it', async () => {
    const {vm, element} = await mountGrouped()
    assert.equal(partialHint(element), false)
    // As a role preset can select it: the extra's right without the feature's.
    vm.selectedNames = [D + 'documents.upload']
    await vm.$nextTick()
    const documents = box(element, 'apiTokenGroup-documents')
    assert.equal(documents.checked, false)
    assert.equal(documents.indeterminate, true)
    assert.equal(box(element, 'apiTokenGroup-documents-upload').checked, true)
    assert.equal(box(element, 'apiTokenGroup-assignments').indeterminate, false)
    assert.equal(partialHint(element), true)

    // Clicking the dash box ticks the feature, like ticking an empty box.
    await setBox(vm, element, 'apiTokenGroup-documents', true)
    assert.deepEqual(vm.selectedNames, [D + 'documents.view', D + 'documents.upload'])
    assert.equal(documents.checked, true)
    assert.equal(documents.indeterminate, false)
    assert.equal(partialHint(element), false)

    // Unticking the feature still unticks its extras.
    await setBox(vm, element, 'apiTokenGroup-documents', false)
    assert.deepEqual(vm.selectedNames, [])
    assert.equal(documents.indeterminate, false)
    assert.equal(box(element, 'apiTokenGroup-documents-upload').checked, false)
    assert.deepEqual(errors.map(String), [])
})

test('a ticked feature with a ticked extra shows no dash; a shared extra alone gives two dashes', async () => {
    const {vm, element} = await mountGrouped()
    await setBox(vm, element, 'apiTokenGroup-documents-upload', true)
    assert.equal(box(element, 'apiTokenGroup-documents').indeterminate, false)
    assert.equal(partialHint(element), false)

    vm.selectedNames = [D + 'assignments.replaceDeleteSubmissions']
    await vm.$nextTick()
    assert.equal(box(element, 'apiTokenGroup-documents').indeterminate, true)
    assert.equal(box(element, 'apiTokenGroup-submissions').indeterminate, true)
    assert.equal(box(element, 'apiTokenGroup-documents-replace').checked, true)
    assert.equal(box(element, 'apiTokenGroup-submissions-replace').checked, true)
    // Unticking the extra in one place unticks it in both, and the dashes go.
    await setBox(vm, element, 'apiTokenGroup-submissions-replace', false)
    assert.deepEqual(vm.selectedNames, [])
    assert.equal(box(element, 'apiTokenGroup-documents').indeterminate, false)
    assert.equal(box(element, 'apiTokenGroup-documents-replace').checked, false)
})

test('a right of no feature has an "Other" row that ticks it', async () => {
    const {vm, element} = await mountGrouped()
    const row = element.querySelector(`.group-table tr[data-row="${OTHER}"]`)
    assert.match(row.textContent, /Other[\s\S]*Study sessions \(read only\)[\s\S]*session_overview\.view/)
    assert.equal(row.querySelectorAll('[data-extra]').length, 0)
    await setBox(vm, element, 'apiTokenGroup-' + OTHER, true)
    assert.deepEqual(vm.selectedNames, [D + 'session_overview.view'])
    await setBox(vm, element, 'apiTokenGroup-' + OTHER, false)
    assert.deepEqual(vm.selectedNames, [])
    assert.deepEqual(errors.map(String), [])
})

test('no "Other" row for an ungrouped right the owner cannot attach', async () => {
    const {element} = await mountGrouped({
        rights: RIGHTS.filter(right => !right.name.endsWith('session_overview.view')), roles: [], groups: GROUPS, ungrouped: UNGROUPED,
    })
    assert.deepEqual(shown(element), ['documents', 'assignments', 'submissions'])
})


// ---------- Presets tick the feature of an extra they select ----------

const U = 'backend.socket.user.'
// Like the live roles: student holds only documents.upload, teacher extras without some features.
const PRESET_RIGHTS = ['documents.view', 'documents.upload', 'studies.view', 'studies.fullAccess', 'workflows.view',
    'assignments.view', 'studies.addBulkAssignments'].map(name => ({name: D + name, description: name}))
    .concat(['getUsers.student', 'getUsers.mentor'].map(name => ({name: U + name, description: name})))
const PRESET_GROUPS = [
    group('documents', [D + 'documents.view'], [['upload', [D + 'documents.upload']]]),
    group('studies', [D + 'studies.view'], [['seeAll', [D + 'studies.fullAccess']]]),
    // addSingleAssignments is not attachable: the feature is hidden, its extra bulk is not.
    group('review', [D + 'studies.addSingleAssignments'], [['bulk', [D + 'studies.addBulkAssignments']]]),
    group('assignments', [D + 'assignments.view'], []),
    group('workflows', [D + 'workflows.view'], []),
    group('users', [U + 'getUsers.student'], [['mentors', [U + 'getUsers.mentor']]]),
]
const PRESET_ROLES = [
    {id: 5, name: 'student', rights: [D + 'documents.upload']},
    {id: 3, name: 'teacher', rights: [U + 'getUsers.student', U + 'getUsers.mentor', D + 'studies.fullAccess',
        D + 'workflows.view', D + 'assignments.view', D + 'documents.upload']},
    {id: 7, name: 'bulkOnly', rights: [D + 'studies.addBulkAssignments']},
]
Object.assign(GROUP_MESSAGES.dashboard.apiTokens.groups, {
    studies: {name: 'Studies', allows: 'Studies', extras: {seeAll: 'See all studies'}},
    review: {name: 'Review', allows: 'Review', extras: {bulk: 'Bulk'}},
    workflows: {name: 'Workflows', allows: 'Workflows'},
    users: {name: 'Find users', allows: 'Find students', extras: {mentors: 'Mentors too'}},
})

/** Chooses a preset like the select does. */
async function choosePreset(vm, element, value) {
    const preset = element.querySelector('#apiTokenPreset')
    preset.value = value
    preset.dispatchEvent(new Event('change', {bubbles: true}))
    await vm.$nextTick()
}
const mountPresets = () => mountGrouped({rights: PRESET_RIGHTS, roles: PRESET_ROLES, groups: PRESET_GROUPS, ungrouped: []})

test('a role preset with an extra also selects its feature (student: documents.view + documents.upload)', async () => {
    const {vm, element} = await mountPresets()
    await choosePreset(vm, element, 'role:5')
    assert.deepEqual(vm.selectedNames, [D + 'documents.view', D + 'documents.upload'])
    assert.equal(box(element, 'apiTokenGroup-documents').checked, true)
    assert.equal(box(element, 'apiTokenGroup-documents').indeterminate, false)
    assert.equal(box(element, 'apiTokenGroup-documents-upload').checked, true)
    assert.match(element.textContent, /2 of 9 rights selected/)
    assert.equal(partialHint(element), false)
    assert.deepEqual(errors.map(String), [])
})

test('teacher preset: features of its extras are added (documents.view, studies.view), nothing else', async () => {
    const {vm, element} = await mountPresets()
    await choosePreset(vm, element, 'role:3')
    assert.deepEqual(vm.selectedNames, [D + 'documents.view', D + 'documents.upload', D + 'studies.view', D + 'studies.fullAccess',
        D + 'workflows.view', D + 'assignments.view', U + 'getUsers.student', U + 'getUsers.mentor'])
    for (const id of ['documents', 'documents-upload', 'studies', 'studies-seeAll', 'assignments', 'workflows', 'users', 'users-mentors']) {
        assert.equal(box(element, 'apiTokenGroup-' + id).checked, true, id)
    }
    assert.match(element.textContent, /8 of 9 rights selected/)
    assert.equal(partialHint(element), false)
})

test('preset extra whose feature cannot be attached: only the extra is selected', async () => {
    const {vm, element, tables} = await mountPresets()
    await choosePreset(vm, element, 'role:7')
    assert.deepEqual(vm.selectedNames, [D + 'studies.addBulkAssignments'])
    assert.match(element.textContent, /1 of 9 rights selected/)
    // The feature is not attachable, so the server and the form leave its row out (no dash to show);
    // the right is still in the advanced list, ticked.
    assert.equal(shown(element).includes('review'), false)
    await setBox(vm, element, 'apiTokenAdvanced', true)
    const advanced = tables.find(table => table.options.selectableRows)
    assert.deepEqual(advanced.modelValue.map(row => row.name), [D + 'studies.addBulkAssignments'])
})

test('preset with a shared extra right alone: no feature is added, both features show a dash', async () => {
    const {vm, element} = await mountGrouped({rights: RIGHTS, groups: GROUPS, ungrouped: UNGROUPED,
        roles: [{id: 9, name: 'viewer', rights: [D + 'assignments.viewAll']}, {id: 8, name: 'uploader', rights: [D + 'documents.upload', D + 'assignments.viewAll', D + 'assignments.view']}]})
    await choosePreset(vm, element, 'role:9')
    assert.deepEqual(vm.selectedNames, [D + 'assignments.viewAll'])
    assert.equal(box(element, 'apiTokenGroup-documents').indeterminate, true)
    assert.equal(box(element, 'apiTokenGroup-assignments').indeterminate, true)
    assert.equal(partialHint(element), true)
    // Same as by hand: the feature the preset picked keeps the shared extra; only the unshared extra brings its feature.
    await choosePreset(vm, element, 'role:8')
    assert.deepEqual(vm.selectedNames, [D + 'documents.view', D + 'documents.upload', D + 'assignments.viewAll', D + 'assignments.view'])
    assert.equal(box(element, 'apiTokenGroup-assignments').checked, true)
    assert.equal(box(element, 'apiTokenGroup-documents-all').checked, true)
})


// ---------- Keys list (ApiTokens.vue): expiry badge ----------

test('the keys list marks keys that expire soon or have expired', async () => {
    const day = 24 * 60 * 60 * 1000
    const tokens = [
        {id: 1, name: 'soon', rights: [], expiresAt: new Date(Date.now() + 3 * day).toISOString(), expiresSoon: true},
        {id: 2, name: 'expired', rights: [], expiresAt: new Date(Date.now() - day).toISOString(), expiresSoon: false},
        {id: 3, name: 'later', rights: [], expiresAt: new Date(Date.now() + 80 * day).toISOString(), expiresSoon: false},
        {id: 4, name: 'never', rights: [], expiresAt: null, expiresSoon: false},
    ]
    let page = null
    const ListPageStub = {
        props: ['columns', 'data', 'buttons', 'emptyAction', 'loading', 'title'],
        mounted() { page = this },
        render: () => null,
    }
    const ApiTokens = loadComponent('components/dashboard/ApiTokens.vue', {
        DashboardListPage: ListPageStub, BasicButton, HeaderActions: EmptyStub, ConfirmModal: EmptyStub,
        NotFoundPage: EmptyStub, ApiTokenCreateModal: EmptyStub, dashboardRowAction: (name, options) => ({name, ...options}),
        axios: {get: async () => ({data: {tokens}})}, getServerURL: () => '',
        escapeHtml: text => text, formatLocalizedDateTime: value => String(value), resolveApiMessage: () => '',
    })
    const app = createApp(ApiTokens)
    app.use(createI18n({legacy: true, locale: 'en', messages: {en: GROUP_MESSAGES}, missingWarn: false, fallbackWarn: false}))
    app.config.warnHandler = () => {}
    app.config.globalProperties.eventBus = {emit: () => {}}
    app.config.globalProperties.$store = {getters: {
        'settings/getValue': () => true,
        'auth/isAdmin': false,
    }}
    const host = document.createElement('div')
    document.body.append(host)
    cleanups.push(() => app.unmount())
    app.mount(host)
    await waitFor(() => page && page.data.length === 4, 'the keys to load')

    const keys = page.columns.map(column => column.key)
    assert.equal(keys.indexOf('expiryState'), keys.indexOf('expiresAt') + 1)
    const column = page.columns.find(item => item.key === 'expiryState')
    assert.equal(column.type, 'badge')
    const badge = Object.fromEntries(page.data.map(row => [row.name, row.expiryState]))
    assert.deepEqual(badge, {soon: 'soon', expired: 'expired', later: 'none', never: 'none'})
    const {keyMapping, classMapping} = column.typeOptions
    const text = state => (state in keyMapping ? keyMapping[state] : keyMapping.default)
    const cls = state => (state in classMapping ? classMapping[state] : classMapping.default)
    assert.deepEqual([text('soon'), cls('soon')], ['Expires soon', 'bg-warning'])
    assert.deepEqual([text('expired'), cls('expired')], ['Expired', 'bg-danger'])
    // Badge.vue shows nothing for an empty text.
    assert.equal(text('none'), '')
})
