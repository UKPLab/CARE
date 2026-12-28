/**
 * Regression tests for the NLP (robot) button in the sidebar header: it must only be offered while an
 * NLP server is connected, not when the backend sends its example (fallback) skills.
 *
 * Runs the computed properties of the real Annotator script with the real service store; its imports are
 * replaced by stubs.
 *
 * Run from `frontend`: npm run test:unit
 */
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {createStore} from 'vuex'
import service from '../../src/store/modules/service.js'

/**
 * Evaluates the script of a component and returns its computed properties; every import is an empty stub.
 * @param {string} path Path of the component below src.
 * @returns {Object}
 */
function loadComputed(path) {
    const source = readFileSync(new URL(`../../src/${path}`, import.meta.url), 'utf8')
    const script = source.match(/<script>([\s\S]*?)<\/script>/)[1]
    const importPattern = /^import\s+([^'"]*?)\s+from\s+['"][^'"]+['"];?[ \t]*$/gm
    const names = [...script.matchAll(importPattern)]
        .flatMap(([, clause]) => clause.replace(/[{}]/g, '').split(',').map(name => name.trim().split(/\s+as\s+/).at(-1)).filter(Boolean))
    const body = script.replace(importPattern, '').replace(/export default/, 'return')
    return new Function(...names, body)(...names.map(() => () => ({}))).computed
}

const computed = loadComputed('components/annotator/Annotator.vue')

/**
 * Tells whether the sidebar header offers the NLP button.
 * @param {string} enabled Value of the setting service.nlp.enabled.
 * @param {...Array<Object>} skillUpdates Skill lists the server sent, in order.
 * @returns {boolean}
 */
function hasNlpButton(enabled, ...skillUpdates) {
    const store = createStore({
        modules: {
            service: {...service, state: () => ({services: {}, serviceStatus: {}})},
            settings: {
                namespaced: true,
                getters: {getValue: () => key => key === 'service.nlp.enabled' ? enabled : undefined},
            },
        },
    })
    for (const data of skillUpdates) {
        store.commit('service/SOCKET_serviceRefresh', {service: 'NLPService', type: 'skillUpdate', data})
    }
    const annotator = {$store: store, $t: key => key, studySessionId: null, numStudyComments: 0}
    for (const name of ['nlpActive', 'nlpEnabled', 'nlpConnected', 'sidebarButtons']) {
        if (computed[name]) Object.defineProperty(annotator, name, {get: computed[name]})
    }
    return annotator.sidebarButtons.some(button => button.id === 'toggle-nlp')
}

const serverSkill = {name: 'sentiment_classification', nodes: 1, config: {}}
const fallbackSkill = {name: 'summarization', nodes: 1, config: {}, fallback: true}

test('the NLP button is hidden before the skills arrive and without any skill', () => {
    assert.equal(hasNlpButton('true'), false)
    assert.equal(hasNlpButton('true', []), false)
})

test('the NLP button is hidden when only fallback skills exist', () => {
    assert.equal(hasNlpButton('true', [fallbackSkill]), false)
})

test('the NLP button is shown once the NLP server offers a skill, and hidden when it is lost', () => {
    assert.equal(hasNlpButton('true', [fallbackSkill], [serverSkill]), true)
    assert.equal(hasNlpButton('true', [serverSkill, fallbackSkill]), true)
    assert.equal(hasNlpButton('true', [serverSkill], [fallbackSkill]), false)
})

test('the NLP button is hidden while NLP is turned off', () => {
    assert.equal(hasNlpButton('false', [serverSkill]), false)
})

for (const [name, path, property, props] of [
    ['the summarize action', 'basic/service/NLPService.vue', 'nlpAvailable', {skill: 'the_skill'}],
    ['the sentiment of a comment', 'components/annotator/sidebar/card/CommentBody.vue', 'nlp_active', {}],
]) {
    test(`${name} uses a skill of the NLP server, but not a fallback skill`, () => {
        const isActive = skills => {
            const component = {
                ...props,
                $store: {getters: {'settings/getValue': () => 'true', 'service/get': () => skills}},
            }
            for (const [key, getter] of Object.entries(loadComputed(path))) {
                if (!(key in component)) Object.defineProperty(component, key, {get: getter})
            }
            return Boolean(component[property])
        }
        const skillName = props.skill ?? 'sentiment_classification'
        assert.equal(isActive(null), false)
        assert.equal(isActive({[skillName]: {name: skillName, fallback: true}}), false)
        assert.equal(isActive({[skillName]: {name: skillName}}), true)
    })
}
