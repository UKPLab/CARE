/**
 * Tests for the GitHub star prompt shown after finishing a study (#543 / #544).
 *
 * Mounts the real Study route with the real FinishModal, GitHubStarModal and BasicModal (and the real
 * StudyModal for the session picker cases), the real settings store module, the real Vue, vue-i18n,
 * Vuex and Bootstrap on a Happy DOM document. The socket, the remaining store modules (auth, study tables),
 * the event bus, the router and the child components without a part in this flow are replaced.
 * Covers the modal order (FinishModal, then the prompt), "Do not show again", the "Star on GitHub" link,
 * the admin switch `app.study.githubStarPrompt.enabled`, the picker round trip and failed or late saves.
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
    Event: window.Event,
    KeyboardEvent: window.KeyboardEvent,
    FileReader: window.FileReader,
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    getComputedStyle: window.getComputedStyle.bind(window),
})

const vueRuntime = await import('vue')
const {compile, createApp, h, nextTick, reactive} = vueRuntime
const {createI18n} = await import('vue-i18n')
const {createStore} = await import('vuex')
const {Modal: BootstrapModal} = createRequire(import.meta.url)('bootstrap')
const settingsModule = (await import('../../src/store/modules/settings.js')).default

const MESSAGES = {
    common: JSON.parse(readFileSync(new URL('../../../utils/modules/i18n/en/common.json', import.meta.url), 'utf8')),
    studies: JSON.parse(readFileSync(new URL('../../../utils/modules/i18n/en/studies.json', import.meta.url), 'utf8')),
    modals: JSON.parse(readFileSync(new URL('../../../utils/modules/i18n/en/modals.json', import.meta.url), 'utf8')),
    errors: JSON.parse(readFileSync(new URL('../../../utils/modules/i18n/en/errors.json', import.meta.url), 'utf8')),
}

const GITHUB_REPO_URL = 'https://github.com/UKPLab/CARE'
const GITHUB_STAR_PROMPT_DISMISSED_KEY = 'github.starPrompt.dismissed'
const GITHUB_STAR_PROMPT_ENABLED_KEY = 'app.study.githubStarPrompt.enabled'
const STUDY_ID = 3
const SESSION_ID = 5
// Inline transition of the FinishModal dialog, it keeps the "hiding" phase open for a while.
const DIALOG_TRANSITION_MS = 50
// Longer than the longest chain of transitions here.
const SETTLE_MS = 3 * DIALOG_TRANSITION_MS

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

/** Evaluates the script and template of a Vue SFC, replacing specified imports with stubs. */
function loadOptions(url, stubs = {}) {
    const source = readFileSync(url, 'utf8')
    const script = url.pathname.endsWith('.vue') ? source.match(/<script>([\s\S]*?)<\/script>/)[1] : source
    const importPattern = /^import\s+([^'"]*?)\s+from\s+['"]([^'"]+)['"];?[ \t]*$/gm
    const names = []
    const values = []

    for (const [, clause, specifier] of script.matchAll(importPattern)) {
        const entries = parseImportBindings(clause)
        const fullyStubbed = entries.every(({local}) => local in stubs)
        let dependency
        if (!fullyStubbed && specifier.startsWith('.') && (specifier.endsWith('.vue') || specifier.endsWith('.js'))) {
            dependency = loadOptions(new URL(specifier, url), stubs)
        }
        if (specifier === 'vue') {
            dependency = vueRuntime
        }
        for (const {local, exported, isNamed} of entries) {
            names.push(local)
            values.push(stubs[local] ?? dependency?.[isNamed ? exported : 'default'] ?? {})
        }
    }

    const exports = [...script.matchAll(/export\s+(?:const|let|function)\s+(\w+)/g)].map(m => m[1])
    const body = script
        .replace(importPattern, '')
        .replace(/export default/, 'const defaultExport =')
        .replace(/export (?=(?:const|let|function)\b)/g, '')
    const result = new Function(
        ...names,
        `${body}\nreturn {${exports.join(',')}${exports.length ? ',' : ''} default: typeof defaultExport === 'undefined' ? undefined : defaultExport};`,
    )(...values)

    const template = source.match(/<template>([\s\S]*)<\/template>/)
    if (result.default && template) {
        result.default.render = compile(template[1], {isCustomElement: tag => tag === 'vr'})
    }
    return result
}

function loadComponent(path, stubs = {}) {
    return loadOptions(new URL(`../../src/${path}`, import.meta.url), stubs).default
}

const LoadIconStub = {
    props: ['iconName', 'name', 'size'],
    render() {
        return h('span', {
            class: 'icon-stub',
            'data-icon': this.iconName || this.name || '',
            'data-size': this.size != null ? String(this.size) : '',
        })
    },
}

const BasicButtonStub = {
    props: ['text', 'title', 'icon', 'disabled', 'loading'],
    emits: ['click'],
    render() {
        return h(
            'button',
            {
                type: 'button',
                disabled: this.disabled || this.loading,
                onClick: () => {
                    if (!this.disabled && !this.loading) {
                        this.$emit('click')
                    }
                },
            },
            this.$slots.default ? this.$slots.default() : (this.text ?? this.title ?? ''),
        )
    },
}

const EmptyStub = {render: () => null}

const BasicModal = loadComponent('basic/Modal.vue', {
    Modal: BootstrapModal,
    uuid: () => 'uuid',
})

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

function mountComponent(component, {props = {}, globals = {}, provides = {}, store} = {}) {
    const app = createApp(component, props)
    app.use(createI18n({legacy: true, locale: 'en', messages: {en: MESSAGES}, missingWarn: false, fallbackWarn: false}))
    if (store) {
        app.use(store)
    }
    app.config.warnHandler = () => {}
    app.config.errorHandler = error => errors.push(error)
    for (const [key, value] of Object.entries(provides)) {
        app.provide(key, value)
    }
    Object.assign(app.config.globalProperties, globals)
    const host = document.createElement('div')
    document.body.append(host)
    cleanups.push(() => app.unmount())
    return {vm: app.mount(host), host}
}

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

function assertPageClean() {
    assert.deepEqual(errors.map(String), [])
    assert.equal(document.querySelectorAll('.modal-backdrop').length, 0, 'orphan backdrop')
    assert.equal(document.querySelectorAll('.modal').length, 0, 'orphan modal element')
    assert.equal(document.body.classList.contains('modal-open'), false, 'body keeps modal-open')
    assert.equal(document.body.style.overflow, '', 'body keeps scroll lock')
    assert.equal(document.body.style.paddingRight, '', 'body keeps scrollbar padding')
}

function createStudyStore({initialSettings = {}, studySessionOverrides = {}} = {}) {
    const session = reactive({
        id: SESSION_ID,
        studyId: STUDY_ID,
        userId: 1,
        start: '2026-01-01T00:00:00Z',
        end: null,
        studyStepId: 10,
        studyStepIdMax: 10,
        ...studySessionOverrides,
    })

    const store = createStore({
        modules: {
            settings: {
                ...settingsModule,
                state: () => ({...initialSettings}),
            },
            auth: {
                namespaced: true,
                getters: {
                    getUserId: () => 1,
                    isAdmin: () => false,
                },
            },
            table: {
                namespaced: true,
                modules: {
                    study: {
                        namespaced: true,
                        getters: {
                            get: () => () => ({id: STUDY_ID, name: 'Demo Study', closed: null, timeLimit: 0, multipleSubmit: false}),
                            getByHash: () => () => null,
                        },
                    },
                    study_session: {
                        namespaced: true,
                        getters: {
                            get: () => () => session,
                            getByKey: () => () => [session],
                        },
                    },
                    study_step: {
                        namespaced: true,
                        getters: {
                            getByKey: () => () => [{id: 10, studyId: STUDY_ID, studyStepPrevious: null}],
                        },
                    },
                },
            },
        },
    })

    return {store, session}
}

function mountStudy({initialSettings = {}, finishDialogTransitionMs = 0, picker = false} = {}) {
    const {store, session} = createStudyStore({initialSettings, studySessionOverrides: picker ? {start: null} : {}})
    const socketEmits = []
    const toasts = []

    const Study = loadComponent('components/Study.vue', {
        Modal: BasicModal,
        BasicModal,
        BasicButton: BasicButtonStub,
        LoadIcon: LoadIconStub,
        StudyModal: picker ? loadComponent('components/study/StudyModal.vue', {
            Modal: BasicModal, StudyParticipationDetails: EmptyStub, StudySessionPicker: EmptyStub,
            BasicButton: BasicButtonStub, Loader: EmptyStub,
        }) : EmptyStub,
        StudyInstructions: EmptyStub,
        StudyErrorPage: EmptyStub,
        ReadOnlyBadge: EmptyStub,
        StudyWorkspace: EmptyStub,
        resolveApiMessage: response => response.message,
    })

    const {vm} = mountComponent(Study, {
        props: {initStudySessionId: SESSION_ID},
        store,
        provides: {setStatsContext: () => {}},
        globals: {
            $socket: {
                id: 'session-one',
                connected: true,
                timeout() { return this },
                emit: (event, payload, ack) => {
                    socketEmits.push({event, payload, ack})
                },
            },
            eventBus: {
                emit: (event, payload) => toasts.push({event, ...payload}),
            },
            $router: {push: async () => {}},
        },
    })

    if (finishDialogTransitionMs > 0) {
        const finishDialogStyle = vm.$refs.studyFinishModal.$refs.modal.$refs.Modal.querySelector('.modal-dialog').style
        finishDialogStyle.transitionDuration = `${finishDialogTransitionMs / 1000}s`
        finishDialogStyle.transitionDelay = '0s'
    }

    return {vm, store, session, socketEmits, toasts}
}

test('Finishing a study opens GitHubStarModal after FinishModal hides (ack before hide)', async () => {
    const {vm, socketEmits, toasts} = mountStudy({finishDialogTransitionMs: DIALOG_TRANSITION_MS})

    vm.finish()
    const finishModal = vm.$refs.studyFinishModal.$refs.modal
    await waitFor(() => finishModal.isShown, 'FinishModal to be shown')

    finishModal.$refs.Modal.querySelector('.btn-success').click()
    assert.equal(socketEmits.length, 1)
    assert.equal(socketEmits[0].event, 'studySessionFinish')
    assert.deepEqual(socketEmits[0].payload, {studySessionId: SESSION_ID})

    // Ack arrives while FinishModal is still mid-transition hiding.
    socketEmits[0].ack({success: true})
    await nextTick()

    const starModal = vm.$refs.githubStarModal.$refs.modal
    assert.equal(starModal.isShown, false, 'GitHubStarModal must wait until FinishModal finishes hiding')

    await waitFor(() => !finishModal.isShown, 'FinishModal to hide')
    await waitFor(() => starModal.isShown, 'GitHubStarModal to show after FinishModal hides')
    assert.equal(toasts.length, 1)
    assert.equal(toasts[0].variant, 'success')
    assert.equal(starModal.$refs.Modal.querySelector('#githubStarDoNotShowAgain').checked, false)

    // Clean close leaves no orphan modal elements or body locks.
    vm.$refs.githubStarModal.close()
    await waitFor(() => !starModal.isShown, 'GitHubStarModal to hide')
    cleanups.pop()()
    await nextTick()
    await wait(SETTLE_MS)
    assertPageClean()
})

test('Finishing a study still opens GitHubStarModal when ack arrives after FinishModal hides', async () => {
    const {vm, socketEmits} = mountStudy()

    vm.finish()
    const finishModal = vm.$refs.studyFinishModal.$refs.modal
    await waitFor(() => finishModal.isShown, 'FinishModal to be shown')

    finishModal.$refs.Modal.querySelector('.btn-success').click()
    await waitFor(() => !finishModal.isShown, 'FinishModal to finish hiding first')

    const starModal = vm.$refs.githubStarModal.$refs.modal
    assert.equal(starModal.isShown, false)

    socketEmits[0].ack({success: true})
    await waitFor(() => starModal.isShown, 'GitHubStarModal to open on delayed ack')
})

test('Failed studySessionFinish and cancelling FinishModal do not open GitHubStarModal', async () => {
    const failedRun = mountStudy()
    failedRun.vm.finish()
    const finishModal = failedRun.vm.$refs.studyFinishModal.$refs.modal
    await waitFor(() => finishModal.isShown, 'FinishModal to be shown')

    finishModal.$refs.Modal.querySelector('.btn-success').click()
    failedRun.socketEmits[0].ack({success: false, message: 'Server error'})
    await wait(SETTLE_MS)

    assert.equal(failedRun.vm.$refs.githubStarModal.$refs.modal.isShown, false)
    assert.equal(failedRun.toasts[0].variant, 'danger')

    // Closing FinishModal directly without confirming finish must also skip the star prompt.
    const cancelRun = mountStudy()
    cancelRun.vm.finish()
    const cancelFinishModal = cancelRun.vm.$refs.studyFinishModal.$refs.modal
    await waitFor(() => cancelFinishModal.isShown, 'FinishModal to be shown')
    cancelFinishModal.close()
    await waitFor(() => !cancelFinishModal.isShown, 'FinishModal to hide')
    await wait(SETTLE_MS)

    assert.equal(cancelRun.socketEmits.length, 0)
    assert.equal(cancelRun.vm.$refs.githubStarModal.$refs.modal.isShown, false)
})

test('Admin setting app.study.githubStarPrompt.enabled = "false" suppresses the prompt', async () => {
    const {vm, socketEmits, toasts} = mountStudy({initialSettings: {[GITHUB_STAR_PROMPT_ENABLED_KEY]: 'false'}})

    vm.finish()
    const finishModal = vm.$refs.studyFinishModal.$refs.modal
    await waitFor(() => finishModal.isShown, 'FinishModal to be shown')
    finishModal.$refs.Modal.querySelector('.btn-success').click()
    socketEmits[0].ack({success: true})
    await waitFor(() => !finishModal.isShown, 'FinishModal to hide')
    await wait(SETTLE_MS)

    assert.equal(toasts[0].variant, 'success')
    assert.equal(vm.$refs.githubStarModal.$refs.modal.isShown, false)
    assert.equal(socketEmits.filter(e => e.event === 'appSettingSet').length, 0)

    // Finishing from the session picker keeps the picker open and shows no prompt either.
    const pickerRun = mountStudy({picker: true, initialSettings: {[GITHUB_STAR_PROMPT_ENABLED_KEY]: 'false'}})
    const picker = pickerRun.vm.$refs.studyModal
    await waitFor(() => picker.isShown(), 'session picker to open')
    picker.sessionAction({action: 'finishSession', params: {id: 42}})
    pickerRun.socketEmits[0].ack({success: true})
    await wait(SETTLE_MS)

    assert.equal(pickerRun.vm.$refs.githubStarModal.$refs.modal.isShown, false)
    assert.equal(picker.isShown(), true)
})

test('Dismissing GitHubStarModal without checking "Do not show again" reopens it on next finish', async () => {
    const {vm, store, socketEmits} = mountStudy()

    vm.finish()
    const finishModal = vm.$refs.studyFinishModal.$refs.modal
    await waitFor(() => finishModal.isShown, 'FinishModal to be shown')
    finishModal.$refs.Modal.querySelector('.btn-success').click()
    socketEmits[0].ack({success: true})

    const starModal = vm.$refs.githubStarModal.$refs.modal
    await waitFor(() => starModal.isShown, 'GitHubStarModal to show')

    // Close via "Maybe later" without checking the box.
    starModal.$refs.Modal.querySelector('.btn-secondary').click()
    await waitFor(() => !starModal.isShown, 'GitHubStarModal to hide')

    assert.equal(store.getters['settings/getValue'](GITHUB_STAR_PROMPT_DISMISSED_KEY), undefined)
    assert.equal(socketEmits.filter(e => e.event === 'appSettingSet').length, 0)

    // Completing another study should open the modal again.
    vm.finish()
    await waitFor(() => finishModal.isShown, 'FinishModal to reopen')
    finishModal.$refs.Modal.querySelector('.btn-success').click()
    socketEmits[1].ack({success: true})
    await waitFor(() => starModal.isShown, 'GitHubStarModal to reopen')
})

test('Checking "Do not show again" persists dismissal and suppresses future study-finish prompts', async () => {
    const {vm, store, socketEmits} = mountStudy()

    vm.finish()
    const finishModal = vm.$refs.studyFinishModal.$refs.modal
    await waitFor(() => finishModal.isShown, 'FinishModal to be shown')
    finishModal.$refs.Modal.querySelector('.btn-success').click()
    socketEmits[0].ack({success: true})

    const starModal = vm.$refs.githubStarModal.$refs.modal
    await waitFor(() => starModal.isShown, 'GitHubStarModal to show')

    const checkbox = starModal.$refs.Modal.querySelector('#githubStarDoNotShowAgain')
    checkbox.checked = true
    checkbox.dispatchEvent(new Event('change'))
    await nextTick()

    starModal.$refs.Modal.querySelector('.btn-secondary').click()
    await waitFor(() => !starModal.isShown, 'GitHubStarModal to hide')

    assert.equal(store.getters['settings/getValue'](GITHUB_STAR_PROMPT_DISMISSED_KEY), undefined)
    const setEmits = socketEmits.filter(e => e.event === 'appSettingSet')
    assert.equal(setEmits.length, 1)
    assert.deepEqual(setEmits[0].payload, {key: GITHUB_STAR_PROMPT_DISMISSED_KEY, value: 'true'})
    setEmits[0].ack(null, {success: true})
    assert.equal(store.getters['settings/getValue'](GITHUB_STAR_PROMPT_DISMISSED_KEY), 'true')

    // A later study finish must not show the star modal again.
    vm.finish()
    await waitFor(() => finishModal.isShown, 'FinishModal to show again')
    finishModal.$refs.Modal.querySelector('.btn-success').click()
    socketEmits[2].ack({success: true})
    await wait(SETTLE_MS)

    assert.equal(starModal.isShown, false)
})

test('Clicking "Star on GitHub" persists dismissal once and closes the modal', async () => {
    const {vm, store, socketEmits} = mountStudy()

    vm.finish()
    const finishModal = vm.$refs.studyFinishModal.$refs.modal
    await waitFor(() => finishModal.isShown, 'FinishModal to be shown')
    finishModal.$refs.Modal.querySelector('.btn-success').click()
    socketEmits[0].ack({success: true})

    const starModal = vm.$refs.githubStarModal.$refs.modal
    await waitFor(() => starModal.isShown, 'GitHubStarModal to show')

    const starLink = starModal.$refs.Modal.querySelector(`a[href="${GITHUB_REPO_URL}"]`)
    assert.ok(starLink, 'Star on GitHub link must exist')
    assert.equal(starLink.getAttribute('target'), '_blank')
    assert.equal(starLink.getAttribute('rel'), 'noopener noreferrer')
    // The accessible name is the visible label plus a visually hidden "(opens in a new tab)".
    assert.equal(starLink.hasAttribute('aria-label'), false)
    assert.equal(starLink.querySelector('.visually-hidden').textContent.trim(), MESSAGES.studies.githubStarModal.opensInNewTab)

    // Even if "Do not show again" is also checked, dismissal should only be emitted once.
    const checkbox = starModal.$refs.Modal.querySelector('#githubStarDoNotShowAgain')
    checkbox.checked = true
    checkbox.dispatchEvent(new Event('change'))
    await nextTick()

    starLink.click()
    await waitFor(() => !starModal.isShown, 'GitHubStarModal to close on Star click')

    assert.equal(store.getters['settings/getValue'](GITHUB_STAR_PROMPT_DISMISSED_KEY), undefined)
    const setEmits = socketEmits.filter(e => e.event === 'appSettingSet')
    assert.equal(setEmits.length, 1)
    assert.deepEqual(setEmits[0].payload, {key: GITHUB_STAR_PROMPT_DISMISSED_KEY, value: 'true'})
    setEmits[0].ack(null, {success: true})
    assert.equal(store.getters['settings/getValue'](GITHUB_STAR_PROMPT_DISMISSED_KEY), 'true')
})

test('settings/resetSettings clears per-user dismissal flag on session reset', () => {
    const {store} = createStudyStore({
        initialSettings: {
            [GITHUB_STAR_PROMPT_DISMISSED_KEY]: 'true',
            'app.theme.mode': 'dark',
        },
    })

    assert.equal(store.getters['settings/getValue'](GITHUB_STAR_PROMPT_DISMISSED_KEY), 'true')
    store.commit('settings/resetSettings')
    assert.equal(store.getters['settings/getValue'](GITHUB_STAR_PROMPT_DISMISSED_KEY), undefined)
    assert.deepEqual(store.getters['settings/getSettings'], {})
})

test('finishing from the picker shows the prompt and restores the picker on dismissal', async () => {
    const {vm, socketEmits} = mountStudy({picker: true})
    const picker = vm.$refs.studyModal
    await waitFor(() => picker.isShown(), 'session picker to open')
    picker.showSessions = true
    picker.sessionAction({action: 'finishSession', params: {id: 42}})
    assert.deepEqual(socketEmits[0].payload, {studySessionId: 42})
    socketEmits[0].ack({success: true})
    const prompt = vm.$refs.githubStarModal
    await waitFor(() => prompt.$refs.modal.isShown, 'prompt to open')
    assert.equal(picker.isShown(), false)
    prompt.close()
    await waitFor(() => picker.isShown(), 'session picker to resume')
    assert.equal(picker.showSessions, true)
})

test('rejected dismissal leaves the preference retryable', async () => {
    const {vm, store, socketEmits, toasts} = mountStudy()
    const prompt = vm.$refs.githubStarModal
    prompt.open()
    await waitFor(() => prompt.$refs.modal.isShown, 'prompt to open')
    prompt.onStarClick()
    await waitFor(() => socketEmits.length === 1, 'save to be sent')
    socketEmits[0].ack(null, {success: false})
    assert.equal(toasts.at(-1).variant, 'danger')
    assert.equal(store.getters['settings/getValue'](GITHUB_STAR_PROMPT_DISMISSED_KEY), undefined)
    prompt.open()
    await waitFor(() => prompt.$refs.modal.isShown, 'prompt to reopen')
    prompt.onStarClick()
    await waitFor(() => socketEmits.length === 2, 'retry to be sent')
    socketEmits[1].ack(null, {success: true})
    assert.equal(store.getters['settings/getValue'](GITHUB_STAR_PROMPT_DISMISSED_KEY), 'true')
})

test('unmounting a checked prompt on logout emits no preference write', async () => {
    const {vm, socketEmits} = mountStudy()
    const prompt = vm.$refs.githubStarModal
    prompt.open()
    await waitFor(() => prompt.$refs.modal.isShown, 'prompt to open')
    prompt.doNotShowAgain = true
    vm.$socket.connected = false
    cleanups.pop()()
    await wait(SETTLE_MS)
    assert.equal(socketEmits.length, 0)
})

test('a late save acknowledgement cannot update the next session', async () => {
    const {vm, store, socketEmits} = mountStudy()
    const prompt = vm.$refs.githubStarModal
    prompt.open()
    await waitFor(() => prompt.$refs.modal.isShown, 'prompt to open')
    prompt.onStarClick()
    await waitFor(() => socketEmits.length === 1, 'save to be sent')
    vm.$socket.id = 'session-two'
    store.commit('settings/resetSettings')
    socketEmits[0].ack(null, {success: true})
    assert.equal(store.getters['settings/getValue'](GITHUB_STAR_PROMPT_DISMISSED_KEY), undefined)
})
