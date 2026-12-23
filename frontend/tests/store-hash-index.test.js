/**
 * getByHash of the store tables: the hash index is updated by the Refresh mutation instead of
 * being rebuilt from every row, and stays reactive for components.
 *
 * Run from `frontend`: npm run test:unit
 */
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {computed} from 'vue'
import {createStore} from 'vuex'
import {createTables} from '../src/store/utils.js'

function makeStore() {
    const store = createStore({})
    createTables(store, [{name: 'study'}, {name: 'tag'}])
    return store
}

const refresh = (store, rows, table = 'study') => store.commit(`table/${table}/SOCKET_${table}Refresh`, rows)
const byHash = (store, hash, table = 'study') => store.getters[`table/${table}/getByHash`](hash)

test('finds rows by hash after small and bulk refreshes', () => {
    const store = makeStore()
    refresh(store, [{id: 1, hash: 'a'}, {id: 2, hash: 'b'}])
    assert.equal(byHash(store, 'a').id, 1)
    assert.equal(byHash(store, 'missing'), undefined)

    const bulk = Array.from({length: 500}, (_, i) => ({id: 100 + i, hash: `h${i}`}))
    refresh(store, bulk)
    assert.equal(byHash(store, 'h499').id, 599)
    assert.equal(byHash(store, 'b').id, 2)
})

test('follows hash changes, deletions and rows without a hash', () => {
    const store = makeStore()
    refresh(store, [{id: 1, hash: 'a'}, {id: 2, hash: 'b'}])
    assert.equal(byHash(store, 'a').id, 1) // builds the index

    refresh(store, [{id: 1, hash: 'a2'}])
    assert.equal(byHash(store, 'a'), undefined)
    assert.equal(byHash(store, 'a2').id, 1)

    refresh(store, [{id: 2, deleted: true}])
    assert.equal(byHash(store, 'b'), undefined)

    // A partial update without the hash field keeps the merged row's hash
    refresh(store, [{id: 1, name: 'x'}])
    assert.equal(byHash(store, 'a2').name, 'x')

    // Rows of the tag table are kept when deleted, and so is their hash
    refresh(store, [{id: 5, hash: 't'}], 'tag')
    assert.equal(byHash(store, 't', 'tag').id, 5)
    refresh(store, [{id: 5, deleted: true}], 'tag')
    assert.equal(byHash(store, 't', 'tag').id, 5)
})

test('first match wins, as before', () => {
    const store = makeStore()
    refresh(store, [{id: 3, hash: 'dup'}, {id: 1, hash: 'dup'}])
    assert.equal(byHash(store, 'dup').id, 1)
})

test('a computed using getByHash updates when the row arrives or changes', () => {
    const store = makeStore()
    refresh(store, [{id: 1, hash: 'a'}])
    const study = computed(() => byHash(store, 'wanted'))
    assert.equal(study.value, undefined)

    refresh(store, [{id: 7, hash: 'wanted', name: 'first'}])
    assert.equal(study.value?.name, 'first')

    refresh(store, [{id: 7, name: 'second'}])
    assert.equal(study.value?.name, 'second')
})

test('a re-registered table starts with a fresh index', () => {
    const store = makeStore()
    refresh(store, [{id: 1, hash: 'a'}])
    assert.equal(byHash(store, 'a').id, 1)
    createTables(store, [{name: 'study'}])
    assert.equal(byHash(store, 'a'), undefined)
    refresh(store, [{id: 2, hash: 'a'}])
    assert.equal(byHash(store, 'a').id, 2)
})
