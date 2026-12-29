/**
 * Shared setup of the AI Chatbot and assistance launcher tests: a Happy DOM document, the real
 * components, translations and Vue plugins, and a small store with the rights of one user.
 *
 * Replaced are the icons (loaded with Vite globs) and the form fields and preview of the problem report.
 *
 * @author Eyad Mohamed
 */
import assert from 'node:assert/strict'
import {register} from 'node:module'
import {setTimeout as wait} from 'node:timers/promises'
import {Window} from 'happy-dom'

const RENDER_NOTHING = 'export default {render: () => null}'
const FIELDS = `import {h} from 'vue'
export default {
    props: ['form', 'descriptionData'],
    emits: ['update:descriptionData'],
    methods: {clearErrors() {}},
    render() {
        return h('textarea', {
            id: 'reportDescription',
            value: Object.values(this.descriptionData)[0],
            onInput: event => this.$emit('update:descriptionData', {
                [Object.keys(this.descriptionData)[0]]: event.target.value,
            }),
        })
    },
}`
const ICON = `import {h} from 'vue'
export default {props: ['iconName', 'size'], render() { return h('i', {'data-icon': this.iconName}) }}`

register('./vueModuleHooks.js', import.meta.url, {
    data: {
        stubs: {
            '@/basic/Icon.vue': ICON,
            './icon/IconBootstrap.vue': RENDER_NOTHING,
            '@/components/problem_report/ProblemReportFields.vue': FIELDS,
            '@/components/problem_report/ProblemReportPreview.vue': RENDER_NOTHING,
            // Parts of App.vue without a role in these tests
            './auth/PostLoginPrompts.vue': RENDER_NOTHING,
            '@/basic/Toast.vue': RENDER_NOTHING,
            '@/basic/navigation/Topbar.vue': RENDER_NOTHING,
            '@/basic/ConnectionStatus.vue': RENDER_NOTHING,
            '@/basic/ApplicationLoading.vue': RENDER_NOTHING,
            '@/store/utils': 'export const createTable = () => {}',
            '@/assets/serverUrl': "export default () => ''",
            '@/assets/utils': `export const applyTheme = () => {}
export const resolveTheme = () => 'light'
export const getContrastColor = () => ''
export const shadeColor = () => ''
export const resolveApiMessage = () => ''`,
            '@/assets/behaviorLogger': 'export default class {}',
            '@/main.js': 'export const i18n = {}',
            '@/assets/locale.js': `export const applyLocale = () => {}
export const clearCachedLocale = () => {}
export const getAuthPageLocale = () => 'en'
export const getLocaleFromSettings = () => null
export const getStoredLocale = () => null
export const setStoredLocale = () => {}`,
        },
    },
})

export const window = new Window({url: 'http://care.test/dashboard'})
Object.assign(globalThis, {
    window,
    document: window.document,
    Document: window.Document,
    ShadowRoot: window.ShadowRoot,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    SVGElement: window.SVGElement,
    Node: window.Node,
    Event: window.Event,
    KeyboardEvent: window.KeyboardEvent,
    location: window.location,
    history: window.history,
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    getComputedStyle: window.getComputedStyle.bind(window),
})

const WINDOW_WIDTH = 1920
window.innerWidth = WINDOW_WIDTH
const resizeListeners = new Set()
for (const [method, change] of [['addEventListener', 'add'], ['removeEventListener', 'delete']]) {
    const original = window[method].bind(window)
    window[method] = (event, listener, options) => {
        if (event === 'resize') {
            resizeListeners[change](listener)
        }
        original(event, listener, options)
    }
}

/** Changes the window width. */
export async function resizeTo(width) {
    window.innerWidth = width
    window.dispatchEvent(new window.Event('resize'))
    await nextTick()
}

/** Number of listeners for the window size that are still registered. */
export const resizeListenerCount = () => resizeListeners.size

const {createApp, nextTick, reactive, h} = await import('vue')
const {createI18n} = await import('vue-i18n')
const {createStore} = await import('vuex')
const {createMemoryHistory, createRouter} = await import('vue-router')
const messages = {}
for (const locale of ['en', 'de', 'fr']) {
    messages[locale] = (await import(`../../../../utils/modules/i18n/${locale}/index.js`)).default
}

export {h, messages, nextTick, reactive, wait}

export const NAV_ELEMENTS = [
    {id: 1, name: 'Documents', path: 'documents', admin: false},
    {id: 2, name: 'Studies', path: 'studies', admin: false},
    {id: 3, name: 'Configurations', path: 'configurations', admin: false},
    {id: 4, name: 'AI Models', path: 'ai_models', admin: false},
    {id: 5, name: 'Users', path: 'users', admin: true},
]

export const viewRight = path => `frontend.dashboard.${path}.view`
export const UPLOAD_RIGHT = 'frontend.dashboard.documents.upload'

/**
 * Root getters for one user. Change `access` to change the rights while a component is mounted.
 * @param {{admin?: boolean, rights?: string[]}} access Rights of the user; administrators have all
 */
export function createGetters(access) {
    return {
        'table/nav_element/getAll': NAV_ELEMENTS,
        get 'auth/isAdmin'() {
            return access.admin === true
        },
        'auth/checkRight': right => access.admin === true || access.rights.includes(right),
    }
}

/** Vue I18n translate function outside a component. */
export const translate = locale => createI18n({legacy: false, locale, messages}).global.t

const PAGE = {render: () => h('main', {class: 'page'})}

/** Router with the kinds of pages the launcher distinguishes. */
async function createTestRouter(path) {
    const protectedPage = {requireAuth: true}
    const router = createRouter({
        history: createMemoryHistory(),
        routes: [
            {path: '/dashboard', component: PAGE, meta: {...protectedPage, aiChatbot: true}},
            {path: '/dashboard/:catchAll(.*)', component: PAGE, meta: {...protectedPage, aiChatbot: true}},
            {path: '/document/:id', component: PAGE, meta: protectedPage},
            {path: '/session/:id', component: PAGE, meta: protectedPage},
            {path: '/login', name: 'login', component: PAGE, meta: {}},
        ],
    })
    await router.push(path)
    return router
}

const cleanups = []
// Bootstrap registers its own
let resizeListenersBefore = 0

/**
 * Mounts a component with the real plugins.
 * @returns {Promise<Object>} {vm, host, router, access, settings, emitted, unmount}
 */
export async function mount(component, {props = {}, path = '/dashboard/studies', access = {admin: true, rights: []}, report = true, locale = 'en'} = {}) {
    const user = reactive(access)
    const settings = reactive({'problemReport.enabled': String(report)})
    const router = await createTestRouter(path)
    const getters = createGetters(user)
    const store = createStore({
        state: {settings},
        mutations: {'settings/resetSettings': () => {}},
        getters: {
            ...Object.fromEntries(Object.keys(getters).map(name => [name, () => getters[name]])),
            'settings/getValue': () => key => settings[key],
            'settings/getSettings': () => settings,
            'auth/isAuthenticated': () => true,
            'auth/getUser': () => ({id: 1, acceptStats: false}),
        },
    })
    const emitted = {toast: [], socket: []}
    const errors = []
    const app = createApp(component, props)
    app.use(createI18n({legacy: true, locale, messages})).use(store).use(router)
    app.config.warnHandler = message => errors.push(message)
    app.config.errorHandler = error => errors.push(error)
    const socket = {
        connected: true,
        emit: (event, _data, callback) => {
            emitted.socket.push(event)
            callback?.(null, {success: true, data: {}})
        },
        timeout: () => socket,
    }
    Object.assign(app.config.globalProperties, {
        $socket: socket,
        eventBus: {emit: (event, data) => emitted[event]?.push(data)},
    })
    if (cleanups.length === 0) {
        resizeListenersBefore = resizeListenerCount()
    }
    const host = document.createElement('div')
    document.body.append(host)
    let mounted = true
    const unmount = () => {
        if (mounted) {
            mounted = false
            app.unmount()
        }
    }
    cleanups.push(() => {
        unmount()
        assert.deepEqual(errors.map(String), [], 'Vue warnings and errors')
    })
    return {vm: app.mount(host), host, router, access: user, settings, emitted, unmount}
}

/** Unmounts everything a test has mounted and empties the document. */
export async function cleanUp() {
    try {
        while (cleanups.length) {
            cleanups.pop()()
        }
        await wait(50)
        assert.equal(resizeListenerCount(), resizeListenersBefore, 'resize listeners left behind')
        assert.equal(document.body.className, '', 'class left on body')
        assert.equal(document.body.getAttribute('style') || '', '', 'style left on body')
    } finally {
        cleanups.length = 0
        window.innerWidth = WINDOW_WIDTH
        document.body.innerHTML = ''
        document.body.removeAttribute('style')
        document.body.removeAttribute('class')
    }
}

export async function waitFor(condition, label) {
    const deadline = Date.now() + 5000
    while (Date.now() < deadline) {
        if (condition()) {
            return
        }
        await wait(5)
    }
    assert.fail(`Timed out waiting for ${label}`)
}

export const isVisible = element => Boolean(element) && element.style.display !== 'none'

/** Finds a button by its accessible name. */
export function button(name, root = document) {
    return [...root.querySelectorAll('button')]
        .find(element => (element.getAttribute('aria-label') || element.textContent).trim() === name)
}

export async function click(element) {
    element.dispatchEvent(new window.MouseEvent('click', {bubbles: true, cancelable: true}))
    await nextTick()
}

export async function press(element, key, init = {}) {
    const event = new window.KeyboardEvent('keydown', {key, bubbles: true, cancelable: true, ...init})
    element.dispatchEvent(event)
    await nextTick()
    return event
}

export async function type(element, text) {
    element.value = text
    element.dispatchEvent(new window.Event('input', {bubbles: true}))
    await nextTick()
}
