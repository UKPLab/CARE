/**
 * Tests for the step order of the user import (CSV and Moodle).
 *
 * Mounts the real ImportModal with its real steps, StepperModal, BasicModal, BasicButton, Vue, vue-i18n and
 * Bootstrap on a Happy DOM document. The table, the file drop zone, the Moodle form and the socket are replaced.
 * The users to import are selected before the role mapping, so only their roles have to be mapped.
 *
 * Run from `frontend/tests`: node --test component/import-modal-steps.test.js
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

const Papa = createRequire(import.meta.url)('papaparse')
const roleMapping = await import('../../src/components/dashboard/users/roleMapping.js')

const MESSAGES = Object.fromEntries(['common', 'modals', 'dashboard', 'errors', 'users'].map(name => [
    name,
    JSON.parse(readFileSync(new URL(`../../../utils/modules/i18n/en/${name}.json`, import.meta.url), 'utf8')),
]))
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

const EmptyStub = {render: () => null}
// One checkbox per user, with the v-model of BasicTable.
const TableStub = {
    props: ['modelValue', 'data'],
    emits: ['update:modelValue'],
    render() {
        return this.data.map(user => h('input', {
            type: 'checkbox',
            'data-user': user.email,
            checked: this.modelValue.some(selected => selected.email === user.email),
            onClick: () => this.$emit('update:modelValue', this.modelValue.some(selected => selected.email === user.email)
                ? this.modelValue.filter(selected => selected.email !== user.email)
                : [...this.modelValue, user]),
        }))
    },
}
const FileDropzoneStub = {name: 'FileDropzone', emits: ['change'], methods: {clear() {}}, render: () => null}
const MoodleOptionsStub = {name: 'MoodleOptions', emits: ['update:modelValue'], methods: {validate: () => true}, render: () => null}

const BasicModal = loadComponent('basic/Modal.vue', {Modal: BootstrapModal, uuid: () => 'uuid'})
const BasicButton = loadComponent('basic/Button.vue', {LoadIcon: EmptyStub})
const StepperModal = loadComponent('basic/modal/StepperModal.vue', {BasicModal, BasicButton})
const usersPath = 'components/dashboard/users'
const ImportModal = loadComponent(`${usersPath}/ImportModal.vue`, {
    StepperModal,
    downloadObjectsAs: () => {},
    resolveApiMessage: () => '',
    ImportConfirmStep: loadComponent(`${usersPath}/ImportConfirmStep.vue`),
    ImportPreviewStep: loadComponent(`${usersPath}/ImportPreviewStep.vue`, {BasicTable: TableStub}),
    ImportResultStep: EmptyStub,
    ImportSourceStep: loadComponent(`${usersPath}/ImportSourceStep.vue`, {
        BasicButton,
        BasicIcon: EmptyStub,
        FileDropzone: FileDropzoneStub,
        MoodleOptions: MoodleOptionsStub,
        downloadObjectsAs: () => {},
        // Test files are plain objects with their content, Papa parses that text.
        Papa: {parse: (file, options) => Papa.parse(file.content, options)},
    }),
    RoleMappingStep: loadComponent(`${usersPath}/RoleMappingStep.vue`, roleMapping),
    ...roleMapping,
})

const STUDENT = {extId: '1', firstName: 'Ann', lastName: 'A', email: 'ann@example.com', roles: 'student'}
const TEACHER = {extId: '2', firstName: 'Bob', lastName: 'B', email: 'bob@example.com', roles: 'teacher'}
const GUEST = {extId: '3', firstName: 'Cem', lastName: 'C', email: 'cem@example.com', roles: 'guest'}

const cleanups = []
let errors = []

afterEach(async () => {
    while (cleanups.length) {
        cleanups.pop()()
    }
    await wait(SETTLE_MS)
    document.body.innerHTML = ''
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

/** Finds a mounted component by name below a vnode. */
function findComponent(vnode, name) {
    if (!vnode || typeof vnode !== 'object') {
        return null
    }
    if (vnode.component) {
        return vnode.type.name === name ? vnode.component.proxy : findComponent(vnode.component.subTree, name)
    }
    for (const child of Array.isArray(vnode.children) ? vnode.children : []) {
        const found = findComponent(child, name)
        if (found) {
            return found
        }
    }
    return null
}

/**
 * Mounts the import modal and opens it.
 * @param {string} type csv or moodle
 * @param {Object<string, Function>} answers Socket event -> function of the payload that returns the answer;
 *   an answer of undefined leaves the request open
 */
async function openImport(type, answers = {}) {
    const sent = []
    const toasts = []
    const socket = {
        emit(event, payload, callback) {
            sent.push({event, payload: JSON.parse(JSON.stringify(payload)), callback})
            const result = {
                userCheckExistsByMail: users => ({success: true, data: users.map(user => ({...user, exists: false}))}),
                userBulkCreate: ({users}) => ({success: true, data: {createdUsers: users, errors: []}}),
                ...answers,
            }[event]?.(payload)
            if (result) {
                callback(result)
            }
        },
    }
    const app = createApp(ImportModal)
    app.use(createI18n({legacy: true, locale: 'en', messages: {en: MESSAGES}, missingWarn: false, fallbackWarn: false}))
    app.config.warnHandler = () => {}
    app.config.errorHandler = error => errors.push(error)
    app.config.globalProperties.$socket = socket
    app.config.globalProperties.$store = {
        getters: {'admin/getSystemRoles': [{name: 'admin'}, {name: 'user'}, {name: 'student'}, {name: 'teacher'}]},
    }
    app.config.globalProperties.eventBus = {emit: (event, data) => event === 'toast' && toasts.push(data)}
    const host = document.createElement('div')
    document.body.append(host)
    cleanups.push(() => app.unmount())
    const vm = app.mount(host)
    vm.open(type)
    const stepper = vm.$refs.importStepper
    const modal = stepper.$refs.stepperModal
    await waitFor(() => modal.isShown, 'the import modal to open')
    const element = modal.$refs.Modal
    const button = title => [...element.querySelectorAll('.modal-footer button')].find(b => b.textContent.trim() === title)

    return {
        vm,
        modal,
        element,
        toasts,
        count: event => sent.filter(request => request.event === event).length,
        last: event => sent.findLast(request => request.event === event),
        activeStep: () => element.querySelector('.stepper .active').textContent.trim(),
        canGoNext: () => !button('Next').disabled,
        async click(title) {
            assert.equal(button(title).disabled, false, `${title} must be enabled`)
            button(title).click()
            await vm.$nextTick()
        },
        async upload(...users) {
            const content = Papa.unparse(users)
            findComponent(vm.$.subTree, 'FileDropzone').$emit('change', {name: 'users.csv', size: 1, content})
            await wait(0)
        },
        async setMoodle(courseID) {
            findComponent(vm.$.subTree, 'MoodleOptions').$emit('update:modelValue', {courseID, apiUrl: 'https://moodle', apiKey: 'key'})
            await vm.$nextTick()
        },
        async toggle(user) {
            element.querySelector(`[data-user="${user.email}"]`).click()
            await vm.$nextTick()
        },
        shown: () => [...element.querySelectorAll('[data-user]')].map(box => box.dataset.user),
        selected: () => vm.selectedUsers.map(user => user.email),
        mappingRows: () => [...element.querySelectorAll('.role-mapping-container select')]
            .map(select => select.closest('.row').firstElementChild.textContent.trim()),
        async mapRole(index, careRole) {
            const select = element.querySelectorAll('.role-mapping-container select')[index]
            select.value = careRole
            select.dispatchEvent(new Event('change'))
            await vm.$nextTick()
        },
    }
}

const moodleUsers = ({courseID}) => ({
    success: true,
    data: (courseID === '1' ? [STUDENT, TEACHER] : [GUEST]).map(user => ({...user, exists: false})),
})

for (const type of ['csv', 'moodle']) {
    test(`${type}: users are selected before their roles are mapped`, async () => {
        const modal = await openImport(type, {userMoodleUserGetAll: moodleUsers})
        const titles = [...modal.element.querySelectorAll('.stepper > div')].map(step => step.textContent.trim())
        assert.deepEqual(titles.slice(1), ['Preview', 'Role Mapping', 'Confirm', 'Result'])
        await (type === 'csv' ? modal.upload(STUDENT, TEACHER) : modal.setMoodle('1'))

        await modal.click('Next')
        assert.equal(modal.activeStep(), 'Preview')
        assert.deepEqual(modal.shown(), [STUDENT.email, TEACHER.email])
        assert.equal(modal.canGoNext(), false, 'a user has to be selected first')
        await modal.toggle(STUDENT)

        await modal.click('Next')
        assert.deepEqual(modal.mappingRows(), ['student'], 'only roles of selected users')
        assert.equal(modal.canGoNext(), false, 'the role has to be mapped first')
        await modal.mapRole(0, 'student')

        await modal.click('Next')
        assert.equal(modal.activeStep(), 'Confirm')
        await modal.click('Next')
        const {payload} = modal.last('userBulkCreate')
        assert.deepEqual(payload.users.map(user => user.email), [STUDENT.email])
        assert.deepEqual(payload.roleMap, {student: 'student'})
        assert.deepEqual(errors.map(String), [])
    })
}

test('going back to the preview keeps the selection and the mappings', async () => {
    const modal = await openImport('csv')
    await modal.upload(STUDENT, TEACHER)
    await modal.click('Next')
    await modal.toggle(STUDENT)
    await modal.toggle(TEACHER)
    await modal.click('Next')
    await modal.mapRole(0, 'student')
    await modal.mapRole(1, 'teacher')

    await modal.click('Previous')
    assert.deepEqual(modal.selected(), [STUDENT.email, TEACHER.email])
    assert.equal(modal.count('userCheckExistsByMail'), 1, 'no second load')
    await modal.toggle(TEACHER)
    await modal.click('Next')
    assert.deepEqual(modal.mappingRows(), ['student'])
    assert.equal(modal.canGoNext(), true, 'the chosen mapping is kept')

    // The same file is still there, so nothing is loaded again
    await modal.click('Previous')
    await modal.click('Previous')
    await modal.click('Next')
    assert.deepEqual(modal.selected(), [STUDENT.email])
    assert.equal(modal.count('userCheckExistsByMail'), 1)
})

test('a new file is loaded again without the old users and selection', async () => {
    const modal = await openImport('csv')
    await modal.upload(STUDENT)
    await modal.click('Next')
    await modal.toggle(STUDENT)
    await modal.click('Previous')
    await modal.upload(GUEST)
    await modal.click('Next')
    assert.equal(modal.count('userCheckExistsByMail'), 2)
    assert.deepEqual(modal.shown(), [GUEST.email])
    assert.deepEqual(modal.selected(), [])
})

test('Moodle users are only loaded again for changed options', async () => {
    const modal = await openImport('moodle', {userMoodleUserGetAll: moodleUsers})
    await modal.setMoodle('1')
    await modal.click('Next')
    await modal.toggle(STUDENT)
    await modal.click('Previous')
    await modal.click('Next')
    assert.equal(modal.count('userMoodleUserGetAll'), 1)
    assert.deepEqual(modal.selected(), [STUDENT.email])

    await modal.click('Previous')
    await modal.setMoodle('2')
    await modal.click('Next')
    assert.equal(modal.count('userMoodleUserGetAll'), 2)
    assert.deepEqual(modal.shown(), [GUEST.email])
    assert.deepEqual(modal.selected(), [])
})

for (const type of ['csv', 'moodle']) {
    test(`${type}: a failed load stops waiting and is tried again`, async () => {
        const event = type === 'csv' ? 'userCheckExistsByMail' : 'userMoodleUserGetAll'
        const modal = await openImport(type, {[event]: () => ({success: false})})
        await (type === 'csv' ? modal.upload(STUDENT) : modal.setMoodle('1'))
        await modal.click('Next')
        assert.equal(modal.toasts.at(-1).type, 'error')
        assert.equal(modal.modal.waiting, false)
        assert.equal(modal.canGoNext(), false)
        await modal.click('Previous')
        await modal.click('Next')
        assert.equal(modal.count(event), 2)
    })
}
