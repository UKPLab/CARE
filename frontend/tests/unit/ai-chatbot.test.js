/**
 * Tests for the access rules and the simulated replies of the AI Chatbot (#613).
 *
 * Every question takes the same path through `buildReply`, so the rights are checked for typed
 * questions exactly as for suggested ones.
 *
 * Run from `frontend`: npm run test:unit
 */
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createGetters, messages, translate, UPLOAD_RIGHT, viewRight} from '../component/support/chatbotHarness.js'

const {accessibleTopics, findAccessiblePage} = await import('../../src/assets/aiChatbot.js')
const {buildReply, requestChatbotReply} = await import('../../src/assets/aiChatbotMock.js')

const t = translate('en')
const texts = messages.en.aiChatbot
const ALL_VIEW_RIGHTS = ['documents', 'studies', 'configurations', 'ai_models', 'users'].map(viewRight)
const ask = (question, access, locale = 'en') => buildReply(question, {t: translate(locale), getters: createGetters({rights: [], ...access})})
const paths = reply => reply.actions.map(({path}) => path)

test('a page is accessible only with its view right, the admin rule and the right of the action', () => {
    const find = (access, requirement) => findAccessiblePage(createGetters({rights: [], ...access}), requirement)?.path ?? null
    assert.equal(find({rights: [viewRight('studies')]}, {path: 'studies'}), 'studies')
    assert.equal(find({}, {path: 'studies'}), null, 'no view right')
    assert.equal(find({admin: true}, {path: 'unknown'}), null, 'page does not exist')
    assert.equal(find({rights: ALL_VIEW_RIGHTS}, {path: 'users'}), null, 'admin page')
    assert.equal(find({admin: true}, {path: 'users'}), 'users')
    assert.equal(find({rights: ALL_VIEW_RIGHTS}, {path: 'configurations', admin: true}), null, 'admin action')
    assert.equal(find({rights: [viewRight('documents')]}, {path: 'documents', right: UPLOAD_RIGHT}), null, 'no action right')
    assert.equal(find({rights: [UPLOAD_RIGHT]}, {path: 'documents', right: UPLOAD_RIGHT}), null, 'action right only')
    assert.equal(find({rights: [viewRight('documents'), UPLOAD_RIGHT]}, {path: 'documents', right: UPLOAD_RIGHT}), 'documents')
    assert.equal(findAccessiblePage({'auth/checkRight': () => true}, {path: 'studies'}), null, 'navigation not loaded')
})

test('suggested topics follow the rights of the user', () => {
    const topics = access => accessibleTopics(createGetters({rights: [], ...access})).map(({id}) => id)
    assert.deepEqual(topics({admin: true}), ['createStudy', 'manageAssessments', 'uploadDocument', 'configureModel'])
    assert.deepEqual(topics({rights: [viewRight('documents')]}), [], 'viewing documents is not enough to upload')
    assert.deepEqual(topics({rights: [viewRight('studies')]}), ['createStudy', 'manageAssessments'])
    assert.deepEqual(topics({}), [])
})

test('typed questions without access get no steps and no page', () => {
    const questions = ['how can i create a new study', 'where are the assessments', 'I want to upload a PDF', 'set up an AI model']
    for (const question of questions) {
        assert.deepEqual(ask(question, {}), {content: texts.replies.noAccess, actions: []}, question)
        assert.notEqual(ask(question, {admin: true}).actions.length, 0, question)
    }
    const viewOnly = {rights: [viewRight('documents')]}
    assert.deepEqual(ask('I want to upload a PDF', viewOnly), {content: texts.replies.noAccess, actions: []})
})

test('assessment files are explained to administrators only, as the server requires', () => {
    const user = ask('where are the assessments', {rights: ALL_VIEW_RIGHTS})
    assert.deepEqual(paths(user), ['studies'])
    assert.ok(!user.content.includes('Configurations'))

    const admin = ask('where are the assessments', {admin: true})
    assert.deepEqual(paths(admin), ['studies', 'configurations'])
    assert.ok(admin.content.includes('Configurations'))
})

test('an unknown question lists only questions the user may ask', () => {
    const reply = ask('What is the weather?', {rights: [viewRight('studies')]})
    assert.ok(reply.content.startsWith(texts.replies.unknown))
    assert.ok(reply.content.includes(texts.questions.createStudy))
    assert.ok(!reply.content.includes(texts.questions.configureModel))
    assert.ok(!reply.content.includes(texts.questions.uploadDocument))
    assert.deepEqual(reply.actions, [])
    assert.equal(ask('What is the weather?', {}).content, texts.replies.unknown)
})

test('suggested and typed questions find their topic in every language', () => {
    const expected = {createStudy: 'studies', manageAssessments: 'studies', uploadDocument: 'documents', configureModel: 'ai_models'}
    const typed = {
        en: {createStudy: 'create study', manageAssessments: 'Assessment?', uploadDocument: 'add a document', configureModel: 'connect a model'},
        de: {createStudy: 'Studie anlegen', manageAssessments: 'Wo sind Bewertungen', uploadDocument: 'Dokument hochladen', configureModel: 'KI-Modell einrichten'},
        fr: {createStudy: 'créer une étude', manageAssessments: 'les évaluations', uploadDocument: 'téléverser un fichier', configureModel: 'configurer un modèle'},
    }
    for (const [locale, questions] of Object.entries(typed)) {
        for (const [topic, path] of Object.entries(expected)) {
            for (const question of [questions[topic], messages[locale].aiChatbot.questions[topic]]) {
                const {content, actions} = ask(question, {admin: true}, locale)
                assert.equal(actions[0]?.path, path, `${locale}: ${question}`)
                assert.doesNotMatch(content, /\{\w+\}|sidebar\.|common\./, `${locale}: unresolved label in ${topic}`)
            }
        }
    }
})

test('a reply arrives in parts that add up to the final text', async () => {
    const parts = []
    const reply = await requestChatbotReply(
        {messages: [{role: 1, content: 'create a study'}], onDelta: text => parts.push(text)},
        {t, getters: createGetters({admin: true})},
    )
    assert.ok(parts.length > 1)
    assert.equal(parts.join(''), reply.content)
})

test('a cancelled reply rejects and sends no further text', async () => {
    const context = {t, getters: createGetters({admin: true})}
    const request = {messages: [{role: 1, content: 'create a study'}]}
    await assert.rejects(requestChatbotReply({...request, signal: AbortSignal.abort()}, context), {name: 'AbortError'})

    const controller = new AbortController()
    const parts = []
    await assert.rejects(requestChatbotReply({
        ...request,
        signal: controller.signal,
        onDelta: text => {
            parts.push(text)
            controller.abort()
        },
    }, context), {name: 'AbortError'})
    assert.equal(parts.length, 1)
})
