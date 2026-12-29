/**
 * Tests of the Criteria tab of the Assessment Management Dashboard (Phase C: versioned criteria).
 *
 * Pure parts (form mapping, settings rows, bound ranges, validation, request helper) run directly. The components
 * are the real ones (PointBoundField, SettingsEditor, CriterionModal with its two steps, StepperModal, BasicModal
 * and the shared VersionsModal) mounted with the real Vue, vue-i18n, Bootstrap and the English catalog on a Happy
 * DOM document. The dashboard page with its three tabs, the rubric and assessment modals and the selection step are
 * tested in assessment-dashboard.test.js. Only BasicTable, BasicButton and
 * ConfirmModal are light stand-ins, and the backend is an in-memory fake that follows the criterion* socket contract
 * of backend/webserver/sockets/criterion.js: `criterionGetLatest`, `criterionGetVersions`, `criterionGet`,
 * `criterionCreate`, `criterionCreateVersion` (the backend assigns the version number and refuses one sent by the
 * client) and `criterionDelete` (soft delete, refused while referenced). The real events run against PostgreSQL in
 * the backend suites; no browser test is claimed here.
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
Object.assign(globalThis, {
    window,
    document: window.document,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    SVGElement: window.SVGElement,
    Document: window.Document,
    ShadowRoot: window.ShadowRoot,
    Node: window.Node,
    Event: window.Event,
    getComputedStyle: window.getComputedStyle.bind(window),
})

const {compile, createApp, h, nextTick} = await import('vue')
const {createI18n} = await import('vue-i18n')
const {Modal: BootstrapModal} = createRequire(import.meta.url)('bootstrap')

const DIR = '../src/components/dashboard/assessments/'
const form = await import(`${DIR}criterionForm.js`)
const settingsLib = await import(`${DIR}settingsForm.js`)
const boundsLib = await import(`${DIR}pointBounds.js`)
const socketLib = await import(`${DIR}assessmentSocket.js`)
const failureLib = await import(`${DIR}failureMessage.js`)
const validation = await import(`${DIR}assessmentValidation.js`)
const multilingualLib = await import(`${DIR}multilingual.js`)
const scoringLib = await import(`${DIR}scoringOptions.js`)
const orderLib = await import(`${DIR}orderList.js`)
const LOCALES = [{code: 'de', name: 'Deutsch', flag: '🇩🇪'}, {code: 'en', name: 'English', flag: '🇬🇧'}, {code: 'fr', name: 'Français', flag: '🇫🇷'}]

const en = JSON.parse(readFileSync(new URL('../../utils/modules/i18n/en/assessmentManagement.json', import.meta.url), 'utf8'))
const MESSAGES = {
    assessmentManagement: en,
    errors: JSON.parse(readFileSync(new URL('../../utils/modules/i18n/en/errors.json', import.meta.url), 'utf8')),
    common: {close: 'Close', previous: 'Previous', nextText: 'Next', submitText: 'Submit', abort: 'Abort', confirm: 'Confirm'},
}

/** Evaluates the options object and the template of an SFC, replacing its imports with the given stubs. */
function loadComponent(path, stubs = {}) {
    const source = readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
    const script = source.match(/<script>([\s\S]*?)<\/script>/)[1]
    const importPattern = /^import\s+([^'"]*?)\s+from\s+['"][^'"]+['"];?[ \t]*$/gm
    const names = [...script.matchAll(importPattern)].flatMap(([, clause]) =>
        clause.replace(/[{}]/g, '').split(',').map(name => name.trim().split(/\s+as\s+/).pop()).filter(Boolean))
    const options = new Function(...names, script.replace(importPattern, '').replace('export default', 'return'))(
        ...names.map(name => stubs[name] ?? {}))
    const template = source.match(/<template>([\s\S]*)<\/template>/)[1]
    return {...options, render: compile(template, {isCustomElement: tag => tag === 'vr'})}
}

const translate = key => key.split('.').reduce((node, part) => node?.[part], MESSAGES) ?? key


// A button that renders its title or text; clicks and `disabled` reach the element like on the real one.
const BasicButton = {
    props: ['text', 'title', 'icon', 'disabled'],
    render() {
        return h('button', {disabled: this.disabled, 'data-icon': this.icon, title: this.title}, this.$slots.default ? this.$slots.default() : (this.text ?? this.title ?? ''))
    },
}
const ModalContent = loadComponent('basic/ModalContent.vue')
const BasicModal = loadComponent('basic/Modal.vue', {Modal: BootstrapModal, ModalContent, uuid: () => 'uuid'})
const StepperModal = loadComponent('basic/modal/StepperModal.vue', {BasicModal, BasicButton})
const AssessmentFormField = loadComponent('components/dashboard/assessments/AssessmentFormField.vue')
const FormHelp = {props: ['help'], render() { return h('span', {class: 'form-help'}, this.help) }}
const FormCollapsible = loadComponent('basic/form/Collapsible.vue', {LoadIcon: {render: () => null}})
// FormElement only frames the slider: render the element slot
const FormElement = {props: ['options'], render() { return h('div', {'data-test': 'form-element'}, this.$slots.element?.({id: this.options.key, blur: () => {}})) }}
const rangeSliderLib = await import('../src/basic/form/rangeSlider.js')
const FormRangeSlider = loadComponent('basic/form/RangeSlider.vue', {translateMaybeKey: text => text, ...rangeSliderLib})
const FormSlider = loadComponent('basic/form/Slider.vue', {FormElement, FormRangeSlider, translateMaybeKey: text => text})
const LanguageFlag = loadComponent('components/dashboard/assessments/LanguageFlag.vue', {flagGb: '/flags/gb.svg', flagDe: '/flags/de.svg', flagFr: '/flags/fr.svg'})
const ContentLanguageSelect = loadComponent('components/dashboard/assessments/ContentLanguageSelect.vue', {
    BasicButton: BasicButton, LanguageFlag, SUPPORTED_LOCALES: LOCALES, CONTENT_LANGUAGES: multilingualLib.CONTENT_LANGUAGES,
})
const MultilingualInput = loadComponent('components/dashboard/assessments/MultilingualInput.vue', {
    ContentLanguageSelect, FormHelp, translatedLanguages: multilingualLib.translatedLanguages,
    AssessmentFormField, DEFAULT_CONTENT_LANGUAGE: multilingualLib.DEFAULT_CONTENT_LANGUAGE, localized: multilingualLib.localized,
})
const PointBoundField = loadComponent('components/dashboard/assessments/PointBoundField.vue', {
    FormSlider, parsePoints: validation.parsePoints, sliderRange: boundsLib.sliderRange, sliderStep: boundsLib.sliderStep,
})
const SettingsEditor = loadComponent('components/dashboard/assessments/SettingsEditor.vue', {
    BasicButton, FormCollapsible, SETTINGS_LIMITS: settingsLib.SETTINGS_LIMITS,
    emptySettingsRow: settingsLib.emptySettingsRow, validateSettingsRows: settingsLib.validateSettingsRows,
})
const CriterionDetailsStep = loadComponent('components/dashboard/assessments/CriterionDetailsStep.vue', {
    ContentLanguageSelect, MultilingualInput, PointBoundField, SettingsEditor, translatedLanguages: multilingualLib.translatedLanguages,
})
const chainSlide = await import(`${DIR}chainSlide.js`)
const ScoringOptionsStep = loadComponent('components/dashboard/assessments/ScoringOptionsStep.vue', {
    ...chainSlide,
    BasicButton, AssessmentFormField, ContentLanguageSelect, MultilingualInput, parsePoints: validation.parsePoints,
    pointBounds: form.pointBounds, translatedLanguages: multilingualLib.translatedLanguages, ...scoringLib,
})
// The mixin of the scoring list, evaluated like the script of a component
const scoringListMixin = (() => {
    const source = readFileSync(new URL('../src/components/dashboard/assessments/scoringListMixin.js', import.meta.url), 'utf8')
    const stubs = {...form, ...multilingualLib, ...scoringLib}
    const body = source.replace(/^import[^\n]*\n/gm, '').replace('export default', 'return')
    return new Function(...Object.keys(stubs), body)(...Object.values(stubs))
})()
const CriterionModal = loadComponent('components/dashboard/assessments/CriterionModal.vue', {
    scoringListMixin,
    StepperModal,
    CriterionDetailsStep,
    ScoringOptionsStep,
    failureText: failureLib.failureText,
    requestAssessment: socketLib.requestAssessment,
    shownFieldErrors: validation.shownFieldErrors,
    ...form,
    ...scoringLib,
    ...multilingualLib,
})

// ---------------------------------------------------------------------------------------------------------------
// Fake backend with the criterion* contract (Phase B backend: automatic version numbers, soft delete)

const clone = value => JSON.parse(JSON.stringify(value))
const ok = data => ({success: true, data})
const fail = (key, params = {}, message = key) => ({success: false, key, params, message})

function makeBackend(seed = []) {
    let nextId = 1000
    let nextGroup = 500
    const rows = clone(seed).map(row => ({deleted: false, ...row}))
    const referenced = new Set()
    const live = group => rows.filter(row => !row.deleted && row.criterionGroupId === group)
    // one above the highest leading integer of every label of the group, deleted versions included: never reused
    const nextNumber = group => String(1 + Math.max(0, ...rows.filter(row => row.criterionGroupId === group).map(row => parseInt(row.versionNumber, 10) || 0)))
    const store = (fields, group) => {
        const id = ++nextId
        const row = {
            ...clone(fields), id, criterionGroupId: group, versionNumber: nextNumber(group), deleted: false,
            createdAt: '2026-11-10T10:00:00.000Z',
            scoringOptions: (fields.scoringOptions ?? []).map((option, i) => ({id: id * 10 + i, criterionId: id, ...option}))
                .sort((a, b) => a.points - b.points || a.id - b.id),
        }
        delete row.copyFromId
        rows.push(row)
        return clone(row)
    }
    const refuseClientNumber = payload => ('versionNumber' in payload
        ? fail('errors.assessment.versionNumberNotAllowed', {}, 'The version number is assigned automatically.') : null)
    return {
        rows,
        referenced,
        handlers: {
            criterionGetLatest: () => {
                const groups = [...new Set(rows.filter(row => !row.deleted).map(row => row.criterionGroupId))]
                return ok(groups.map(group => {
                    const versions = live(group)
                    const latest = versions.reduce((a, b) => (b.id > a.id ? b : a))
                    const {scoringOptions, deleted, ...plain} = clone(latest) // eslint-disable-line no-unused-vars
                    return {...plain, versionCount: versions.length}
                }))
            },
            criterionGetVersions: ({criterionGroupId}) => {
                const versions = live(criterionGroupId).sort((a, b) => b.id - a.id)
                return versions.length
                    ? ok(versions.map(({id, criterionGroupId: group, versionNumber, name, createdAt}) => ({id, criterionGroupId: group, versionNumber, name, createdAt})))
                    : fail('errors.assessment.criterion.groupNotFound')
            },
            criterionGet: ({criterionId}) => {
                const row = rows.find(r => r.id === criterionId && !r.deleted)
                return row ? ok(clone(row)) : fail('errors.assessment.criterion.notFound')
            },
            criterionCreate: payload => refuseClientNumber(payload) ?? ok(store(payload, ++nextGroup)),
            criterionCreateVersion: payload => {
                const refused = refuseClientNumber(payload)
                if (refused) return refused
                const source = rows.find(r => r.id === payload.copyFromId)
                if (!source || source.criterionGroupId !== payload.criterionGroupId) {
                    return fail('errors.assessment.criterion.copySourceMismatch')
                }
                return ok(store(payload, payload.criterionGroupId))
            },
            criterionDelete: ({criterionId}) => {
                const row = rows.find(r => r.id === criterionId && !r.deleted)
                if (!row) return fail('errors.assessment.criterion.notFound')
                if (referenced.has(criterionId)) {
                    return fail('errors.assessment.criterion.inUse', {criterionId, count: 1, rubricIds: '7'},
                        `Criterion version ${criterionId} cannot be deleted: it is used by 1 rubric version(s) (7).`)
                }
                row.deleted = true
                const rest = live(row.criterionGroupId)
                return ok({id: row.id, criterionGroupId: row.criterionGroupId, latestVersionId: rest.length ? Math.max(...rest.map(r => r.id)) : null})
            },
        },
    }
}

const criterion = (id, group, version, extra = {}) => ({
    id, criterionGroupId: group, versionNumber: version, name: `Criterion ${group}`, description: 'desc',
    minPoints: -2, maxPoints: 3.5, settings: {tag: 'x', weight: 5, strict: true},
    createdAt: `2026-11-0${id % 9 + 1}T08:00:00.000Z`,
    scoringOptions: [
        // as the backend answers: sorted by points, multilingual descriptions, no stored order
        {id: id * 10 + 1, criterionId: id, points: -2, description: {en: 'worst'}},
        {id: id * 10 + 2, criterionId: id, points: 3.5, description: {en: 'best'}},
    ],
    ...extra,
})

/** Socket whose answers come from handlers; a handler returning undefined leaves the ack pending. */
function fakeSocket(handlers) {
    const calls = []
    const pending = []
    return {
        connected: true,
        calls,
        pending,
        emit(event, payload, ack) {
            calls.push({event, payload: clone(payload)})
            const response = handlers[event]?.(payload)
            if (response === undefined) {
                pending.push({event, ack})
            } else {
                queueMicrotask(() => ack(response))
            }
        },
    }
}

// ---------------------------------------------------------------------------------------------------------------
// Mounting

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
    await wait(60)
    document.body.innerHTML = ''
    document.body.removeAttribute('style')
    document.body.removeAttribute('class')
    assert.deepEqual(errors.map(String), [])
    errors = []
})

function mount(component, props, globals) {
    const app = createApp({render: () => h(component, {ref: 'root', ...props})})
    app.use(createI18n({legacy: true, locale: 'en', messages: {en: MESSAGES}, missingWarn: false, fallbackWarn: false}))
    app.config.warnHandler = () => {}
    app.config.errorHandler = error => errors.push(error)
    Object.assign(app.config.globalProperties, globals)
    const host = document.createElement('div')
    document.body.append(host)
    cleanups.push(() => app.unmount())
    return app.mount(host).$refs.root
}

async function waitFor(condition, label) {
    for (let i = 0; i < 300; i++) {
        if (condition()) return
        await wait(2)
    }
    assert.fail(`Timed out waiting for ${label}`)
}

const flush = async () => {
    await wait(5)
    await nextTick()
}
const text = element => element.textContent.replace(/\s+/g, ' ').trim()
const $ = selector => document.querySelector(selector)
const $$ = selector => [...document.querySelectorAll(selector)]
// a button by its visible text, or an icon-only button by its tooltip / accessible name
const buttonByText = label => $$('button').find(b => text(b) === label || (text(b) === '' && (b.title === label || b.getAttribute('aria-label') === label)))
const fire = (element, type) => element.dispatchEvent(new window.Event(type, {bubbles: true}))

/** Sets an input like a user: one event, then Vue renders before the next field changes. */
async function setValue(selector, value) {
    const element = $(selector)
    element.value = value
    fire(element, element.tagName === 'SELECT' ? 'change' : 'input')
    await nextTick()
}

async function setChecked(selector, checked) {
    const element = $(selector)
    element.checked = checked
    fire(element, 'change')
    await nextTick()
}

async function click(label) {
    const button = buttonByText(label)
    assert.ok(button, `button "${label}" not found, have: ${$$('button').map(text).join(' | ')}`)
    assert.equal(button.disabled, false, `button "${label}" is disabled`)
    fire(button, 'click')
    await flush()
}

/** Mounts the real CriterionModal over a fake backend. */
function mountModal({criteria = [], backend = makeBackend(criteria), socket = fakeSocket(backend.handlers)} = {}) {
    const toasts = []
    const saved = []
    const modal = mount(CriterionModal, {onSaved: data => saved.push(data)}, {
        $socket: socket,
        eventBus: {emit: (event, data) => toasts.push({event, ...data})},
    })
    return {modal, socket, backend, toasts, saved}
}

const isOpen = modal => modal.$refs.stepper.$refs.stepperModal.isShown
const optionPoints = () => $$('[data-option]').map(box => text(box))
const selectedBox = () => text($('[data-option].btn-primary'))
const editorPoints = () => $('[id^="option-points-"]')
const editorDescription = () => $('textarea[id^="option-description-"]')
async function addOption(points, description) {
    await click('Add Scoring Option')
    await setValue(`#${editorPoints().id}`, points)
    if (description !== undefined) await setValue(`#${editorDescription().id}`, description)
}
async function chooseLanguage(code, field) {
    // every field has its own dropdown: with a field only that one, else the user switches each field shown
    const items = field
        ? [$(`#${field}-language ~ .dropdown-menu [data-language="${code}"]`)]
        : $$(`.dropdown-menu [data-language="${code}"]`)
    for (const item of items) {
        fire(item, 'click')
        await nextTick()
    }
    await flush()
}
const openSettings = async () => {
    fire($('.collapsible-header'), 'click')
    await flush()
}
const settingRows = () => $$('[id^="settings-key-"]').map(key => [key.value, $(`#${key.id.replace('key', 'value')}`).value])

async function fillDetails(values) {
    for (const [selector, value] of Object.entries(values)) {
        await setValue(selector, value)
    }
}

// ---------------------------------------------------------------------------------------------------------------
// 1. Settings rows (pure)

test('settings rows: stored values keep their JSON type until edited, typed values are strings, keys are trimmed', () => {
    const rows = settingsLib.rowsFromSettings({a: 'text', n: 5, b: false})
    assert.deepEqual(rows.map(r => [r.key, r.value]), [['a', 'text'], ['n', '5'], ['b', 'false']])
    assert.deepEqual(settingsLib.settingsFromRows(rows), {a: 'text', n: 5, b: false}, 'untouched: types preserved')

    const edited = rows.map(r => (r.key === 'n' ? {...r, value: '6', raw: undefined} : r))
    assert.deepEqual(settingsLib.settingsFromRows(edited), {a: 'text', n: '6', b: false}, 'an edited value becomes a string')

    const typed = [{...settingsLib.emptySettingsRow(), key: '  level ', value: '3'}, {...settingsLib.emptySettingsRow(), key: 'ok', value: 'true'}]
    assert.deepEqual(settingsLib.settingsFromRows(typed), {level: '3', ok: 'true'}, 'new input is stored as strings, even if it looks like a number or boolean')
    assert.deepEqual(settingsLib.settingsFromRows([]), {})
    assert.deepEqual(settingsLib.rowsFromSettings(null), [])
})

test('settings rows: function, expertLevel and subjective are ordinary keys', () => {
    const settings = {function: 'x', expertLevel: 2, subjective: true}
    assert.deepEqual(settingsLib.settingsFromRows(settingsLib.rowsFromSettings(settings)), settings)
    assert.deepEqual(settingsLib.validateSettingsRows(settingsLib.rowsFromSettings(settings)), {rows: {}})
})

test('settings validation: empty, duplicate, too long and unsafe keys, long values and too many rows', () => {
    const row = (key, value = '', raw) => ({...settingsLib.emptySettingsRow(), key, value, raw})
    const [blank, ok1, dupA, dupB, long, unsafe1, unsafe2, unsafe3, spaced] = [
        row('  '), row('a'), row('d'), row(' d '), row('k'.repeat(256)),
        row('__proto__'), row('constructor'), row('prototype'), row('  trimmed  ')]
    const result = settingsLib.validateSettingsRows([blank, ok1, dupA, dupB, long, unsafe1, unsafe2, unsafe3, spaced])
    assert.equal(result.rows[blank.uid].key, 'settingsKeyRequired')
    assert.equal(result.rows[ok1.uid], undefined)
    assert.equal(result.rows[dupA.uid].key, 'settingsKeyDuplicate', 'both rows of a duplicate are marked')
    assert.equal(result.rows[dupB.uid].key, 'settingsKeyDuplicate')
    assert.equal(result.rows[long.uid].key, 'settingsKeyTooLong')
    for (const unsafe of [unsafe1, unsafe2, unsafe3]) assert.equal(result.rows[unsafe.uid].key, 'settingsKeyUnsafe')
    assert.equal(result.rows[spaced.uid], undefined)

    const longValue = row('v', 'x'.repeat(10001))
    assert.equal(settingsLib.validateSettingsRows([longValue]).rows[longValue.uid].value, 'settingsValueTooLong')
    assert.equal(settingsLib.settingsRowsValid([row('v', 'x'.repeat(10000))]), true)
    assert.equal(settingsLib.settingsRowsValid([row('v', 'x'.repeat(10001))]), false)
    assert.equal(settingsLib.settingsRowsValid([row('n', '1'.repeat(20000), 5)]), true, 'a stored non-text value is not length-checked')
    const many = Array.from({length: 101}, (_, i) => row(`key${i}`))
    assert.equal(settingsLib.validateSettingsRows(many).general, 'settingsTooMany')
    assert.equal(settingsLib.settingsRowsValid(many.slice(0, 100)), true)
})

// ---------------------------------------------------------------------------------------------------------------
// 2. Bounds (pure)

test('bounds: parseBound reads any finite number, empty and invalid text are null', () => {
    assert.equal(boundsLib.parseBound('-2.5'), -2.5)
    assert.equal(boundsLib.parseBound('0'), 0)
    assert.equal(boundsLib.parseBound(''), null)
    assert.equal(boundsLib.parseBound('abc'), null)
    assert.equal(boundsLib.parseBound('Infinity'), null)
})

test('bounds: the slider range is -10..10 by default, grows with the entered values and shrinks back, and holds both bounds', () => {
    assert.deepEqual(boundsLib.sliderRange(null), {min: -10, max: 10})
    assert.deepEqual(boundsLib.sliderRange(3), {min: -10, max: 10})
    assert.deepEqual(boundsLib.sliderRange(25), {min: -10, max: 30})
    assert.deepEqual(boundsLib.sliderRange(-137.5), {min: -140, max: 10})
    assert.deepEqual(boundsLib.sliderRange(5, 250), {min: -10, max: 250}, 'the other bound is inside the range too')
    assert.deepEqual(boundsLib.sliderRange(-3, null), {min: -10, max: 10}, 'back to the default when the large value is gone')
    assert.equal(boundsLib.sliderStep(2), 1)
    assert.equal(boundsLib.sliderStep(2.5), 0.1)
    assert.equal(boundsLib.sliderStep(null), 1)
})

test('bounds: min above max is the only pair error; equal values and one missing bound are fine', () => {
    assert.equal(boundsLib.boundsError(3, 2), 'maxBelowMin')
    assert.equal(boundsLib.boundsError(2, 2), undefined)
    assert.equal(boundsLib.boundsError(null, 2), undefined)
    assert.equal(boundsLib.boundsError(3, null), undefined)
    assert.equal(boundsLib.boundsError(-5, -6), 'maxBelowMin', 'negative values compare like any other')
})

// ---------------------------------------------------------------------------------------------------------------
// 3. Form mapping and validation (pure)

test('payload: inactive bounds are null (never 0), no version number, settings as stored/typed, options in order without ids', () => {
    const base = form.emptyCriterionForm()
    base.name = {en: 'Clarity', de: 'Klarheit', fr: ''}
    const payload = form.toCriterionPayload(base, [{uid: 1, points: -1.5, description: {en: 'deduct', de: '', fr: 'retirer'}}, {uid: 2, points: '3', description: undefined}])
    assert.deepEqual(payload, {
        name: {en: 'Clarity', de: 'Klarheit'}, description: {}, minPoints: null, maxPoints: null, settings: {},
        scoringOptions: [{points: -1.5, description: {en: 'deduct', fr: 'retirer'}}, {points: 3, description: {}}],
    }, 'only the languages with text are sent')
    for (const gone of ['versionNumber', 'function', 'expertLevel', 'subjective']) assert.equal(gone in payload, false)

    const bounded = {...base, minActive: true, minPoints: -2.5, maxActive: true, maxPoints: 0}
    assert.equal(form.toCriterionPayload(bounded, []).minPoints, -2.5)
    assert.equal(form.toCriterionPayload(bounded, []).maxPoints, 0, 'zero is a real value, not "off"')
    const off = {...bounded, minActive: false, maxActive: false}
    assert.deepEqual([form.toCriterionPayload(off, []).minPoints, form.toCriterionPayload(off, []).maxPoints], [null, null], 'the remembered numbers are ignored while off')
})

test('form from a stored version: null bounds are switched off, settings keep their types, options come in stored order without ids', () => {
    const stored = criterion(7, 3, '4', {minPoints: null, maxPoints: -1})
    const f = form.formFromCriterion(stored)
    assert.deepEqual([f.minActive, f.maxActive, f.maxPoints], [false, true, -1])
    assert.deepEqual(settingsLib.settingsFromRows(f.settingsRows), {tag: 'x', weight: 5, strict: true})
    assert.deepEqual(f.name, {en: 'Criterion 3', de: '', fr: ''}, 'one text per language in the form')
    assert.deepEqual(form.optionsFromCriterion(stored), [{points: -2, description: {en: 'worst', de: '', fr: ''}}, {points: 3.5, description: {en: 'best', de: '', fr: ''}}])
    assert.deepEqual(form.versionSource(stored), {id: 7, criterionGroupId: 3, versionNumber: '4', name: 'Criterion 3'})
    assert.equal(form.versionSource(null), null)
})

test('version request: group, source and the full edited content, no version number', () => {
    const source = form.versionSource(criterion(7, 3, '4'))
    const f = form.formFromCriterion(criterion(7, 3, '4'))
    const request = form.versionRequest(source, f, form.optionsFromCriterion(criterion(7, 3, '4')).map((o, uid) => ({uid, ...o})))
    assert.equal(request.criterionGroupId, 3)
    assert.equal(request.copyFromId, 7)
    assert.deepEqual(request.settings, {tag: 'x', weight: 5, strict: true})
    assert.equal('versionNumber' in request, false)
    assert.deepEqual(request.scoringOptions.map(o => o.points), [-2, 3.5])
})

test('validation: an English name is required, names need not be unique, an active bound needs a number, min must not exceed max', () => {
    const base = {...form.emptyCriterionForm()}
    const named = text => ({en: text, de: '', fr: ''})
    assert.deepEqual(form.validateCriterionForm({...base, name: named('A')}), {})
    assert.equal(form.validateCriterionForm(base).name, 'requiredName')
    assert.equal(form.validateCriterionForm({...base, name: {en: '', de: 'nur deutsch', fr: ''}}).name, undefined, 'a name in one language is enough')
    assert.equal(form.validateCriterionForm({...base, name: {en: ' ', de: '', fr: ''}}).name, 'requiredName')
    assert.equal(form.validateCriterionForm({...base, name: named('x'.repeat(256))}).name, 'tooLong')
    assert.equal(form.validateCriterionForm({...base, name: {en: 'A', de: 'x'.repeat(256), fr: ''}}).name, 'tooLong', 'every translation fits the column')
    base.name = named('A')
    assert.equal(form.validateCriterionForm({...base, minActive: true, minPoints: ''}).minPoints, 'number')
    assert.equal(form.validateCriterionForm({...base, maxActive: true, maxPoints: ''}).maxPoints, 'number')
    assert.deepEqual(form.validateCriterionForm({...base, minActive: false, minPoints: ''}), {}, 'an inactive bound is never checked')
    assert.equal(form.validateCriterionForm({...base, minActive: true, minPoints: 3, maxActive: true, maxPoints: 2}).maxPoints, 'maxBelowMin')
    assert.deepEqual(form.validateCriterionForm({...base, minActive: true, minPoints: -4, maxActive: true, maxPoints: -4}), {})
    assert.deepEqual(form.validateCriterionForm({...base, minActive: true, minPoints: 3, maxActive: false, maxPoints: 2}), {}, 'only active bounds are compared')
    const duplicate = [{...settingsLib.emptySettingsRow(), key: 'a'}, {...settingsLib.emptySettingsRow(), key: 'a'}]
    assert.ok(form.validateCriterionForm({...base, settingsRows: duplicate}).settings, 'settings problems block the step')
})

test('validation of options: any number without bounds, negative and decimal values, active bounds only', () => {
    const options = [{uid: 1, points: -1.5}, {uid: 2, points: 0.25}, {uid: 3, points: ''}, {uid: 4, points: 'x'}]
    assert.deepEqual(form.validateOptionList(options), {3: {points: 'required'}, 4: {points: 'number'}})
    const bounded = [{uid: 1, points: -2}, {uid: 2, points: 3.5}, {uid: 3, points: 3.6}, {uid: 4, points: -2.1}]
    assert.deepEqual(form.validateOptionList(bounded, -2, 3.5), {3: {points: 'pointsBetween'}, 4: {points: 'pointsBetween'}}, 'the bounds themselves are valid')
    assert.deepEqual(form.validateOptionList([{uid: 1, points: 9}], null, 3), {1: {points: 'pointsAtMost'}})
    assert.deepEqual(form.validateOptionList([{uid: 1, points: -9}], -3, null), {1: {points: 'pointsAtLeast'}})
    assert.deepEqual(form.validateOptionList([{uid: 1, points: -9}], null, null), {})
    assert.deepEqual(form.activeBounds({minActive: true, minPoints: -1, maxActive: false, maxPoints: 4}), {min: -1, max: null})
})

test('backend errors are assigned to the field and step that shows them', () => {
    assert.deepEqual(form.errorTarget({key: 'errors.assessment.pointsRange'}), {field: 'maxPoints', step: 0})
    assert.deepEqual(form.errorTarget({key: 'errors.assessment.settingsKeyDuplicate'}), {field: 'settings', step: 0})
    assert.deepEqual(form.errorTarget({key: 'errors.assessment.settingsInvalid'}), {field: 'settings', step: 0})
    assert.deepEqual(form.errorTarget({key: 'errors.assessment.optionBelowMin'}), {field: null, step: 1})
    assert.deepEqual(form.errorTarget({key: 'errors.assessment.fieldRequired', params: {field: 'name'}}), {field: 'name', step: 0})
    assert.deepEqual(form.errorTarget({key: 'errors.assessment.fieldInvalid', params: {field: 'scoringOptions'}}), {field: null, step: 1})
    assert.deepEqual(form.errorTarget({key: 'errors.assessment.accessDenied'}), {field: null, step: null})
})

test('escapeHtml neutralises markup in names shown in the confirm dialog', () => {
    assert.equal(form.escapeHtml('<b>"x"</b> & \'y\''), '&lt;b&gt;&quot;x&quot;&lt;/b&gt; &amp; &#39;y&#39;')
    assert.equal(form.escapeHtml(null), '')
})

test('requestAssessment resolves with the data of a successful answer and rejects with the backend answer, a missing connection and a missing answer', async () => {
    const socket = fakeSocket({criterionGetLatest: () => ok([1, 2])})
    assert.deepEqual(await socketLib.requestAssessment(socket, 'criterionGetLatest', {}), [1, 2])
    assert.deepEqual(socket.calls, [{event: 'criterionGetLatest', payload: {}}])

    const denied = fakeSocket({x: () => fail('errors.assessment.accessDenied')})
    await assert.rejects(socketLib.requestAssessment(denied, 'x'), error => error.key === 'errors.assessment.accessDenied' && error.response.success === false)
    const offline = {connected: false, emit: () => assert.fail('must not emit')}
    await assert.rejects(socketLib.requestAssessment(offline, 'x'), error => error.key === socketLib.CLIENT_ERROR_KEYS.notConnected)
    const silent = fakeSocket({})
    await assert.rejects(socketLib.requestAssessment(silent, 'x', {}, {timeoutMs: 20}), error => error.key === socketLib.CLIENT_ERROR_KEYS.timeout)
    silent.pending[0].ack(ok(1))
})

// ---------------------------------------------------------------------------------------------------------------
// 4. PointBoundField

/** Holds the state of both bounds like the details step does. */
const BoundHost = {
    props: ['start', 'readonly', 'minError', 'maxError'],
    data() {
        return {minActive: false, minPoints: 0, maxActive: false, maxPoints: 0, ...(this.start ?? {}), touched: []}
    },
    render() {
        return h(PointBoundField, {
            fieldId: 'bound', minActive: this.minActive, minPoints: this.minPoints, maxActive: this.maxActive, maxPoints: this.maxPoints,
            readonly: this.readonly, minError: this.minError ?? '', maxError: this.maxError ?? '',
            onUpdate: changes => Object.assign(this, changes), onTouch: field => { this.touched.push(field) },
        })
    },
}
const mountBound = props => mount(BoundHost, props, {})
const thumbs = () => $$('.care-range-slider__input')
const slider = () => $('.care-range-slider')
/** Value of each thumb (in DOM order) */
const thumbValues = () => thumbs().map(t => Number(t.value))
const trackShown = () => Boolean(slider()?.querySelector('.care-range-slider__track'))
const fillShown = () => Boolean(slider()?.querySelector('.care-range-slider__fill'))

test('bound field: both bounds off by default: inputs disabled, the track is shown without thumbs and says no limit applies', async () => {
    const host = mountBound({})
    await flush()
    assert.deepEqual([$('#bound-min-active').checked, $('#bound-max-active').checked], [false, false])
    assert.deepEqual([$('#bound-min').disabled, $('#bound-max').disabled], [true, true])
    assert.equal(trackShown(), true, 'the track stays visible')
    assert.equal(thumbs().length, 0, 'no thumb without an active bound')
    assert.equal(fillShown(), false, 'nothing selected')
    assert.equal(slider().dataset.ends, 'none')
    assert.match(text($('.point-bound')), /Not set: no limit applies/)
    assert.deepEqual([host.minActive, host.maxActive], [false, false])
})

test('bound field: checkboxes side by side with their inputs below; one slider shows one or two thumbs; the track never disappears', async () => {
    const host = mountBound({})
    await flush()
    const columns = $$('.point-bound .col-6')
    assert.equal(columns.length, 2)
    assert.ok(columns[0].querySelector('#bound-min-active') && columns[0].querySelector('#bound-min'), 'minimum on the left')
    assert.ok(columns[1].querySelector('#bound-max-active') && columns[1].querySelector('#bound-max'), 'maximum on the right')
    assert.equal($('label[for="bound-min-active"]').textContent.trim(), 'Minimum points')
    const parts = [...$('.point-bound').children]
    assert.ok(parts.indexOf($('.point-bound .row')) < parts.indexOf($('.point-bound-slider')), 'the slider is below the inputs')
    assert.ok(parts.indexOf($('.point-bound-slider')) < parts.indexOf($('.point-bound-range')), 'the scale ends are below the slider')
    assert.match(text($('.point-bound-range')), /^-10.*10$/, 'the scale ends -10 and 10')

    await setChecked('#bound-min-active', true)
    await flush()
    assert.equal(host.minActive, true)
    assert.equal($('#bound-min').disabled, false)
    assert.deepEqual([thumbs().length, slider().dataset.ends, trackShown(), fillShown()], [1, 'low', true, true], 'minimum only: one thumb, coloured to the right end')
    assert.equal(slider().classList.contains('is-open-end'), true)
    assert.equal(thumbs()[0].getAttribute('aria-label'), 'Minimum points')

    await setChecked('#bound-max-active', true)
    await flush()
    assert.deepEqual([thumbs().length, slider().dataset.ends, trackShown()], [2, 'lowhigh', true], 'two thumbs for a range')
    assert.deepEqual(thumbs().map(t => t.getAttribute('aria-label')), ['Minimum points', 'Maximum points'])

    await setChecked('#bound-min-active', false)
    await flush()
    assert.deepEqual([thumbs().length, slider().dataset.ends, trackShown(), fillShown()], [1, 'high', true, true], 'maximum only: one thumb, the track is still there')
    assert.equal(thumbs()[0].getAttribute('aria-label'), 'Maximum points')
    assert.equal(slider().classList.contains('is-open-start'), true, 'coloured from the left end to the thumb')

    await setChecked('#bound-max-active', false)
    await flush()
    assert.deepEqual([thumbs().length, trackShown(), fillShown()], [0, true, false], 'neither: the track only')
})

test('bound field: a maximum of 50 typed with only the maximum active keeps the track and its thumb (expanded range)', async () => {
    const host = mountBound({start: {maxActive: true, maxPoints: 4}})
    await flush()
    await setValue('#bound-max', '50')
    await flush()
    assert.equal(host.maxPoints, 50)
    assert.deepEqual([trackShown(), fillShown(), thumbs().length], [true, true, 1])
    assert.equal(thumbs()[0].max, '50', 'the range grew to hold the value')
    assert.equal(thumbValues()[0], 50, 'the thumb is at the typed value')
    assert.equal(slider().style.getPropertyValue('--range-to'), '1', 'coloured up to the thumb at the right end')
})

test('bound field: thumbs and inputs follow each other, negative and decimal values are kept, nothing is clamped', async () => {
    const host = mountBound({start: {minActive: true, minPoints: -2, maxActive: true, maxPoints: 4}})
    await flush()
    assert.deepEqual(thumbs().map(t => t.value), ['-2', '4'])

    await setValue('#bound-slider-a', '-7')
    await flush()
    assert.equal(host.minPoints, -7)
    assert.equal($('#bound-min').value, '-7')

    await setValue('#bound-max', '2.75')
    await flush()
    assert.equal(host.maxPoints, 2.75, 'decimals are kept exactly')
    assert.equal(Number($('#bound-slider-b').value), 2.75, 'the thumb follows the number input')

    await setValue('#bound-max', '12345.5')
    await flush()
    assert.equal(host.maxPoints, 12345.5, 'no clamping to the slider range')
    assert.equal($('#bound-slider-b').max, '12350', 'the range grew to hold the value')

    await setValue('#bound-max', '4')
    await flush()
    assert.equal($('#bound-slider-b').max, '10', 'and shrank back')
})

test('bound field: a thumb dragged past the other one makes the interval [other, dragged]; both inputs follow and the drag goes on', async () => {
    const host = mountBound({start: {minActive: true, minPoints: -3, maxActive: true, maxPoints: 5}})
    await flush()
    // the left thumb is dragged to 7: the interval becomes [5, 7]
    await setValue('#bound-slider-a', '7')
    await flush()
    assert.deepEqual([host.minPoints, host.maxPoints], [5, 7])
    assert.deepEqual([$('#bound-min').value, $('#bound-max').value], ['5', '7'])
    assert.deepEqual([Number($('#bound-slider-a').value), Number($('#bound-slider-b').value)], [7, 5], 'the dragged thumb stays under the pointer')
    assert.deepEqual(thumbs().map(t => t.getAttribute('aria-label')), ['Maximum points', 'Minimum points'], 'the dragged thumb is now the maximum')
    assert.deepEqual([Number(slider().style.getPropertyValue('--range-from')), Number(slider().style.getPropertyValue('--range-to'))], [0.75, 0.85])

    // still the same drag: back to 2, across the other thumb again
    await setValue('#bound-slider-a', '2')
    await flush()
    assert.deepEqual([host.minPoints, host.maxPoints], [2, 5])
    assert.deepEqual([Number($('#bound-slider-a').value), Number($('#bound-slider-b').value)], [2, 5])

    // the right thumb dragged below the left one
    await setValue('#bound-slider-b', '-4')
    await flush()
    assert.deepEqual([host.minPoints, host.maxPoints], [-4, 2])
    assert.deepEqual(thumbValues().sort((a, b) => a - b), [host.minPoints, host.maxPoints], 'the thumbs show exactly the numbers in the inputs')
})

test('bound field: the thumbs always show the model; a refused move snaps back', async () => {
    // a parent that ignores slider changes: the thumb must not stay where it was dragged
    const Refusing = {
        render() {
            return h(PointBoundField, {fieldId: 'bound', minActive: true, minPoints: 1, maxActive: true, maxPoints: 3, onUpdate: () => {}})
        },
    }
    mount(Refusing, {}, {})
    await flush()
    await setValue('#bound-slider-a', '6')
    await flush()
    await flush()
    assert.deepEqual(thumbValues(), [1, 3], 'back on the values of the model')
})

test('bound field: equal bounds are fine; an empty input is ""; a typed minimum above the maximum is kept and reported in one wide area', async () => {
    const host = mountBound({start: {minActive: true, minPoints: 3, maxActive: true, maxPoints: 3}, maxError: 'Maximum points must be greater than or equal to minimum points.'})
    await flush()
    assert.deepEqual(thumbs().map(t => t.value), ['3', '3'])
    await setValue('#bound-min', '')
    assert.equal(host.minPoints, '', 'an empty input is reported as empty so the form can say a number is needed')
    fire($('#bound-max'), 'blur')
    assert.deepEqual(host.touched, ['maxPoints'])
    const errorArea = $('.point-bound-errors')
    assert.ok(errorArea, 'one message area for both bounds')
    assert.equal(errorArea.closest('.col-6'), null, 'not squeezed under a narrow number input')
    assert.match(text(errorArea), /greater than or equal/)
    assert.equal($('#bound-max').classList.contains('is-invalid'), true)
    assert.equal($('#bound-max').getAttribute('aria-describedby'), 'bound-bounds-error')

    await setValue('#bound-min', '7')
    await flush()
    assert.deepEqual([host.minPoints, host.maxPoints], [7, 3], 'the typed interval is kept, not discarded or swapped')
    assert.deepEqual(thumbValues(), [7, 3], 'the thumbs show the typed values')
})

test('bound field: no selected-range text above the slider', async () => {
    mountBound({start: {minActive: true, minPoints: -2, maxActive: true, maxPoints: -4}})
    await flush()
    assert.doesNotMatch(text($('.point-bound-slider')), /–|≤|≥/)
})

test('bound field: read-only disables checkboxes, inputs and thumbs', async () => {
    mountBound({start: {minActive: true, minPoints: 1, maxActive: true, maxPoints: 2}, readonly: true})
    await flush()
    for (const element of [$('#bound-min-active'), $('#bound-max-active'), $('#bound-min'), $('#bound-max'), ...thumbs()]) {
        assert.equal(element.disabled, true, element.id)
    }
})

test('shared slider: single mode is unchanged for the other CARE forms', async () => {
    const SliderHost = {
        data: () => ({value: 4}),
        render() { return h(FormSlider, {options: {key: 'single', min: 0, max: 10, step: 1}, modelValue: this.value, 'onUpdate:modelValue': v => { this.value = v }}) },
    }
    const host = mount(SliderHost, {}, {})
    await flush()
    assert.equal($('#single').value, '4')
    assert.equal($('.care-range-slider'), null, 'no range parts in single mode')
    await setValue('#single', '7')
    await flush()
    assert.equal(host.value, 7)
})

// ---------------------------------------------------------------------------------------------------------------
// 5. SettingsEditor

const SettingsHost = {
    props: ['start', 'readonly', 'showAll'],
    data() {
        return {rows: settingsLib.rowsFromSettings(this.start ?? {})}
    },
    render() {
        return h(SettingsEditor, {modelValue: this.rows, readonly: this.readonly, showAll: this.showAll, 'onUpdate:modelValue': v => { this.rows = v }})
    },
}

test('settings editor: collapsed without rows, opens on click; rows can be added, edited and removed', async () => {
    const host = mount(SettingsHost, {}, {})
    await flush()
    assert.equal($('[id^="settings-key-"]'), null, 'collapsed')
    assert.match(text($('.collapsible-header')), /Advanced Settings/)
    await openSettings()
    assert.match(text($('.card-body')), /No settings\./)
    await click('Add setting')
    await click('Add setting')
    assert.equal(settingRows().length, 2)
    const keys = $$('[id^="settings-key-"]')
    await setValue(`#${keys[0].id}`, 'language')
    await setValue(`#${keys[0].id.replace('key', 'value')}`, 'en')
    await setValue(`#${keys[1].id}`, 'level')
    await setValue(`#${keys[1].id.replace('key', 'value')}`, '3')
    assert.deepEqual(settingsLib.settingsFromRows(host.rows), {language: 'en', level: '3'})

    fire($$('button[title="Remove setting"]')[0], 'click')
    await flush()
    assert.deepEqual(settingRows(), [['level', '3']])
    assert.deepEqual(settingsLib.settingsFromRows(host.rows), {level: '3'})
})

test('settings editor: with stored rows it starts open; untouched typed values keep their type, an edited one becomes a string', async () => {
    const host = mount(SettingsHost, {start: {weight: 5, strict: true, tag: 'x'}}, {})
    await flush()
    assert.deepEqual(settingRows(), [['weight', '5'], ['strict', 'true'], ['tag', 'x']])
    assert.deepEqual(settingsLib.settingsFromRows(host.rows), {weight: 5, strict: true, tag: 'x'})
    const weight = $$('[id^="settings-value-"]')[0]
    await setValue(`#${weight.id}`, '6')
    assert.deepEqual(settingsLib.settingsFromRows(host.rows), {weight: '6', strict: true, tag: 'x'})
})

test('settings editor: inline errors for an empty key (after leaving the row), duplicates, unsafe and long keys', async () => {
    mount(SettingsHost, {start: {a: '1', b: '2'}}, {})
    await flush()
    const [firstKey, secondKey] = $$('[id^="settings-key-"]')
    await setValue(`#${secondKey.id}`, 'a')
    assert.match(text(document.body), /This key is used more than once\./)
    assert.equal(firstKey.classList.contains('is-invalid'), true, 'a duplicate is shown at once, on both rows')
    assert.equal(secondKey.classList.contains('is-invalid'), true)
    assert.equal($$('.invalid-feedback').length, 2)

    await setValue(`#${secondKey.id}`, '__proto__')
    assert.match(text(document.body), /This key name is not allowed\./)
    await setValue(`#${secondKey.id}`, 'k'.repeat(256))
    assert.match(text(document.body), /at most 255 characters/)
    await setValue(`#${secondKey.id}`, '')
    assert.equal(text(document.body).includes('Enter a key.'), false, 'an empty key waits for the first blur')
    fire(secondKey, 'blur')
    await flush()
    assert.match(text(document.body), /Enter a key\./)
})

test('settings editor: read-only shows the rows, no add or remove, no errors', async () => {
    mount(SettingsHost, {start: {a: '1'}, readonly: true}, {})
    await flush()
    assert.deepEqual(settingRows(), [['a', '1']])
    assert.equal($$('[id^="settings-key-"], [id^="settings-value-"]').every(input => input.disabled), true)
    assert.equal(buttonByText('Add setting'), undefined)
    assert.equal($('button[title="Remove setting"]'), null)
})

// ---------------------------------------------------------------------------------------------------------------
// 6. CriterionModal: create

test('create: no version, grading function, expert level or subjective field; two steps; Next waits for the name', async () => {
    const {modal} = mountModal()
    modal.openCreate()
    await flush()
    assert.match(text($('.modal-title')), /Add Criterion/)
    assert.equal($('#criterion-name') !== null, true)
    for (const gone of ['#criterion-version', '#criterion-function', '#criterion-expert', '#criterion-subjective', '#criterion-code']) {
        assert.equal($(gone), null, gone)
    }
    assert.equal($('#criterion-min-active').checked, false)
    assert.equal($('#criterion-max-active').checked, false)
    assert.equal(buttonByText('Next').disabled, true, 'the name is required')
    await setValue('#criterion-name', 'Clarity')
    assert.equal(buttonByText('Next').disabled, false)
})

test('create: bounds, settings and options with negative and decimal points are sent to criterionCreate; the boxes sort the options by points', async () => {
    const {modal, socket, toasts, saved} = mountModal()
    modal.openCreate()
    await flush()
    await fillDetails({'#criterion-name': 'Clarity', '#criterion-description': 'How clear'})
    await setChecked('#criterion-min-active', true)
    await setValue('#criterion-min', '-2.5')
    await setChecked('#criterion-max-active', true)
    await setValue('#criterion-max', '4')
    await openSettings()
    await click('Add setting')
    await setValue('#' + $$('[id^="settings-key-"]')[0].id, 'level')
    await setValue('#' + $$('[id^="settings-value-"]')[0].id, '3')
    await click('Next')

    assert.equal($$('h6').filter(h => text(h) === 'Scoring Options').length, 1, 'the heading is shown once')
    assert.match(text($('.scoring-bounds')), /Minimum points: -2\.5/)
    assert.match(text($('.scoring-bounds')), /Maximum points: 4/)
    await addOption('3', 'three')
    assert.deepEqual(optionPoints(), ['3'])
    await addOption('-1.5', 'deduct')
    await addOption('0.25', 'partial')
    assert.deepEqual(optionPoints(), ['-1.5', '0.25', '3'], 'sorted by points, not by creation')
    assert.equal(selectedBox(), '0.25', 'the new option is selected')
    assert.equal($$('[id^="option-points-"]').length, 1, 'one editor at a time')
    assert.equal($('button[title="Move down"]'), null, 'no manual ordering')

    await click('Create Criterion')
    await waitFor(() => saved.length === 1, 'saved event')
    assert.deepEqual(socket.calls.map(c => c.event), ['criterionCreate'])
    const payload = socket.calls[0].payload
    assert.deepEqual({...payload, scoringOptions: undefined}, {
        name: {en: 'Clarity'}, description: {en: 'How clear'}, minPoints: -2.5, maxPoints: 4, settings: {level: '3'}, scoringOptions: undefined,
    })
    assert.deepEqual([...payload.scoringOptions].sort((a, b) => a.points - b.points),
        [{points: -1.5, description: {en: 'deduct'}}, {points: 0.25, description: {en: 'partial'}}, {points: 3, description: {en: 'three'}}])
    assert.equal(payload.scoringOptions.some(o => 'position' in o), false, 'no order is sent')
    assert.equal(saved[0].versionNumber, '1', 'the backend assigned the number')
    assert.equal(toasts.at(-1).variant, 'success')
    assert.match(toasts.at(-1).message, /version 1/)
    await waitFor(() => !isOpen(modal), 'modal to close')
})

test('scoring options: the box of the edited option moves to its new place and stays selected; an option without points is last; remove selects another', async () => {
    const {modal} = mountModal()
    modal.openCreate()
    await flush()
    await setValue('#criterion-name', 'A')
    await click('Next')
    await addOption('5')
    await addOption('2')
    await addOption('')
    assert.deepEqual(optionPoints(), ['2', '5', '?'], 'an incomplete option comes last and keeps its box')
    await setValue(`#${editorPoints().id}`, '-3')
    assert.deepEqual(optionPoints(), ['-3', '2', '5'])
    assert.equal(selectedBox(), '-3', 'the moved option stays selected')
    await setValue(`#${editorPoints().id}`, '2')
    assert.deepEqual(optionPoints(), ['2', '2', '5'], 'equal points keep their creation order')
    fire($('[data-option].btn-outline-secondary'), 'click')
    await flush()
    assert.equal(editorPoints().value, '2')
    fire($('button[title="Delete scoring option"]'), 'click')
    await flush()
    assert.deepEqual(optionPoints(), ['2', '5'])
    assert.ok(selectedBox(), 'another option is selected after removing')
})

test('multilingual: the language dropdown starts with English, switching keeps the text, other languages are sent, scoring descriptions too', async () => {
    const {modal, socket, saved} = mountModal()
    modal.openCreate()
    await flush()
    assert.equal($('[data-language].active').dataset.language, 'en')
    await setValue('#criterion-name', 'Language Quality')
    await chooseLanguage('de')
    assert.equal($('#criterion-name').value, '', 'no German name yet')
    assert.equal($('#criterion-name').placeholder, 'Name in German', 'the placeholder says what to enter, never the text of another language')
    await setValue('#criterion-name', 'Sprachqualität')
    await chooseLanguage('fr')
    await setValue('#criterion-name', 'Qualité linguistique')
    await chooseLanguage('en')
    assert.equal($('#criterion-name').value, 'Language Quality', 'switching never loses text')
    await setChecked('#criterion-max-active', true)
    await setValue('#criterion-max', '3')
    await click('Next')
    await addOption('2', 'good')
    await chooseLanguage('de')
    assert.equal(editorPoints().value, '2', 'the points do not depend on the language')
    await setValue(`#${editorDescription().id}`, 'gut')
    await click('Create Criterion')
    await waitFor(() => saved.length === 1, 'saved')
    const payload = socket.calls[0].payload
    assert.deepEqual(payload.name, {en: 'Language Quality', de: 'Sprachqualität', fr: 'Qualité linguistique'})
    assert.deepEqual(payload.scoringOptions, [{points: 2, description: {en: 'good', de: 'gut'}}])
    assert.equal(payload.maxPoints, 3)
})

test('create: nothing but a name is needed; inactive bounds are sent as null and there are no options', async () => {
    const {modal, socket, saved} = mountModal()
    modal.openCreate()
    await flush()
    await setValue('#criterion-name', 'Bare')
    await click('Next')
    assert.match(text(document.body), /No scoring options\./)
    await click('Create Criterion')
    await waitFor(() => saved.length === 1, 'saved event')
    assert.deepEqual(socket.calls[0].payload, {name: {en: 'Bare'}, description: {}, minPoints: null, maxPoints: null, settings: {}, scoringOptions: []})
})

test('create: min above max shows the error and blocks Next; an inactive bound is not compared', async () => {
    const {modal} = mountModal()
    modal.openCreate()
    await flush()
    await setValue('#criterion-name', 'A')
    await setChecked('#criterion-min-active', true)
    await setValue('#criterion-min', '5')
    await setChecked('#criterion-max-active', true)
    await setValue('#criterion-max', '2')
    await flush()
    assert.match(text(document.body), /Maximum points must be greater than or equal to minimum points\./)
    assert.equal(buttonByText('Next').disabled, true)
    await setChecked('#criterion-max-active', false)
    await flush()
    assert.equal(buttonByText('Next').disabled, false, 'switching the maximum off removes the conflict')
    await setChecked('#criterion-max-active', true)
    await setValue('#criterion-max', '5')
    await flush()
    assert.equal(buttonByText('Next').disabled, false, 'equal bounds are allowed')
})

test('create: an active bound with an empty number input shows an error, a number typed later clears it', async () => {
    const {modal} = mountModal()
    modal.openCreate()
    await flush()
    await setValue('#criterion-name', 'A')
    await setChecked('#criterion-min-active', true)
    await setValue('#criterion-min', '')
    await flush()
    assert.match(text(document.body), /Enter a number\./)
    assert.equal(buttonByText('Next').disabled, true)
    await setValue('#criterion-min', '-0.5')
    await flush()
    assert.equal(buttonByText('Next').disabled, false)
})

test('create: the slider moves the bound and the number input shows it', async () => {
    const {modal, socket, saved} = mountModal()
    modal.openCreate()
    await flush()
    await setValue('#criterion-name', 'A')
    await setChecked('#criterion-max-active', true)
    assert.equal($('#criterion-slider-b'), null, 'only the maximum has a thumb')
    await setValue('#criterion-slider-a', '7')
    assert.equal($('#criterion-max').value, '7')
    await click('Next')
    await click('Create Criterion')
    await waitFor(() => saved.length === 1, 'saved')
    assert.equal(socket.calls[0].payload.maxPoints, 7)
    assert.equal(socket.calls[0].payload.minPoints, null)
})

test('create: option points follow the active bounds, a bound switched off in step 1 stops being enforced, nothing is changed', async () => {
    const {modal} = mountModal()
    modal.openCreate()
    await flush()
    await setValue('#criterion-name', 'A')
    await setChecked('#criterion-min-active', true)
    await setValue('#criterion-min', '-2')
    await setChecked('#criterion-max-active', true)
    await setValue('#criterion-max', '3.5')
    await click('Next')
    await addOption('-2')
    await addOption('3.6')
    await flush()
    assert.match(text(document.body), /Points must be between -2 and 3\.5\./)
    assert.equal(buttonByText('Create Criterion').disabled, true)
    assert.equal(editorPoints().value, '3.6', 'the entered value is not adjusted')
    assert.ok($('.scoring-box--invalid'), 'the box of the invalid option is marked')

    await click('Previous')
    await setChecked('#criterion-max-active', false)
    await click('Next')
    assert.equal(text(document.body).includes('Points must be between'), false)
    assert.equal(buttonByText('Create Criterion').disabled, false, 'without a maximum only the minimum is enforced')
    fire($$('[data-option]')[0], 'click')
    await flush()
    await setValue(`#${editorPoints().id}`, '-2.1')
    await flush()
    assert.match(text(document.body), /Points must be at least -2\./)
})

test('create: settings entered in step 1 are still there after going to step 2 and back', async () => {
    const {modal} = mountModal()
    modal.openCreate()
    await flush()
    await setValue('#criterion-name', 'A')
    await openSettings()
    await click('Add setting')
    await setValue('#' + $$('[id^="settings-key-"]')[0].id, 'k')
    await setValue('#' + $$('[id^="settings-value-"]')[0].id, 'v')
    await click('Next')
    await click('Previous')
    assert.deepEqual(settingRows(), [['k', 'v']])
})

test('create: a duplicate or empty settings key blocks Next and shows the message; fixing it unblocks', async () => {
    const {modal} = mountModal()
    modal.openCreate()
    await flush()
    await setValue('#criterion-name', 'A')
    await openSettings()
    await click('Add setting')
    await click('Add setting')
    const keys = $$('[id^="settings-key-"]')
    await setValue(`#${keys[0].id}`, 'same')
    await setValue(`#${keys[1].id}`, 'same')
    assert.equal(buttonByText('Next').disabled, true)
    assert.match(text(document.body), /This key is used more than once\./)
    await setValue(`#${keys[1].id}`, 'other')
    assert.equal(buttonByText('Next').disabled, false)
})

test('create: an option without a number blocks the submit; a second click while the first request is pending sends nothing', async () => {
    const backend = makeBackend()
    let release
    const socket = fakeSocket({...backend.handlers, criterionCreate: payload => { release = () => socket.pending.at(-1).ack(backend.handlers.criterionCreate(payload)); return undefined }})
    const {modal, saved} = mountModal({backend, socket})
    modal.openCreate()
    await flush()
    await setValue('#criterion-name', 'A')
    await click('Next')
    await click('Add Scoring Option')
    assert.equal(buttonByText('Create Criterion').disabled, true, 'points are empty')
    await setValue('#' + $$('[id^="option-points-"]')[0].id, '1')
    await click('Create Criterion')
    fire(buttonByText('Create Criterion') ?? document.body, 'click')
    await flush()
    assert.equal(socket.calls.filter(c => c.event === 'criterionCreate').length, 1)
    release()
    await waitFor(() => saved.length === 1, 'saved')
})

test('create: a backend settings error keeps the modal and every value and shows the message at the settings; the client never sends a version number', async () => {
    const backend = makeBackend()
    const socket = fakeSocket({...backend.handlers, criterionCreate: () => fail('errors.assessment.settingsKeyDuplicate', {key: 'a'}, 'The setting key "a" is used more than once.')})
    const {modal, saved} = mountModal({backend, socket})
    modal.openCreate()
    await flush()
    await setValue('#criterion-name', 'Keep me')
    await click('Next')
    await click('Create Criterion')
    await waitFor(() => $('.invalid-feedback') !== null, 'error')
    assert.match(text(document.body), /The setting key "a" is used more than once\./)
    assert.equal(saved.length, 0)
    assert.equal(isOpen(modal), true)
    assert.equal($('#criterion-name').value, 'Keep me')
    assert.equal('versionNumber' in socket.calls[0].payload, false)
})

test('create: a missing connection is reported in the modal without losing the input', async () => {
    const socket = {connected: false, emit: () => {}, calls: []}
    const {modal} = mountModal({socket})
    modal.openCreate()
    await flush()
    await setValue('#criterion-name', 'Offline')
    await click('Next')
    await click('Create Criterion')
    await flush()
    assert.match(text(document.body), /Not connected to the server/)
    await click('Previous')
    assert.equal($('#criterion-name').value, 'Offline')
})

// ---------------------------------------------------------------------------------------------------------------
// 7. CriterionModal: view and new version

test('view: the stored version is loaded with criterionGet, every input of both steps is disabled and the last button only closes', async () => {
    const stored = criterion(1, 1, '2')
    const {modal, socket} = mountModal({criteria: [stored]})
    await modal.openView(1)
    await flush()
    assert.deepEqual(socket.calls, [{event: 'criterionGet', payload: {criterionId: 1}}])
    assert.match(text($('.modal-title')), /View Criterion — v2/)
    assert.equal(text(document.body).includes('Criterion group'), false, 'no group note')
    assert.equal(text(document.body).includes('shown read-only'), false)
    assert.equal($('.alert-info'), null)
    assert.equal($('#criterion-name').value, 'Criterion 1')
    assert.equal($('[data-language].active').dataset.language, 'en', 'View starts with English too')
    assert.equal($('#criterion-min').value, '-2')
    assert.equal($('#criterion-max').value, '3.5')
    assert.deepEqual(settingRows(), [['tag', 'x'], ['weight', '5'], ['strict', 'true']])
    const inputs = $$('input, textarea, select')
    assert.equal(inputs.length > 0 && inputs.every(input => input.disabled), true, 'all inputs disabled')
    assert.equal(buttonByText('Add setting'), undefined)
    assert.equal($('button[title="Remove setting"]'), null)
    assert.equal(buttonByText('Next').disabled, false)
    await click('Next')
    assert.deepEqual(optionPoints(), ['-2', '3.5'])
    assert.equal(editorDescription().value, 'worst', 'the first option is shown')
    fire($$('[data-option]')[1], 'click')
    await flush()
    assert.equal(editorDescription().value, 'best', 'View can move between options')
    assert.equal($$('input, textarea').every(input => input.disabled), true)
    assert.equal(buttonByText('Add Scoring Option'), undefined)
    assert.equal($('button[title="Delete scoring option"]'), null)
    await click('Close')
    await waitFor(() => !isOpen(modal), 'modal to close')
    assert.equal(socket.calls.length, 1, 'viewing sends nothing else')
})

test('view: a version with a missing bound shows it switched off; a version that cannot be loaded shows the error and does not open', async () => {
    const {modal, toasts} = mountModal({criteria: [criterion(1, 1, '1', {minPoints: null})]})
    await modal.openView(1)
    await flush()
    assert.equal($('#criterion-min-active').checked, false)
    assert.equal($('#criterion-max-active').checked, true)

    const second = mountModal({criteria: []})
    assert.equal(await second.modal.openView(99), false)
    assert.equal(second.toasts.at(-1).variant, 'danger')
    assert.equal(toasts.length, 0)
})

test('new version: starts from the stored version without a version field, says the number is automatic, sends group, source, full content and types', async () => {
    const {modal, socket, saved, toasts} = mountModal({criteria: [criterion(1, 1, '1'), criterion(2, 1, '2')]})
    await modal.openNewVersion(2)
    await flush()
    assert.match(text($('.modal-title')), /Create New Criterion Version/)
    assert.equal($('#criterion-version'), null)
    assert.equal($('.alert-info'), null, 'no blue versioning banner')
    assert.equal(text(document.body).includes('assigned automatically'), false)
    assert.equal($('#criterion-name').value, 'Criterion 1')
    assert.equal(buttonByText('Next').disabled, false, 'valid as it is: nothing has to be entered')

    await setValue('#criterion-name', 'Renamed')
    const weight = $$('[id^="settings-value-"]')[1]
    await setValue(`#${weight.id}`, '9')   // typed: becomes a string; the untouched others keep their type
    await click('Next')
    await click('Create New Version')
    await waitFor(() => saved.length === 1, 'saved')
    assert.deepEqual(socket.calls.map(c => c.event), ['criterionGet', 'criterionCreateVersion'])
    const payload = socket.calls[1].payload
    assert.equal(payload.criterionGroupId, 1)
    assert.equal(payload.copyFromId, 2)
    assert.deepEqual(payload.name, {en: 'Renamed'})
    assert.deepEqual(payload.settings, {tag: 'x', weight: '9', strict: true})
    assert.deepEqual([payload.minPoints, payload.maxPoints], [-2, 3.5])
    assert.deepEqual(payload.scoringOptions.map(o => o.points), [-2, 3.5], 'options in stored order, no ids')
    assert.equal('versionNumber' in payload, false)
    assert.equal(saved[0].versionNumber, '3', 'one above the highest existing number')
    assert.equal(toasts.at(-1).message, 'Criterion "Renamed" (version 3) was created.', 'the same format as a first version')
})

test('new version: a switched-off bound is sent as null, a removed setting stays removed, removed options are not sent', async () => {
    const {modal, socket, saved} = mountModal({criteria: [criterion(1, 1, '1')]})
    await modal.openNewVersion(1)
    await flush()
    await setChecked('#criterion-min-active', false)
    fire($$('button[title="Remove setting"]')[0], 'click')
    await flush()
    await click('Next')
    fire($$('button[title="Delete scoring option"]')[0], 'click')
    await flush()
    await click('Create New Version')
    await waitFor(() => saved.length === 1, 'saved')
    const payload = socket.calls.at(-1).payload
    assert.equal(payload.minPoints, null)
    assert.deepEqual(payload.settings, {weight: 5, strict: true})
    assert.equal(payload.scoringOptions.length, 1)
})

test('new version: a copied version whose options lie outside its bounds shows the errors until they are fixed; viewing it shows none', async () => {
    const odd = criterion(1, 1, '1', {minPoints: 0, maxPoints: 1})
    const {modal} = mountModal({criteria: [odd]})
    await modal.openNewVersion(1)
    await flush()
    await click('Next')
    assert.match(text(document.body), /Points must be between 0 and 1\./)
    assert.equal(buttonByText('Create New Version').disabled, true)
    document.body.innerHTML = ''   // only the view modal below is on the page now
    const view = mountModal({criteria: [odd]})
    await view.modal.openView(1)
    await flush()
    await click('Next')
    assert.equal(text(document.body).includes('Points must be between'), false)
})

// ---------------------------------------------------------------------------------------------------------------
// 8. Table stand-ins, VersionsModal and the dashboard page

const tableCalls = []
const BasicTable = {
    props: ['columns', 'data', 'options', 'buttons', 'maxTableHeight'],
    emits: ['action'],
    setup(props, {emit}) {
        tableCalls.push(props)
        return () => h('table', {'data-test': 'table'}, props.data.map(row => h('tr', {'data-row': row.id}, [
            h('td', String(row.id)), h('td', row.name), h('td', String(row.versionNumber)), h('td', String(row.versionCount ?? '')),
            ...props.buttons.map(button => h('button', {
                'data-action': button.action, title: button.title, class: button.options?.specifiers?.disabled ? 'disabled' : '',
                onClick: () => emit('action', {action: button.action, params: row}),
            }, button.title)),
        ])))
    },
}
const BasicLoading = {props: ['text'], render() { return h('div', {'data-test': 'loading'}, this.text) }}
const confirmCalls = []
const ConfirmModal = {
    methods: {open(title, message, warning, cb) { confirmCalls.push({title, message, warning, cb}) }},
    render: () => null,
}
const rowAction = (kind, o) => ({kind, ...o})
const VersionsModal = loadComponent('components/dashboard/assessments/VersionsModal.vue', {
    BasicButton, BasicLoading, BasicModal, BasicTable, ConfirmModal, dashboardRowAction: rowAction, dashboardRowButton: (icon, o) => ({icon, ...o}),
    withSearch: (await import('../src/basic/dashboard/constants.js')).withSearch,
    failureText: failureLib.failureText, requestAssessment: socketLib.requestAssessment, escapeHtml: form.escapeHtml,
    localized: multilingualLib.localized, usageStatusColumn: (await import(`${DIR}assessmentConstants.js`)).usageStatusColumn,
})

function mountVersions({criteria = [], backend = makeBackend(criteria), socket = fakeSocket(backend.handlers), props = {}} = {}) {
    tableCalls.length = 0
    confirmCalls.length = 0
    const toasts = []
    const viewed = []
    const changed = []
    const modal = mount(VersionsModal, {
        kind: 'criterion', kindLabel: 'assessmentManagement.kinds.criterion',
        onView: version => viewed.push(version), onChanged: data => changed.push(data), ...props,
    }, {$socket: socket, eventBus: {emit: (event, data) => toasts.push({event, ...data})}})
    return {modal, socket, backend, toasts, viewed, changed}
}

const GROUP = [criterion(1, 1, '1'), criterion(2, 1, '2'), criterion(3, 1, '3')]
const isVersionsOpen = modal => modal.$refs.modal.isShown

test('versions modal: lists the versions of one group newest first with number, name and creation date; the title names the criterion', async () => {
    const {modal, socket} = mountVersions({criteria: [...GROUP, criterion(9, 2, '1')]})
    modal.open({groupId: 1, name: 'Criterion 1'})
    await waitFor(() => $('[data-test="table"]') !== null, 'table')
    assert.deepEqual(socket.calls, [{event: 'criterionGetVersions', payload: {criterionGroupId: 1}}])
    assert.match(text($('.modal-title')), /Versions of "Criterion 1"/)
    assert.deepEqual($$('[data-row]').map(row => Number(row.dataset.row)), [3, 2, 1], 'newest first; the other group is not shown')
    const props = tableCalls.at(-1)
    assert.deepEqual(props.columns.map(c => [c.name, c.key]), [['Version', 'versionNumber'], ['Name', 'name'], ['Status', 'status'], ['Created at', 'createdAt']])
    assert.equal(props.columns[2].type, 'badge', 'the status is a coloured badge')
    assert.equal(props.columns.find(c => c.key === 'createdAt').type, 'datetime')
    assert.deepEqual(props.buttons.map(b => b.action), ['view', 'delete'])
    assert.equal(props.options.search, true, 'the search box finds a version by name or number')
    assert.equal(props.options.pagination, 10)
    assert.equal(props.options.striped, true)
})

test('versions modal: View hands the version to the page; nothing is requested or changed', async () => {
    const {modal, socket, viewed} = mountVersions({criteria: GROUP})
    modal.open({groupId: 1, name: 'C'})
    await waitFor(() => $('[data-test="table"]') !== null, 'table')
    fire($('[data-row="2"] [data-action="view"]'), 'click')
    await flush()
    assert.equal(viewed.length, 1)
    assert.equal(viewed[0].id, 2)
    assert.equal(socket.calls.length, 1)
})

test('versions modal: Delete asks first and quotes version and name; cancelling sends nothing', async () => {
    const {modal, socket} = mountVersions({criteria: [criterion(1, 1, '1', {name: '<b>Risky</b>'})]})
    modal.open({groupId: 1, name: 'C'})
    await waitFor(() => $('[data-test="table"]') !== null, 'table')
    fire($('[data-row="1"] [data-action="delete"]'), 'click')
    await flush()
    assert.equal(confirmCalls.length, 1)
    assert.match(confirmCalls[0].message, /Delete version "1" of the criterion "&lt;b&gt;Risky&lt;\/b&gt;"\?/)
    confirmCalls[0].cb(false)
    await flush()
    assert.deepEqual(socket.calls.map(c => c.event), ['criterionGetVersions'])
    assert.equal($('[data-row="1"]') !== null, true)
})

test('versions modal: a confirmed delete keeps the row until the backend answers, then reloads the list and tells the page', async () => {
    const backend = makeBackend(GROUP)
    let release
    const socket = fakeSocket({...backend.handlers, criterionDelete: payload => { release = () => socket.pending.at(-1).ack(backend.handlers.criterionDelete(payload)); return undefined }})
    const {modal, toasts, changed} = mountVersions({backend, socket})
    modal.open({groupId: 1, name: 'C'})
    await waitFor(() => $('[data-test="table"]') !== null, 'table')
    fire($('[data-row="2"] [data-action="delete"]'), 'click')
    await flush()
    confirmCalls[0].cb(true)
    await flush()
    assert.equal($('[data-row="2"]') !== null, true, 'still listed while the request runs')
    assert.deepEqual(socket.calls.at(-1), {event: 'criterionDelete', payload: {criterionId: 2}})
    release()
    await waitFor(() => $('[data-row="2"]') === null, 'row to disappear after the reload')
    assert.deepEqual($$('[data-row]').map(row => Number(row.dataset.row)), [3, 1])
    assert.equal(changed.length, 1, 'the page reloads its main table (latest version and count)')
    assert.equal(changed[0].groupId, 1)
    assert.equal(toasts.at(-1).variant, 'success')
    assert.match(toasts.at(-1).message, /Version 2 of the criterion "Criterion 1" was deleted\./)
})

test('versions modal: deleting the last version closes the modal', async () => {
    const {modal, changed} = mountVersions({criteria: [criterion(1, 1, '1')]})
    modal.open({groupId: 1, name: 'C'})
    await waitFor(() => $('[data-test="table"]') !== null, 'table')
    fire($('[data-row="1"] [data-action="delete"]'), 'click')
    await flush()
    confirmCalls[0].cb(true)
    await waitFor(() => changed.length === 1, 'changed')
    await waitFor(() => !isVersionsOpen(modal), 'modal to close')
})

test('versions modal: a version that is still used is refused with the backend message; the list stays and nothing is reloaded', async () => {
    const backend = makeBackend(GROUP)
    backend.referenced.add(2)
    const {modal, socket, toasts, changed} = mountVersions({backend})
    modal.open({groupId: 1, name: 'C'})
    await waitFor(() => $('[data-test="table"]') !== null, 'table')
    fire($('[data-row="2"] [data-action="delete"]'), 'click')
    await flush()
    confirmCalls[0].cb(true)
    await waitFor(() => toasts.length === 1, 'toast')
    assert.equal(toasts[0].variant, 'danger')
    assert.match(toasts[0].message, /used by 1 rubric version/)
    assert.equal($$('[data-row]').length, 3)
    assert.equal(changed.length, 0)
    assert.equal(socket.calls.filter(c => c.event === 'criterionGetVersions').length, 1)
})

test('versions modal: Delete is always offered (no disabled state, no explanation banner)', async () => {
    const {modal} = mountVersions({criteria: GROUP})
    modal.open({groupId: 1, name: 'C'})
    await waitFor(() => $('[data-test="table"]') !== null, 'table')
    assert.equal($('.versions-delete-disabled'), null)
    assert.equal($$('[data-action="delete"]').every(button => !button.classList.contains('disabled')), true)
})

test('advanced settings: the empty state of a read-only view says only "No settings."; the editable one keeps the hint and the add button', async () => {
    const {modal} = mountModal({criteria: [criterion(1, 1, '1', {settings: {}})]})
    await modal.openView(1)
    await flush()
    await openSettings()
    const empty = $$('p.fst-italic').map(text)
    assert.deepEqual(empty, ['No settings.'])
    assert.equal(text(document.body).includes('Add a key and a value'), false)
    assert.equal(buttonByText('Add setting'), undefined, 'a read-only view has no add button')
    await click('Close')
})

test('advanced settings: the editable empty state keeps its hint and the add button', async () => {
    const {modal} = mountModal({criteria: []})
    await modal.openCreate()
    await flush()
    await openSettings()
    assert.deepEqual($$('p.fst-italic').map(text), ['No settings. Add a key and a value if you need one.'])
    assert.notEqual(buttonByText('Add setting'), undefined)
})

test('versions modal: a failed load shows the error with a retry; an unknown group shows the backend message', async () => {
    let failing = true
    const backend = makeBackend(GROUP)
    const socket = fakeSocket({...backend.handlers, criterionGetVersions: payload => (failing ? fail('errors.assessment.accessDenied', {}, 'no access') : backend.handlers.criterionGetVersions(payload))})
    const {modal} = mountVersions({backend, socket})
    modal.open({groupId: 1, name: 'C'})
    await waitFor(() => $('.alert-danger') !== null, 'error')
    assert.match(text($('.alert-danger')), /do not have access to the Assessment Management Dashboard/)
    failing = false
    fire($('.alert-danger button'), 'click')
    await waitFor(() => $('[data-test="table"]') !== null, 'table after retry')
    assert.equal($('.alert-danger'), null)
})

// ---------------------------------------------------------------------------------------------------------------
// Stage 10 regressions (manual browser test): validation timing, language flags, language isolation, icon buttons

test('stage 10 validation: an empty Add Criterion modal shows no error; Next stays disabled; the name error appears after leaving the field', async () => {
    const {modal} = mountModal()
    modal.openCreate()
    await flush()
    assert.equal($('.invalid-feedback'), null, 'no red message on opening')
    assert.equal($('#criterion-name').classList.contains('is-invalid'), false)
    assert.equal(buttonByText('Next').disabled, true, 'still blocked while the name is empty')
    fire($('#criterion-name'), 'blur')
    await flush()
    assert.match(text($('.invalid-feedback')), /at least one language/, 'shown after the field was left')
    await chooseLanguage('de')
    await setValue('#criterion-name', 'Grammatik')
    assert.equal($('.invalid-feedback'), null, 'a name in German only is enough; English is not required')
    assert.equal(buttonByText('Next').disabled, false)
    // a new opening starts without errors again
    modal.openCreate()
    await flush()
    assert.equal($('.invalid-feedback'), null, 'interaction state is reset when the modal is opened again')
    assert.equal($('[data-language].active').dataset.language, 'en', 'and English is selected again')
})

test('stage 10 validation: the empty-field keys wait for interaction, every other problem shows at once', () => {
    const translate = key => `msg:${key}`
    const errors = {name: 'requiredName', defaultPoints: 'required', maxPoints: 'maxBelowMin'}
    assert.deepEqual(validation.shownFieldErrors(errors, {}, translate), {maxPoints: 'msg:maxBelowMin'})
    assert.deepEqual(validation.shownFieldErrors(errors, {name: true}, translate), {name: 'msg:requiredName', maxPoints: 'msg:maxBelowMin'})
    assert.deepEqual([...validation.EMPTY_FIELD_ERRORS], ['required', 'requiredName'])
})

test('stage 10 flags: image flags (not emoji or letters), the closed dropdown shows only the flag, the options flag and name', async () => {
    const {modal} = mountModal()
    modal.openCreate()
    await flush()
    const toggle = $('#criterion-name-language')
    assert.equal(toggle.querySelector('img.language-flag').getAttribute('src'), '/flags/gb.svg', 'British flag on the selected value')
    assert.equal(text(toggle), '', 'closed: no language name, letters or emoji, only the flag')
    const options = $$('#criterion-name-language ~ .dropdown-menu [data-language]')
    assert.deepEqual(options.map(o => [o.dataset.language, o.querySelector('img.language-flag')?.getAttribute('src'), text(o).replace('✓', '').trim()]), [
        ['en', '/flags/gb.svg', 'English'], ['de', '/flags/de.svg', 'Deutsch'], ['fr', '/flags/fr.svg', 'Français'],
    ])
    await chooseLanguage('fr')
    assert.equal($('#criterion-name-language img.language-flag').getAttribute('src'), '/flags/fr.svg')
    for (const svg of ['gb', 'de', 'fr']) {
        assert.match(readFileSync(new URL(`../src/assets/flags/${svg}.svg`, import.meta.url), 'utf8'), /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/)
    }
})

test('stage 10 language isolation: a field shows only its own language, also when viewing or versioning German-only content', async () => {
    const german = criterion(1, 1, '1', {
        name: {de: 'Grammatik'}, description: {de: 'Satzbau'},
        scoringOptions: [{id: 11, criterionId: 1, points: 1, description: {de: 'gut'}}],
    })
    for (const open of ['openView', 'openNewVersion']) {
        document.body.innerHTML = ''
        const {modal} = mountModal({criteria: [german]})
        await modal[open](1)
        await flush()
        assert.equal($('[data-language].active').dataset.language, 'en', `${open}: opens in English`)
        assert.deepEqual([$('#criterion-name').value, $('#criterion-name').placeholder], ['', 'Name in English'], `${open}: no German text in the English field`)
        assert.deepEqual([$('#criterion-description').value, $('#criterion-description').placeholder], ['', 'Description in English'])
        assert.equal($('.dropdown-menu [data-language="de"]').textContent.includes('✓'), true, 'German is marked as translated')
        await chooseLanguage('de')
        assert.equal($('#criterion-name').value, 'Grammatik')
        await chooseLanguage('fr')
        assert.deepEqual([$('#criterion-name').value, $('#criterion-name').placeholder], ['', 'Name in French'], 'French stays empty')
        await click('Next')
        assert.equal(editorDescription().value, '', 'the option description in French is empty too')
        assert.equal(editorDescription().placeholder, 'Description in English', 'its own language, still English')
    }
})

test('stage 10 language isolation: switching languages never copies text into another language', async () => {
    const {modal, socket, saved} = mountModal()
    modal.openCreate()
    await flush()
    await setValue('#criterion-name', 'Grammar')
    await chooseLanguage('de')
    await chooseLanguage('en')
    await chooseLanguage('fr')
    await setValue('#criterion-name', 'Grammaire')
    await click('Next')
    await click('Create Criterion')
    await waitFor(() => saved.length === 1, 'saved')
    assert.deepEqual(socket.calls.at(-1).payload.name, {en: 'Grammar', fr: 'Grammaire'}, 'nothing for German')
})

test('stage 10 scoring options: "Description" label; add and remove are icon-only with tooltips and accessible names', async () => {
    const {modal} = mountModal()
    modal.openCreate()
    await flush()
    await setValue('#criterion-name', 'Grammar')
    await click('Next')
    const add = $('.scoring-add')
    assert.deepEqual([text(add), add.title, add.getAttribute('aria-label'), add.dataset.icon], ['', 'Add Scoring Option', 'Add Scoring Option', 'plus-lg'])
    await addOption('2', 'good')
    const remove = $('.scoring-remove')
    assert.equal(remove.closest('.field-label-actions').previousElementSibling, $(`label[for="${editorPoints().id}"]`), 'in the Points label row, on its right')
    assert.deepEqual([text(remove), remove.dataset.icon], ['', 'trash'])
    assert.ok(remove.title && remove.getAttribute('aria-label'), 'tooltip and accessible name stay')
    assert.equal(text($(`label[for="${editorDescription().id}"]`)), 'Description (English)')
    assert.deepEqual($$('.scoring-box').map(text), ['2'], 'the box shows the points')
    assert.equal(text(buttonByText('Previous')), 'Previous', 'navigation buttons keep their text')
})

// ---------------------------------------------------------------------------------------------------------------
// One content language per multilingual field (supervisor feedback)

const fieldLanguage = id => $(`#${id}-language ~ .dropdown-menu [data-language].active`).dataset.language
const labelOf = id => text($(`label[for="${id}"]`))

test('per-field language: the label row has Translate, the dropdown and the hint; the input below is full width', async () => {
    const {modal} = mountModal()
    modal.openCreate()
    await flush()
    assert.equal($$('.content-language').length, 2, 'one for the name, one for the description')
    assert.equal($('h6 ~ .content-language'), null)
    for (const [id, field] of [['criterion-name', 'Name'], ['criterion-description', 'Description']]) {
        const actions = $(`label[for="${id}"]`).parentElement.querySelector('.field-label-actions')
        assert.deepEqual([...actions.children].map(child => child.classList.contains('content-language') ? 'language' : child.classList.contains('multilingual-help') ? 'hint' : text(child)),
            ['Translate', 'language', 'hint'], 'in the label row, on its right, in this order')
        assert.equal(actions.classList.contains('ms-auto'), true)
        const input = $(`#${id}`)
        assert.equal(input.previousElementSibling.contains(actions), true, 'the input follows the label row and has it to itself')
        assert.equal(input.classList.contains('form-control'), true)
        assert.equal(labelOf(id).replace(' *', ''), `${field} (English)`)
        assert.equal($(`#${id}`).placeholder, `${field} in English`)
        assert.match($(`#${id}-language`).getAttribute('aria-label'), new RegExp(`^${field}: content language: English$`))
    }
    assert.match(labelOf('criterion-name'), /\*$/, 'the name stays marked as required')
})

test('per-field language: the fields switch independently, keep their text and their choice across steps; opening again resets', async () => {
    const {modal, socket, saved} = mountModal()
    modal.openCreate()
    await flush()
    await setValue('#criterion-name', 'Grammar')
    await setValue('#criterion-description', 'Spelling')
    await chooseLanguage('de', 'criterion-description')
    assert.deepEqual([fieldLanguage('criterion-name'), fieldLanguage('criterion-description')], ['en', 'de'])
    assert.deepEqual([$('#criterion-name').value, $('#criterion-description').value], ['Grammar', ''], 'only the description switched')
    assert.equal(labelOf('criterion-description'), 'Description (German)')
    assert.equal($('#criterion-description').placeholder, 'Description in German')
    await setValue('#criterion-description', 'Rechtschreibung')
    await click('Next')
    await addOption('1', 'good')
    const option = editorDescription().id
    await chooseLanguage('fr', option)
    await setValue(`#${option}`, 'bien')
    await addOption('2', 'better')
    assert.equal(fieldLanguage(editorDescription().id), 'en', 'another option has its own language')
    await click('Previous')
    assert.deepEqual([fieldLanguage('criterion-name'), fieldLanguage('criterion-description')], ['en', 'de'], 'kept when going back')
    assert.equal($('#criterion-description').value, 'Rechtschreibung')
    await click('Next')
    await click('Create Criterion')
    await waitFor(() => saved.length === 1, 'saved')
    const payload = socket.calls.at(-1).payload
    assert.deepEqual(payload.name, {en: 'Grammar'})
    assert.deepEqual(payload.description, {en: 'Spelling', de: 'Rechtschreibung'})
    assert.deepEqual(payload.scoringOptions.map(o => o.description), [{en: 'good', fr: 'bien'}, {en: 'better'}])
    modal.openCreate()
    await flush()
    assert.deepEqual([fieldLanguage('criterion-name'), fieldLanguage('criterion-description')], ['en', 'en'])
})

test('per-field language: a read-only view can still switch the language of each field', async () => {
    const {modal} = mountModal({criteria: [criterion(1, 1, '1', {name: {en: 'Clarity', de: 'Klarheit'}})]})
    await modal.openView(1)
    await flush()
    assert.equal($('#criterion-name').disabled, true)
    await chooseLanguage('de', 'criterion-name')
    assert.equal($('#criterion-name').value, 'Klarheit')
})

// ---------------------------------------------------------------------------------------------------------------
// Prefilled scoring options, the limit of an integer range and unique points

/** Opens the Add Criterion modal with the given bounds (undefined: not set) and goes to the scoring step. */
async function scoringStep(min, max, mounted = mountModal()) {
    mounted.modal.openCreate()
    await flush()
    await setValue('#criterion-name', 'A')
    await setBounds(min, max)
    await click('Next')
    return mounted
}
async function setBounds(min, max) {
    for (const [name, value] of [['min', min], ['max', max]]) {
        await setChecked(`#criterion-${name}-active`, value !== undefined)
        if (value !== undefined) await setValue(`#criterion-${name}`, String(value))
    }
    await flush()
}
const limitMessage = () => $('.scoring-limit:not(.invisible)')

test('scoring library: prefill, limit and duplicates', () => {
    assert.deepEqual(scoringLib.prefillPoints(0, 2), [0, 1, 2])
    assert.deepEqual(scoringLib.prefillPoints(-2, 2), [-2, -1, 0, 1, 2])
    assert.deepEqual(scoringLib.prefillPoints(-3, 0), [-3, -2, -1, 0])
    assert.deepEqual(scoringLib.prefillPoints(0, 0), [0])
    for (const [min, max] of [[0, null], [null, 2], [null, null], [0.5, 2], [0, 2.5], [3, 1], [0, scoringLib.PREFILL_LIMIT]]) {
        assert.deepEqual(scoringLib.prefillPoints(min, max), [], `${min}..${max}`)
    }
    assert.equal(scoringLib.maxOptionCount([], 0, 2), 3)
    assert.equal(scoringLib.maxOptionCount([], 0, null), null)
    assert.equal(scoringLib.maxOptionCount([], 0, 2.5), null)
    assert.equal(scoringLib.maxOptionCount([{points: 0.5}], 0, 2), null, 'fractional options: finer scale, no limit')
    assert.deepEqual([...scoringLib.duplicatePoints([{points: 1}, {points: ''}, {points: ''}, {points: 1}, {points: 2}])], [1])
})

test('prefill: an integer range gives one option per point with empty descriptions; one bound or none gives nothing', async () => {
    for (const [min, max, expected] of [[0, 2, ['0', '1', '2']], [-2, 2, ['-2', '-1', '0', '1', '2']], [-3, 0, ['-3', '-2', '-1', '0']], [0, 0, ['0']],
        [0, undefined, []], [undefined, 2, []], [undefined, undefined, []]]) {
        document.body.innerHTML = ''
        await scoringStep(min, max)
        assert.deepEqual(optionPoints(), expected, `${min}..${max}`)
        if (expected.length) assert.equal(editorDescription().value, '')
    }
})

test('prefill: an untouched list follows the range; an edited one is kept, also when emptied', async () => {
    await scoringStep(0, 2)
    await click('Previous')
    await setBounds(0, 3)
    await click('Next')
    assert.deepEqual(optionPoints(), ['0', '1', '2', '3'])
    await setValue(`#${editorDescription().id}`, 'none')
    await click('Previous')
    await setBounds(1, 2)
    await click('Next')
    assert.deepEqual(optionPoints(), ['0', '1', '2', '3'], 'nothing is discarded')
    assert.equal(editorDescription().value, 'none')
    assert.match(text(document.body), /Points must be between 1 and 2\./)
    assert.equal(buttonByText('Create Criterion').disabled, true)

    for (let left = 4; left > 0; left--) {
        fire($('.scoring-remove'), 'click')
        await flush()
    }
    await click('Previous')
    await click('Next')
    assert.deepEqual(optionPoints(), [], 'removed options do not come back')
})

test('limit: at the maximum the + button gives way to a message; removing or widening the range brings it back', async () => {
    await scoringStep(0, 2)
    assert.equal($('.scoring-add'), null)
    assert.equal(text(limitMessage()), 'Maximum number of possible scoring options reached.')
    fire($('.scoring-remove'), 'click')
    await flush()
    assert.ok($('.scoring-add'))
    assert.equal(limitMessage(), null)
    await click('Add Scoring Option')
    assert.equal($('.scoring-add'), null)
    await click('Previous')
    await setBounds(0, 4)
    await click('Next')
    assert.ok($('.scoring-add'), 'the wider range allows more')
    await click('Previous')
    await setBounds(0, 1)
    await click('Next')
    assert.equal($('.scoring-add'), null)
    assert.equal(buttonByText('Create Criterion').disabled, true, 'more options than the range permits')
})

test('limit: fractional points lift it; open ranges have none', async () => {
    const {socket, saved} = await scoringStep(0, 1)
    assert.equal($('.scoring-add'), null)
    await setValue(`#${editorPoints().id}`, '0.5')
    await flush()
    assert.ok($('.scoring-add'))
    await addOption('0')
    await click('Create Criterion')
    await waitFor(() => saved.length === 1, 'saved')
    assert.deepEqual(socket.calls.at(-1).payload.scoringOptions.map(o => o.points).sort(), [0, 0.5, 1])

    document.body.innerHTML = ''
    await scoringStep(0, undefined)
    await addOption('1')
    await addOption('2')
    assert.ok($('.scoring-add'))
    assert.equal(limitMessage(), null)
})

test('unique points: a repeated value is marked at once on both options and blocks saving until fixed', async () => {
    await scoringStep(undefined, undefined)
    await addOption('1')
    await addOption('1')
    await flush()
    assert.match(text(document.body), /A scoring option with this point value already exists\./)
    assert.equal($$('.scoring-box--invalid').length, 2)
    assert.equal(buttonByText('Create Criterion').disabled, true)
    await setValue(`#${editorPoints().id}`, '1.5')
    await flush()
    assert.equal($$('.scoring-box--invalid').length, 0)
    assert.equal(buttonByText('Create Criterion').disabled, false)
})

test('new version: stored options are never regenerated, duplicates of a stored version block the new one', async () => {
    const stored = criterion(1, 1, '1', {
        minPoints: 0, maxPoints: 5,
        scoringOptions: [{id: 11, criterionId: 1, points: 2, description: {en: 'a'}}, {id: 12, criterionId: 1, points: 2, description: {en: 'b'}}],
    })
    const {modal} = mountModal({criteria: [stored]})
    await modal.openNewVersion(1)
    await flush()
    await click('Next')
    assert.deepEqual(optionPoints(), ['2', '2'])
    assert.equal(buttonByText('Create New Version').disabled, true)
    assert.match(text(document.body), /already exists/)
})
