/**
 * Read-only overview of assessments, rubrics and criteria: the tree built from the `<kind>Get` answer (overviewTree.js) and the modal with
 * its collapsible tree (mouse, keyboard, loading and errors). Components are compiled from their SFC sources in
 * happy-dom, with the imports replaced by stubs, like the other dashboard tests.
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
const overviewLib = await import(`${DIR}overviewTree.js`)
const {localized} = await import(`${DIR}multilingual.js`)
const socketLib = await import(`${DIR}assessmentSocket.js`)
const failureLib = await import(`${DIR}failureMessage.js`)

const readJson = (lang, file) => JSON.parse(readFileSync(new URL(`../../utils/modules/i18n/${lang}/${file}.json`, import.meta.url), 'utf8'))
const messages = lang => ({
    assessmentManagement: readJson(lang, 'assessmentManagement'),
    errors: readJson(lang, 'errors'),
    common: {close: 'Close', loading: 'Loading'},
    modals: {closeModal: 'Close'},
})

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

const BasicButton = {
    props: ['text', 'title', 'icon'],
    render() { return h('button', {type: 'button', title: this.title}, this.text ?? this.title) },
}
const BasicLoading = {render: () => h('div', {'data-test': 'loading'})}
const BasicIcon = {props: ['iconName', 'size'], render() { return h('i', {'data-icon': this.iconName}) }}
const ModalContent = loadComponent('basic/ModalContent.vue')
const BasicModal = loadComponent('basic/Modal.vue', {Modal: BootstrapModal, ModalContent, uuid: () => 'uuid'})
const dir = 'components/dashboard/assessments/'
const OverviewProperties = loadComponent(`${dir}OverviewProperties.vue`)
const OverviewTreeNode = loadComponent(`${dir}OverviewTreeNode.vue`, {BasicIcon, OverviewProperties, ...overviewLib})
const OverviewTree = loadComponent(`${dir}OverviewTree.vue`, {OverviewTreeNode, ...overviewLib})
const OverviewModal = loadComponent(`${dir}OverviewModal.vue`, {
    BasicButton, BasicLoading, BasicModal, OverviewTree,
    buildOverviewTree: overviewLib.buildOverviewTree,
    requestAssessment: socketLib.requestAssessment, failureText: failureLib.failureText,
})

// ---------------------------------------------------------------------------------------------------------------
// Data in the shape of assessmentGet

const option = (id, points, description) => ({id, points, description})
const criterion = (id, extra = {}) => ({
    id, versionNumber: 1, name: {en: `Criterion ${id}`}, description: {}, minPoints: 0, maxPoints: 2, settings: null,
    createdAt: '2026-11-01T08:00:00.000Z', scoringOptions: [option(id * 10, 0, {en: 'none'})], ...extra,
})
const rubric = (id, criteria, extra = {}) => ({
    id, versionNumber: 1, name: {en: `Rubric ${id}`}, description: {}, minPoints: 0, maxPoints: 10, calculation: 'sum',
    defaultPoints: null, isBonus: false, settings: {}, createdAt: '2026-11-02T08:00:00.000Z',
    criteria: criteria.map((entry, index) => ({id: id * 100 + index, criterionPositionInRubric: index + 1, criterion: entry})),
    ...extra,
})
const assessment = (rubrics, extra = {}) => ({
    id: 1, versionNumber: 3, name: {en: 'Thesis', de: 'Arbeit'}, description: {en: 'Grading'}, createdAt: '2026-11-03T08:00:00.000Z',
    rubrics: rubrics.map((entry, index) => ({id: 900 + index, rubricPositionInAssessment: index + 1, rubric: entry})),
    ...extra,
})

/** Two rubrics that share one criterion version. */
function sample() {
    const shared = criterion(5, {
        name: {en: 'Shared', de: 'Geteilt'}, versionNumber: 2, minPoints: -1, maxPoints: null, settings: {weight: 2, nested: {on: true}},
        scoringOptions: [option(1, 2, {en: 'good'}), option(2, -1, {en: 'bad', de: 'schlecht'}), option(3, 0, {})],
    })
    return assessment([
        rubric(7, [shared, criterion(6)], {name: {en: 'Language'}, versionNumber: 4}),
        rubric(8, [shared], {name: {en: 'Metadata'}, calculation: 'max', defaultPoints: 0, minPoints: null, maxPoints: null, isBonus: true}),
    ])
}

const translate = (lang = 'en') => (key, params = {}) => {
    // interface texts exist for en, de and fr only; other codes are used here to test the content fallback
    const raw = key.split('.').reduce((node, part) => node?.[part], messages(['en', 'de', 'fr'].includes(lang) ? lang : 'en')) ?? key
    return raw.replace(/\{(\w+)\}/g, (match, name) => String(params[name] ?? match))
}
const build = (data, locale = 'en') => overviewLib.buildOverviewTree('assessment', data, {t: translate(locale), locale})
const child = (node, ...labels) => labels.reduce((parent, label) => {
    const found = parent.children.find(entry => entry.label === label)
    assert.ok(found, `no child "${label}" in ${parent.label}: ${parent.children.map(c => c.label).join(', ')}`)
    return found
}, node)
const rows = node => Object.fromEntries(node.details.map(row => [row.label, row.value ?? row.entries]))

// ---------------------------------------------------------------------------------------------------------------
// The tree

test('tree: assessment, details and the folders with their counts, rubrics and criteria in configured order', () => {
    const data = sample()
    data.rubrics.reverse()
    const root = build(data)
    assert.equal(root.label, 'Thesis')
    assert.deepEqual([root.version, root.subtitle], ['v3', ''])
    assert.deepEqual(root.children.map(c => [c.label, c.count]), [['Assessment details', null], ['Rubrics', 2]])
    assert.deepEqual(child(root, 'Rubrics').children.map(c => c.label), ['Language', 'Metadata'])
    const language = child(root, 'Rubrics', 'Language')
    assert.deepEqual([language.version, language.subtitle], ['v4', '0–10 points'], 'the version stored in the association')
    assert.deepEqual(language.children.map(c => [c.label, c.count]), [['Rubric details', null], ['Criteria', 2]])
    assert.deepEqual(child(language, 'Criteria').children.map(c => c.label), ['Shared', 'Criterion 6'])
    const shared = child(language, 'Criteria', 'Shared')
    assert.deepEqual([shared.version, shared.subtitle], ['v2', 'At least -1 point'])
    assert.deepEqual(shared.children.map(c => [c.label, c.count]), [['Criterion details', null], ['Scoring options', 3]])
    assert.deepEqual(child(shared, 'Scoring options').children.map(c => c.label), ['-1 point', '0 points', '2 points'])
})

test('tree: point ranges are compact, also with negative or unset bounds', () => {
    const cases = [[0, 4, '0–4 points'], [-2, 2, '-2 – 2 points'], [-3, 0, '-3 – 0 points'], [1, null, 'At least 1 point'], [null, 4, 'Up to 4 points'], [null, 0, 'Up to 0 points'], [null, null, '']]
    for (const [minPoints, maxPoints, expected] of cases) {
        const root = build(assessment([rubric(1, [], {minPoints, maxPoints})]))
        assert.equal(child(root, 'Rubrics', 'Rubric 1').subtitle, expected)
    }
})

test('tree: a criterion used by two rubrics has its own keys in each, and all keys are unique', () => {
    const root = build(sample())
    const first = child(root, 'Rubrics', 'Language', 'Criteria', 'Shared')
    const second = child(root, 'Rubrics', 'Metadata', 'Criteria', 'Shared')
    assert.notEqual(first.key, second.key)
    const keys = overviewLib.expandableKeys(root)
    assert.equal(new Set(keys).size, keys.length)
})

test('tree: details show unset bounds apart from 0, the calculation, the bonus flag and settings as key/value', () => {
    const root = build(sample())
    const metadata = rows(child(root, 'Rubrics', 'Metadata', 'Rubric details'))
    assert.equal(metadata['Minimum points'], 'Not set (no limit)')
    assert.equal(metadata['Default points'], '0')
    assert.equal(metadata['Calculation method'], translate()('assessmentManagement.calculation.max'))
    assert.equal(metadata['Bonus rubric'], 'Yes')
    assert.equal(metadata['Advanced Settings'], 'No settings.')
    assert.equal(metadata.Description, 'Not provided')
    const language = rows(child(root, 'Rubrics', 'Language', 'Rubric details'))
    assert.equal(language['Minimum points'], '0')
    assert.equal('Default points' in language, false, 'the sum method has no default points')
    const shared = rows(child(root, 'Rubrics', 'Language', 'Criteria', 'Shared', 'Criterion details'))
    assert.deepEqual(shared['Advanced Settings'], [{label: 'weight', value: '2'}, {label: 'nested', entries: [{label: 'on', value: 'true'}]}])
    assert.equal(shared['Maximum points'], 'Not set (no limit)')
    const own = rows(child(root, 'Assessment details'))
    assert.deepEqual([own.Name, own.Description, own.Version], ['Thesis', 'Grading', '3'])
})

test('tree: content follows the language with English as the fallback', () => {
    const root = build(sample(), 'de')
    assert.equal(root.label, 'Arbeit')
    const shared = child(root, 'Rubriken', 'Language', 'Kriterien', 'Geteilt')
    const options = child(shared, 'Punkteoptionen').children
    assert.deepEqual(options.map(o => o.label), ['-1 Punkt', '0 Punkte', '2 Punkte'])
    assert.deepEqual(options.map(o => o.details[0].value), ['schlecht', 'Nicht angegeben', 'good'])
})

test('language: platform language, then English, then the first code in alphabetical order; blank text is missing', () => {
    assert.equal(localized({en: 'English', de: 'Deutsch'}, 'de'), 'Deutsch')
    assert.equal(localized({en: 'English', de: '   '}, 'de'), 'English')
    assert.equal(localized({en: '', es: 'Español', de: 'Deutsch'}, 'fr'), 'Deutsch')
    assert.equal(localized({it: 'Italiano', fr: 'Français', es: 'Español'}, 'de'), 'Español', 'sorted by code, not by stored order')
    assert.equal(localized({de: '\n\t', es: '', fr: 'Français'}, 'de'), 'Français')
    for (const nothing of [{}, {en: ' ', de: ''}, '   ', null, undefined]) {
        assert.equal(localized(nothing, 'de'), '')
    }
})

/** An assessment whose every multilingual field holds `translations(field)`. */
function translated(translations) {
    const options = [option(1, 1, translations('option'))]
    const entry = criterion(5, {name: translations('criterion'), description: translations('criterion text'), scoringOptions: options})
    return assessment([rubric(7, [entry], {name: translations('rubric'), description: translations('rubric text')})],
        {name: translations('assessment'), description: translations('assessment text')})
}

/** The seven multilingual texts as the tree shows them, in the order of `translated`. */
function shownTexts(data, locale) {
    const root = build(data, locale)
    const [rootDetails, rubrics] = root.children
    const rubricEntry = rubrics.children[0]
    const criterionEntry = rubricEntry.children[1].children[0]
    const description = entry => entry.children[0].details[1].value
    return [
        criterionEntry.children[1].children[0].details[0].value,
        criterionEntry.label, description(criterionEntry),
        rubricEntry.label, description(rubricEntry),
        root.label, rootDetails.details[1].value,
    ]
}

const FIELDS = ['option', 'criterion', 'criterion text', 'rubric', 'rubric text', 'assessment', 'assessment text']

test('language: all three fallback levels apply to every multilingual field', () => {
    const expected = language => FIELDS.map(field => `${field} ${language}`)
    const all = field => ({en: `${field} en`, de: `${field} de`, fr: `${field} fr`})
    assert.deepEqual(shownTexts(translated(all), 'fr'), expected('fr'))
    assert.deepEqual(shownTexts(translated(field => ({...all(field), fr: '  '})), 'fr'), expected('en'))
    assert.deepEqual(shownTexts(translated(field => ({fr: `${field} fr`, en: '', de: `${field} de`})), 'es'), expected('de'))
})

test('language: each field falls back on its own', () => {
    const data = translated(field => (field.endsWith('text') ? {en: `${field} en`, de: ' '} : {en: `${field} en`, de: `${field} de`}))
    assert.deepEqual(shownTexts(data, 'de'), FIELDS.map(field => `${field} ${field.endsWith('text') ? 'en' : 'de'}`))
})

test('tree: missing and empty things do not break it', () => {
    const root = build(assessment([rubric(1, []), undefined], {description: undefined, createdAt: undefined}))
    assert.deepEqual(child(root, 'Rubrics').children.map(c => c.label), ['Rubric 1', 'Unavailable rubric'])
    const folder = child(root, 'Rubrics', 'Rubric 1', 'Criteria')
    assert.deepEqual([folder.count, folder.emptyText, overviewLib.isExpandable(folder)], [0, 'No criteria.', true])
    assert.equal(rows(child(root, 'Assessment details'))['Created at'], 'Not provided')
    assert.equal(build({id: 2, versionNumber: 1}).children[1].count, 0)
})

// ---------------------------------------------------------------------------------------------------------------
// The modal

const cleanups = []
let errors = []
afterEach(async () => {
    while (cleanups.length) cleanups.pop()()
    await wait(60)
    document.body.innerHTML = ''
    document.body.removeAttribute('class')
    document.body.removeAttribute('style')
    assert.deepEqual(errors.map(String), [])
    errors = []
})

const flush = async () => {
    await wait(5)
    await nextTick()
}

function mountModal(answer) {
    const calls = []
    const socket = {
        connected: true,
        emit(event, payload, ack) {
            calls.push({event, payload, ack})
            const response = answer?.(payload)
            if (response) queueMicrotask(() => ack(response))
        },
    }
    const i18n = createI18n({legacy: true, locale: 'en', messages: {en: messages('en'), de: messages('de'), fr: messages('fr')}, missingWarn: false, fallbackWarn: false})
    const app = createApp({render: () => h(OverviewModal, {ref: 'root'})})
    app.use(i18n)
    app.config.warnHandler = () => {}
    app.config.errorHandler = error => errors.push(error)
    app.config.globalProperties.$socket = socket
    const host = document.createElement('div')
    document.body.append(host)
    cleanups.push(() => app.unmount())
    return {modal: app.mount(host).$refs.root, calls, i18n}
}

async function openWith(data = sample()) {
    const mounted = mountModal(() => ({success: true, data}))
    mounted.modal.open('assessment', data.id)
    await flush()
    await flush()
    return mounted
}

const text = element => element.textContent.replace(/\s+/g, ' ').trim()
const $$ = selector => [...document.querySelectorAll(selector)]
const items = () => $$('[role="treeitem"]')
const labelOf = item => text(item.querySelector(':scope > .overview-row .overview-name'))
const labels = () => items().map(labelOf)
const nodes = label => items().filter(item => labelOf(item) === label)
const nodeOf = label => {
    assert.ok(nodes(label).length, `no node "${label}": ${labels().join(' | ')}`)
    return nodes(label)[0]
}
const fire = (element, type) => element.dispatchEvent(new window.Event(type, {bubbles: true}))
const toggle = async (label, index = 0) => {
    fire(nodes(label)[index].querySelector(':scope > .overview-row'), 'click')
    await flush()
}
const press = async (key) => {
    document.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', {key, bubbles: true, cancelable: true}))
    await flush()
}
const button = async label => {
    fire($$('button').find(b => text(b) === label), 'click')
    await flush()
}
const START = ['Thesis', 'Assessment details', 'Rubrics (2)', 'Language', 'Metadata']

test('modal: one request; the root and its Rubrics folder are open, rubrics and details are closed', async () => {
    const {calls} = await openWith()
    assert.deepEqual(calls.map(c => [c.event, c.payload]), [['assessmentGet', {assessmentId: 1}]])
    assert.deepEqual(labels(), START)
    assert.deepEqual(items().map(i => i.getAttribute('aria-expanded')), ['true', 'false', 'true', 'false', 'false'])
    assert.deepEqual(items().map(i => i.getAttribute('aria-level')), ['1', '2', '2', '3', '3'])
    assert.equal(items().filter(i => i.getAttribute('tabindex') === '0').length, 1)
    assert.equal(document.querySelector('.modal-dialog').classList.contains('modal-lg'), true)
    assert.equal(document.querySelectorAll('.modal-body input, .modal-body textarea, .modal-body select').length, 0, 'read-only')
})

test('modal: a click on a row opens and closes it; the icons follow the state', async () => {
    await openWith()
    const icons = item => [...item.querySelector(':scope > .overview-row').querySelectorAll('[data-icon]')].map(i => i.dataset.icon)
    assert.deepEqual(icons(nodeOf('Thesis')), ['chevron-down', 'clipboard-check'])
    assert.deepEqual(icons(nodeOf('Rubrics (2)')), ['chevron-down', 'folder2-open'])
    assert.deepEqual(icons(nodeOf('Language')), ['chevron-right', 'layers'])
    await toggle('Rubrics (2)')
    assert.deepEqual(labels(), ['Thesis', 'Assessment details', 'Rubrics (2)'])
    assert.deepEqual(icons(nodeOf('Rubrics (2)')), ['chevron-right', 'folder'])
    await toggle('Rubrics (2)')
    await toggle('Language')
    await toggle('Criteria (2)')
    await toggle('Shared')
    await toggle('Scoring options (3)')
    assert.deepEqual(labels().filter(l => /point/.test(l)), ['-1 point', '0 points', '2 points'])
    await toggle('-1 point')
    assert.match(text(nodeOf('-1 point').querySelector('[role="group"]')), /^Description:\s*bad$/)
    assert.deepEqual(icons(nodeOf('-1 point')), ['chevron-down', 'hash'])
    await toggle('-1 point')
    assert.equal(nodeOf('-1 point').querySelector('[role="group"]'), null)
})

test('modal: version badge and point range of a row; only open entity rows are marked', async () => {
    await openWith()
    const row = label => nodeOf(label).querySelector(':scope > .overview-row')
    assert.equal(text(row('Language').querySelector('.overview-version')), 'v4')
    assert.equal(text(row('Language').querySelector('.overview-subtitle')), '0–10 points')
    assert.equal(row('Rubrics (2)').querySelector('.overview-version'), null)
    assert.deepEqual(['Thesis', 'Rubrics (2)', 'Language'].map(l => row(l).classList.contains('overview-row-open')), [true, false, false])
    await toggle('Language')
    assert.equal(row('Language').classList.contains('overview-row-open'), true)
})

test('modal: the two occurrences of a shared criterion open independently', async () => {
    await openWith()
    await toggle('Language')
    await toggle('Metadata')
    await toggle('Criteria (2)')
    await toggle('Criteria (1)')
    await toggle('Shared')
    assert.deepEqual(nodes('Shared').map(n => n.getAttribute('aria-expanded')), ['true', 'false'])
})

test('modal: Expand All shows everything, Collapse All only the root', async () => {
    await openWith()
    await button('Expand All')
    assert.equal(items().every(i => i.getAttribute('aria-expanded') === 'true'), true)
    assert.equal(nodes('Scoring options (3)').length, 2)
    assert.match(text(document.querySelector('[role="tree"]')), /Calculation method:/)
    await button('Collapse All')
    assert.deepEqual(labels(), ['Thesis'])
    assert.equal(nodeOf('Thesis').getAttribute('tabindex'), '0')
    await toggle('Thesis')
    assert.deepEqual(labels(), ['Thesis', 'Assessment details', 'Rubrics (2)'], 'closed children stay closed')
})

test('modal: keyboard as in the ARIA tree pattern', async () => {
    await openWith()
    nodeOf('Thesis').focus()
    await press('ArrowDown')
    assert.equal(labelOf(document.activeElement), 'Assessment details')
    await press('ArrowDown')
    await press('ArrowRight')
    assert.equal(labelOf(document.activeElement), 'Language', 'Right on an open node enters it')
    await press('ArrowRight')
    assert.equal(document.activeElement.getAttribute('aria-expanded'), 'true')
    await press('ArrowLeft')
    assert.equal(document.activeElement.getAttribute('aria-expanded'), 'false')
    await press('ArrowLeft')
    assert.equal(labelOf(document.activeElement), 'Rubrics (2)', 'Left on a closed node goes to the parent')
    await press(' ')
    assert.deepEqual(labels(), ['Thesis', 'Assessment details', 'Rubrics (2)'])
    await press('Enter')
    assert.deepEqual(labels(), START)
    await press('End')
    assert.equal(labelOf(document.activeElement), 'Metadata')
    await press('ArrowUp')
    assert.equal(labelOf(document.activeElement), 'Language')
    await press('Home')
    assert.equal(labelOf(document.activeElement), 'Thesis')
    assert.equal(items().filter(i => i.getAttribute('tabindex') === '0').length, 1)
})

test('modal: a language switch translates the tree and keeps the open nodes', async () => {
    const {i18n} = await openWith()
    await toggle('Language')
    i18n.global.locale = 'de'
    await flush()
    assert.deepEqual(labels().slice(0, 3), ['Arbeit', 'Details der Bewertung', 'Rubriken (2)'])
    assert.equal(nodeOf('Language').getAttribute('aria-expanded'), 'true')
})

test('modal: changing the platform language updates every text without touching the stored translations', async () => {
    const data = translated(field => ({en: `${field} en`, de: `${field} de`, fr: ''}))
    const stored = structuredClone(data)
    const {i18n, calls} = await openWith(data)
    await button('Expand All')
    const shown = () => text(document.querySelector('[role="tree"]'))
    for (const [locale, language] of [['en', 'en'], ['de', 'de'], ['fr', 'en'], ['de', 'de']]) {
        i18n.global.locale = locale
        await flush()
        for (const field of FIELDS) {
            assert.ok(shown().includes(`${field} ${language}`), `${locale}: ${field}`)
            assert.equal(shown().includes(`${field} ${language === 'en' ? 'de' : 'en'}`), false, `${locale}: other language of ${field}`)
        }
    }
    assert.deepEqual(data, stored)
    assert.equal(calls.length, 1, 'nothing is loaded again')
})

test('modal: a rubric or criterion is its own root, with its collection open', async () => {
    const [shared] = sample().rubrics[0].rubric.criteria.map(link => link.criterion)
    const cases = [
        ['rubric', sample().rubrics[0].rubric, 'Rubric Overview', ['Language', 'Rubric details', 'Criteria (2)', 'Shared', 'Criterion 6']],
        ['criterion', shared, 'Criterion Overview', ['Shared', 'Criterion details', 'Scoring options (3)', '-1 point', '0 points', '2 points']],
    ]
    for (const [kind, data, title, shown] of cases) {
        const {modal, calls} = mountModal(() => ({success: true, data}))
        modal.open(kind, data.id)
        await flush()
        await flush()
        assert.deepEqual(calls.map(c => [c.event, c.payload]), [[`${kind}Get`, {[`${kind}Id`]: data.id}]])
        assert.equal(text(document.querySelector('.modal-title')), title)
        assert.deepEqual(labels(), shown)
        await button('Collapse All')
        assert.deepEqual(labels(), shown.slice(0, 1))
        cleanups.pop()()
        await wait(60)
        document.body.innerHTML = ''
    }
})

test('modal: loading, then an understandable error with Retry', async () => {
    let answer = null
    const {modal, calls} = mountModal(() => answer)
    modal.open('assessment', 9)
    await flush()
    assert.ok(document.querySelector('[data-test="loading"]'))
    calls[0].ack({success: false, key: 'errors.assessment.assessment.notFound', params: {}, message: 'The assessment was not found.'})
    await flush()
    assert.equal(document.querySelector('[data-test="loading"]'), null)
    assert.match(text(document.querySelector('[role="alert"]')), /assessment/i)
    assert.equal(document.querySelector('[role="tree"]'), null)
    answer = {success: true, data: sample()}
    await button('Retry')
    await flush()
    assert.equal(calls.length, 2)
    assert.deepEqual(labels(), START)
})

test('modal: a late answer for the previous assessment is ignored; reopening starts with the initial state', async () => {
    const {modal, calls} = mountModal()
    modal.open('assessment', 1)
    modal.open('assessment', 2)
    await flush()
    calls[1].ack({success: true, data: assessment([], {name: {en: 'Second'}})})
    await flush()
    calls[0].ack({success: true, data: sample()})
    await flush()
    assert.equal(labels()[0], 'Second')
    await button('Collapse All')
    modal.open('assessment', 1)
    await flush()
    calls[2].ack({success: true, data: sample()})
    await flush()
    assert.deepEqual(labels(), START)
})

test('modal: a large assessment renders only what is open and can be expanded completely', async () => {
    let id = 0
    const many = assessment(Array.from({length: 15}, () => rubric(++id, Array.from({length: 10}, () => {
        const next = ++id
        return criterion(next, {scoringOptions: Array.from({length: 5}, (_, points) => option(next * 10 + points, points, {en: 'x '.repeat(100)}))})
    }))))
    await openWith(many)
    assert.equal(items().length, 3 + 15)
    await button('Expand All')
    // assessment, details, folder + per rubric (rubric, details, folder) + per criterion (criterion, details, folder, 5 options)
    assert.equal(items().length, 3 + 15 * 3 + 150 * 8)
})
