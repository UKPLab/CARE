/**
 * Dynamic, filtered subscriptions of the subscribeTable plugin ($subscribeAppData, $subscribeAppDataByIds):
 * each filter is sent once per component, only new ids are subscribed, and everything is unsubscribed
 * when the component unmounts.
 *
 * Run from `frontend`: npm run test:unit
 */
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {Window} from 'happy-dom'

const window = new Window()
Object.assign(globalThis, {
    window,
    document: window.document,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    SVGElement: window.SVGElement,
    Node: window.Node,
})

const {createApp, h} = await import('vue')
const {default: subscribeTable} = await import('../src/plugins/subscribeTable.js')

function fakeSocket() {
    const sent = []
    let next = 1
    const emit = (event, payload, callback) => {
        sent.push({event, payload})
        if (event === 'subscribeAppData') callback?.(null, {success: true, data: `sub${next++}`})
    }
    return {sent, emit, timeout: () => ({emit})}
}

function mount() {
    const socket = fakeSocket()
    let vm
    const app = createApp({
        mounted() {
            vm = this
        },
        render: () => h('div'),
    })
    app.config.globalProperties.$socket = socket
    app.use(subscribeTable)
    app.mount(document.createElement('div'))
    return {app, socket, vm}
}

test('sends each filter once and only new ids', async () => {
    const {socket, vm, app} = mount()
    await vm.$subscribeAppData({table: 'study', filter: [{key: 'id', value: 1}]})
    await vm.$subscribeAppData({table: 'study', filter: [{key: 'id', value: 1}]})
    await vm.$subscribeAppDataByIds('study_session', [3, 4, 4, null])
    await vm.$subscribeAppDataByIds('study_session', [4, 5])

    const subs = socket.sent.filter((s) => s.event === 'subscribeAppData').map((s) => s.payload)
    assert.deepEqual(subs, [
        {table: 'study', filter: [{key: 'id', value: 1}]},
        {table: 'study_session', filter: [{key: 'id', values: [3, 4]}]},
        {table: 'study_session', filter: [{key: 'id', values: [5]}]},
    ])

    app.unmount()
    const unsubscribed = socket.sent.filter((s) => s.event === 'unsubscribeAppData').map((s) => s.payload)
    assert.deepEqual(unsubscribed.sort(), ['sub1', 'sub2', 'sub3'])
})
