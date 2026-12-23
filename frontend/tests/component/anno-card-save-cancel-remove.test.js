/**
 * Regression tests for saving, cancelling and deleting an annotation card (#69).
 *
 * The server saves an annotation together with its main comment, so the card sends only the comment on save,
 * and cancel/remove must work while the annotation has not reached the store yet.
 * Runs the methods of the real AnnoCard script on a plain object; its imports are replaced by stubs.
 *
 * Run from `frontend`: npm run test:unit
 */
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'

/**
 * Evaluates the script of AnnoCard.vue and returns its options object.
 * @returns {Object} The component options; every import is an empty stub.
 */
function loadAnnoCardOptions() {
    const source = readFileSync(new URL('../../src/components/annotator/sidebar/card/AnnoCard.vue', import.meta.url), 'utf8')
    const script = source.match(/<script>([\s\S]*?)<\/script>/)[1]
    const importPattern = /^import\s+([^'"]*?)\s+from\s+['"][^'"]+['"];?[ \t]*$/gm
    const names = [...script.matchAll(importPattern)]
        .flatMap(([, clause]) => clause.replace(/[{}]/g, '').split(',').map(name => name.trim()).filter(Boolean))
    const body = script.replace(importPattern, '').replace(/export default/, 'return')
    return new Function(...names, body)(...names.map(() => () => ''))
}

const {methods} = loadAnnoCardOptions()

/**
 * Builds a card with a recording socket and main comment, in the state the given computed values describe.
 * @param {Object} computed Values of the card's computed properties, e.g. annotationId, annotation and comment.
 * @param {boolean} [hasText] Whether the main comment's text is accepted; false for an empty reply or note.
 * @returns {{card: Object, socketEvents: Array, mainCommentCalls: string[]}} The card and what it sent.
 */
function createCard(computed, hasText = true) {
    const socketEvents = []
    const mainCommentCalls = []
    const card = {
        documentId: 1,
        edit_mode: 'edit',
        ...computed,
        $socket: {emit: (event, data) => socketEvents.push([event, data])},
        $refs: {
            main_comment: {
                acceptText: () => hasText,
                save: () => mainCommentCalls.push('save'),
                cancel: () => mainCommentCalls.push('cancel'),
                remove: () => mainCommentCalls.push('remove'),
            },
            collab: {removeCollab: () => {}},
        },
        $t: key => key,
        eventBus: {emit: () => {}},
    }
    for (const [name, method] of Object.entries(methods)) card[name] = method.bind(card)
    return {card, socketEvents, mainCommentCalls}
}

test('save sends only the main comment; the server saves the annotation with it', () => {
    const {card, socketEvents, mainCommentCalls} = createCard({
        annotationId: 10,
        annotation: {id: 10, draft: true, tagId: 1},
        comment: {id: 20, draft: true},
    })

    card.save()

    assert.deepEqual(mainCommentCalls, ['save'])
    assert.deepEqual(socketEvents, [])
})

test('save with empty required text sends nothing and keeps the card in edit mode', () => {
    const {card, socketEvents, mainCommentCalls} = createCard({annotationId: null, annotation: undefined, comment: {id: 22, draft: true}}, false)
    let collabRemoved = false
    card.$refs.collab.removeCollab = () => { collabRemoved = true }

    card.save()

    assert.deepEqual(mainCommentCalls, [])
    assert.deepEqual(socketEvents, [])
    assert.equal(collabRemoved, false)
})

test('cancel on a draft card deletes its annotation before the annotation has loaded', () => {
    const {card, socketEvents} = createCard({annotationId: 10, annotation: undefined, comment: {id: 20, draft: true}})

    card.cancel()

    assert.deepEqual(socketEvents, [['annotationUpdate', {annotationId: 10, deleted: true}]])
    assert.equal(card.edit_mode, null)
})

test('cancel on a saved card fetches it again instead of deleting it, even if the stored annotation is still a draft', () => {
    const {card, socketEvents} = createCard({
        annotationId: 10,
        annotation: {id: 10, draft: true},
        comment: {id: 20, draft: false},
    })

    card.cancel()

    assert.deepEqual(socketEvents, [['annotationGet', {annotationId: 10, documentId: 1}]])
})

test('remove deletes the annotation before the annotation has loaded', () => {
    const {card, socketEvents} = createCard({annotationId: 10, annotation: undefined, comment: {id: 20, draft: false}})

    card.remove()

    assert.deepEqual(socketEvents, [['annotationUpdate', {annotationId: 10, deleted: true}]])
})

test('remove on a document note deletes only its comment', () => {
    const {card, socketEvents, mainCommentCalls} = createCard({annotationId: null, annotation: undefined, comment: {id: 22}})

    card.remove()

    assert.deepEqual(mainCommentCalls, ['remove'])
    assert.deepEqual(socketEvents, [])
})
