/**
 * Study Step assessment loading (issue #489, Stage 10 regression): the grading sidebar (components/study/Assessment.vue)
 * loads the pinned assessment version with assessmentGetDefinition and turns it into rubrics and criteria with the
 * shared assessment-score module.
 *
 * Root cause of the browser failure ("No Assessment Configuration available." and a blocked Next): the Vite dev
 * server served a pre-bundled copy of the linked CommonJS module assessment-score from before Stage 5, without
 * configurationFromDefinition; the conversion threw and the sidebar stayed on its first render. These tests mount the
 * real component (children stubbed) with a definition captured from the backend (care_test, version 4551), check the
 * four states (loading, retrieval failure, missing configuration, loaded), the forced-assessment readiness and saved
 * scores, simulate the stale module, and guard the prevention (every named import exists; the dev server rebuilds
 * its dependency cache on start). No browser test is claimed.
 *
 * Run from `frontend`: npm run test:unit
 *
 * @author Eyad Mohamed
 */
import assert from 'node:assert/strict'
import {readFileSync, readdirSync, statSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {afterEach, test} from 'node:test'
import {setTimeout as wait} from 'node:timers/promises'
import {Window} from 'happy-dom'

const window = new Window()
Object.assign(globalThis, {
    window, document: window.document, Element: window.Element, HTMLElement: window.HTMLElement, SVGElement: window.SVGElement,
    Document: window.Document, ShadowRoot: window.ShadowRoot, Node: window.Node, Event: window.Event,
})

const {compile, createApp, h} = await import('vue')
const scoring = await import('assessment-score')
const scoringCjs = (await import('node:module')).createRequire(import.meta.url)('assessment-score')
const keys = await import('../src/assets/serviceDocumentDataKeys.js')
const result = await import('../src/components/study/helpers/assessmentResult.js')
const assessmentSource = await import('../src/components/study/helpers/assessmentSource.js')

const DEFINITION = JSON.parse(readFileSync(new URL('./fixtures/assessment-definition.json', import.meta.url), 'utf8'))
const MESSAGES = {
    'assessment.noConfiguration': 'No Assessment Configuration available.',
    'assessment.loadingDefinition': 'Loading the assessment…',
    'assessment.definitionInvalid': 'The assessment could not be displayed.',
    'common.error': 'Error',
    'errors.assessment.assessment.notFound': 'The assessment version was not found.',
    'assessmentManagement.messages.timeout': 'The server did not answer in time.',
}
const $t = key => MESSAGES[key] ?? key

/** Evaluates an SFC's options and template, replacing its imports with the given values. */
function loadComponent(path, stubs = {}) {
    const source = readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
    const script = source.match(/<script>([\s\S]*?)<\/script>/)[1]
    const importPattern = /^import\s+([\s\S]*?)\s+from\s+['"][^'"]+['"];?[ \t]*$/gm
    const names = [...script.matchAll(importPattern)].flatMap(([, clause]) =>
        clause.replace(/[{}]/g, '').split(',').map(name => name.trim().split(/\s+as\s+/).pop()).filter(Boolean))
    const options = new Function(...names, script.replace(importPattern, '').replace('export default', 'return'))(
        ...names.map(name => (name in stubs ? stubs[name] : {})))
    const template = source.match(/<template>([\s\S]*)<\/template>/)[1]
    return {...options, render: compile(template)}
}

const RubricList = {
    props: ['rubrics', 'assessmentState', 'readOnly', 'rubricScores'],
    render() {
        return h('div', {'data-test': 'rubrics'}, this.rubrics.map(rubric => h('section', {'data-rubric': rubric.key}, [
            h('h6', rubric.name), ...rubric.criteria.map(criterion => h('p', {'data-criterion': criterion.key}, criterion.name)),
        ])))
    },
}
const stubs = convert => ({
    AssessmentRubricList: RubricList,
    AssessmentScoreSummary: {props: ['scores', 'complete', 'readOnly'], render: () => h('div', {'data-test': 'summary'})},
    BasicIcon: {render: () => h('span', {'data-test': 'spinner'})},
    ...scoring,
    resolveApiMessage: response => $t(response?.key ?? 'unknown'),
    ...keys,
    ...result,
    // the converter the component gets; `convert` simulates a stale copy of the module
    gradingConfiguration: (definition, id, language) => result.gradingConfiguration(definition, id, language, convert),
})
const Assessment = loadComponent('components/study/Assessment.vue', stubs(scoring.configurationFromDefinition))

/** A socket whose assessmentGetDefinition answers when `answer()` is called (or never). */
function definitionSocket() {
    const pending = []
    const emitted = []
    return {
        connected: true, emitted,
        emit(event, payload, ack) { emitted.push({event, payload}); pending.push(ack) },
        answer(response) { pending.shift()?.(response) },
    }
}

let app = null
afterEach(() => { app?.unmount(); app = null; document.body.innerHTML = '' })

function mount({component = Assessment, settings = {assessmentId: 4551}, socket = definitionSocket(), forced = false, data = {}} = {}) {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const events = []
    const step = {id: 7, configuration: {settings: {forcedAssessment: forced}}}
    app = createApp({render: () => h(component, {
        config: {settings}, studyStepId: 7,
        'onAssessmentReadyChanged': payload => events.push(['ready', payload]),
        'onUpdate:data': value => events.push(['data', value]),
    })})
    app.provide('studyData', {7: {data}})
    app.provide('documentId', 3)
    app.provide('studySessionId', 9)
    Object.assign(app.config.globalProperties, {
        $t, $i18n: {locale: 'en'}, $socket: socket, eventBus: {emit: () => {}},
        $store: {getters: {'table/study_step/get': id => (id === 7 ? step : null)}},
    })
    app.config.warnHandler = () => {}
    const vm = app.mount(root)
    return {vm, socket, events, text: () => root.textContent.replace(/\s+/g, ' ').trim(), root}
}
const flush = async () => { for (let i = 0; i < 4; i++) { await wait(0) } }
const lastReady = events => events.filter(([kind]) => kind === 'ready').at(-1)?.[1]

test('loading: the pinned version is requested with its id and a loading message is shown (not "no configuration")', async () => {
    const {socket, text} = mount()
    await flush()
    assert.deepEqual(socket.emitted, [{event: 'assessmentGetDefinition', payload: {assessmentId: 4551}}])
    assert.match(text(), /Loading the assessment/)
    assert.doesNotMatch(text(), /No Assessment Configuration/)
})

test('loaded: the real definition of the pinned version shows its rubrics and criteria by occurrence; the step is ready', async () => {
    const {socket, events, root, text} = mount()
    await flush()
    socket.answer({success: true, data: DEFINITION})
    await flush()
    assert.deepEqual([...root.querySelectorAll('[data-rubric]')].map(el => el.dataset.rubric), ['r1850', 'r1851'])
    assert.deepEqual([...root.querySelectorAll('[data-criterion]')].map(el => el.dataset.criterion), ['1850:1801', '1850:1802', '1851:1825', '1851:1826'],
        'the same criterion names in two rubrics are separate occurrences')
    assert.doesNotMatch(text(), /No Assessment Configuration|Loading/)
    assert.deepEqual(lastReady(events), {ready: true, missing: []}, 'without forced assessment the step can be left')
    assert.ok(events.some(([kind, value]) => kind === 'data' && Object.keys(value).length === 4), 'the state of every occurrence is reported')
})

test('forced assessment: Next waits until every occurrence is saved, then the step is ready', async () => {
    const {vm, socket, events} = mount({forced: true})
    await flush()
    socket.answer({success: true, data: DEFINITION})
    await flush()
    assert.equal(lastReady(events).ready, false)
    assert.equal(lastReady(events).missing.length, 4)
    // saving a score emits documentDataSave; answer each one
    for (const key of ['1850:1801', '1850:1802', '1851:1825', '1851:1826']) {
        const saving = vm.$.subTree.component.proxy.onCriterionStateUpdate({name: key, state: {score: 0, justification: 'ok', isSaved: true}})
        await flush()
        socket.answer({success: true})
        await saving
    }
    await flush()
    assert.deepEqual(lastReady(events), {ready: true, missing: []})
    assert.deepEqual(socket.emitted.filter(e => e.event === 'documentDataSave').map(e => e.payload.studyStepId), [7, 7, 7, 7])
})

test('saved scores of the step are shown again after a reload', async () => {
    const saved = {'1850:1801': {score: 2, justification: 'great', isSaved: true}, '1851:1826': {score: -1, justification: 'typo', isSaved: true}}
    const {vm, socket} = mount({data: {[keys.ASSESSMENT_RESULT_KEY]: saved}})
    await flush()
    socket.answer({success: true, data: DEFINITION})
    await flush()
    const state = vm.$.subTree.component.proxy.assessmentState
    assert.equal(state['1850:1801'].score, 2)
    assert.equal(state['1851:1826'].justification, 'typo')
    assert.equal(state['1850:1802'].isSaved, false, 'unsaved occurrences start empty')
})

test('retrieval failure: the backend message is shown, not "no configuration"; a silent server times out', async () => {
    const {socket, text} = mount()
    await flush()
    socket.answer({success: false, key: 'errors.assessment.assessment.notFound'})
    await flush()
    assert.match(text(), /Error\s*The assessment version was not found\./)
    assert.doesNotMatch(text(), /No Assessment Configuration/)

    const silent = await result.loadAssessmentDefinition(definitionSocket(), 4551, {timeoutMs: 20})
    assert.equal(silent.definition, null)
    assert.equal(silent.response.key, 'assessmentManagement.messages.timeout')
    const offline = await result.loadAssessmentDefinition({connected: false, emit: () => assert.fail('no emit')}, 4551)
    assert.equal(offline.response.key, 'assessmentManagement.messages.notConnected')
})

test('missing configuration: a step without an assessment version says so and requests nothing', async () => {
    const {socket, text} = mount({settings: {}})
    await flush()
    assert.equal(socket.emitted.length, 0)
    assert.match(text(), /No Assessment Configuration available\./)
})

test('stale shared module (the browser failure): a definition that cannot be converted shows an error instead of a stuck sidebar', async () => {
    // what the stale pre-bundled module did: the import was undefined, so the call threw
    const stale = loadComponent('components/study/Assessment.vue', stubs(() => { throw new TypeError('configurationFromDefinition is not a function') }))
    const originalError = console.error
    console.error = () => {}
    try {
        const {socket, text, events} = mount({component: stale})
        await flush()
        socket.answer({success: true, data: DEFINITION})
        await flush()
        assert.match(text(), /The assessment could not be displayed\./)
        assert.doesNotMatch(text(), /No Assessment Configuration/)
        assert.equal(lastReady(events).ready, false, 'grading is still required; nothing is bypassed')
    } finally {
        console.error = originalError
    }
})

test('gradingConfiguration: nothing before the pinned version is loaded, the configuration after, a definition of another version is ignored', () => {
    assert.deepEqual(result.gradingConfiguration(null, 4551, 'en'), {configuration: null, error: null})
    assert.deepEqual(result.gradingConfiguration({...DEFINITION, id: 1}, 4551, 'en'), {configuration: null, error: null})
    const {configuration, error} = result.gradingConfiguration(DEFINITION, '4551', 'en')
    assert.equal(error, null)
    assert.equal(configuration.rubrics.length, 2)
    assert.equal(configuration.rubrics[0].isBonus, true)
})

test('prevention: every named import of assessment-score in the frontend exists in the module', () => {
    const src = fileURLToPath(new URL('../src', import.meta.url))
    const files = []
    const walk = dir => readdirSync(dir).forEach(name => {
        const full = join(dir, name)
        if (statSync(full).isDirectory()) walk(full)
        else if (/\.(vue|js)$/.test(name)) files.push(full)
    })
    walk(src)
    const imported = new Set()
    for (const file of files) {
        for (const [, clause] of readFileSync(file, 'utf8').matchAll(/import\s*\{([^}]*)\}\s*from\s*["']assessment-score["']/g)) {
            clause.split(',').map(name => name.trim().split(/\s+as\s+/)[0]).filter(Boolean).forEach(name => imported.add(name))
        }
    }
    assert.ok(imported.has('configurationFromDefinition'))
    const missing = [...imported].filter(name => typeof scoringCjs[name] !== 'function')
    assert.deepEqual(missing, [], 'imported but not exported')
})

test('prevention: the dev server rebuilds its pre-bundled dependencies on every start', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    assert.match(pkg.scripts['frontend-dev'], /^vite --force\b/)
})

test('dialogue grading: a Dialogue step with an assessment version shows the assessment and waits for its data', () => {
    const source = {...stubs(scoring.configurationFromDefinition), usesAssessment: assessmentSource.hasAssessment, hasAssessment: assessmentSource.hasAssessment}
    const graded = {settings: {assessmentId: 4551}}
    const Dialogue = loadComponent('components/dialogue/Dialogue.vue', source)
    const Content = loadComponent('components/study/StudyStepContent.vue', source)
    const Workspace = loadComponent('components/study/StudyWorkspace.vue', source)
    for (const [configuration, expected] of [[graded, true], [{settings: {}}, false], [undefined, false]]) {
        assert.equal(Dialogue.computed.hasAssessment.call({config: configuration}), expected)
        assert.equal(Content.computed.hasAssessment.call({step: {configuration}}), expected)
        const context = {studySteps: [{id: 1, stepType: 4, configuration}], loadingReady: {}}
        assert.equal(Workspace.methods.isStepLoaded.call(context, 1), !expected)
    }
})
