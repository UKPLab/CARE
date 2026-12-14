import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {afterEach, test} from 'node:test';
import {Window} from 'happy-dom';
import SocketIO from 'socket.io-client';

const window = new Window();
Object.assign(globalThis, {
    window, document: window.document, Element: window.Element,
    HTMLElement: window.HTMLElement, SVGElement: window.SVGElement,
    Node: window.Node, history: window.history,
});
const {createApp, compile, h, nextTick} = await import('vue');
const VueRouter = await import('vue-router');
const cleanups = [];
afterEach(() => cleanups.splice(0).forEach(cleanup => cleanup()));

/**
 * Load real component options while replacing unrelated imports.
 * @param {string} path Component path relative to src.
 * @param {Object} [stubs={}] Dependencies supplied by the test.
 * @returns {Object} Component options.
 */
function loadOptions(path, stubs = {}) {
    const source = readFileSync(new URL('../../src/' + path, import.meta.url), 'utf8');
    const script = source.match(/<script>([\s\S]*?)<\/script>/)[1];
    const imports = /^import\s+([^'";]+?)\s+from\s+['"][^'"]+['"];?$/gm;
    const names = [], values = [];
    for (const [, clause] of script.matchAll(imports)) {
        for (const name of clause.replace(/[{}]/g, '').split(',').map(s => s.trim()).filter(Boolean)) {
            names.push(name);
            values.push(stubs[name] ?? {render: () => null, methods: {open() {}, close() {this.closed = true;}}});
        }
    }
    return new Function(...names, script.replace(imports, '').replace('export default', 'return'))(...values);
}

/**
 * Mount the login page with controllable authentication responses.
 * @param {Object} [options={}] Socket factory and server URL overrides.
 * @returns {Object} Mounted component and test controls.
 */
function mountLogin({socketFactory, serverURL = 'http://localhost:3000'} = {}) {
    window.config = {'app.login.guest': 'true'};
    const source = readFileSync(new URL('../../src/auth/Login.vue', import.meta.url), 'utf8');
    const requests = [], socketHandlers = {};
    const socket = {
        on: (event, cb) => {socketHandlers[event] = cb;},
        connect() {this.started = true;},
        disconnect() {this.closed = true;},
    };
    const stubs = {
        axios: {post: async (...args) => {requests.push(args); return await response;}},
        getServerURL: () => serverURL,
        resolveApiMessage: data => data.message,
        SocketIO: socketFactory ?? (() => socket),
    };
    let response = {status: 401, data: {message: 'Invalid credentials'}};
    const options = loadOptions('auth/Login.vue', stubs);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({...options, render: compile(source.match(/<template>([\s\S]*?)<\/template>/)[1])});
    const route = {name: 'login', query: {redirectedFrom: '/document/example'}};
    Object.assign(app.config.globalProperties, {
        $t: key => key, $route: route,
        $router: {replace() {}, push() {}, go() {}}, eventBus: {emit() {}},
    });
    const vm = app.mount(host);
    cleanups.push(() => {app.unmount(); host.remove();});
    return {vm, host, requests, socket, socketHandlers, respond: value => {response = value;}};
}

test('a new invalid submission clears the previous authentication error', async () => {
    const {vm, host} = mountLogin();
    vm.formData = {username: 'unverified', password: 'password'};
    await vm.checkForm();
    assert.equal(vm.showError, true);
    vm.formData = {username: 'other', password: ''};
    await vm.checkForm();
    await nextTick();
    assert.equal(vm.showError, false);
    assert.equal(vm.errorMessage, '');
    assert.equal(host.querySelector('.text-danger'), null);
});

test('an unverified-email error clears while the next account is authenticating', async () => {
    const {vm, respond} = mountLogin();
    respond({status: 401, data: {emailNotVerified: true, email: 'unverified@example.com', message: 'Verify email'}});
    vm.formData = {username: 'unverified', password: 'password'};
    await vm.checkForm();
    assert.equal(vm.errorMessage, 'Verify email');
    let finish;
    respond(new Promise(resolve => {finish = resolve;}));
    vm.formData.username = 'other';
    const attempt = vm.checkForm();
    assert.equal(vm.showError, false);
    assert.equal(vm.$refs.emailVerificationModal.closed, true);
    assert.equal(vm.isSubmitting, true);
    finish({status: 401, data: {message: 'Invalid credentials'}});
    await attempt;
    assert.equal(vm.errorMessage, 'Invalid credentials');
    assert.equal(vm.isSubmitting, false);
});

test('guest login uses its own endpoint without sending a password', async () => {
    const {vm, requests, respond} = mountLogin();
    respond({status: 200, data: {user: {id: 2}}});
    await vm.login_guest();
    assert.equal(requests[0][0], 'http://localhost:3000/auth/login/guest');
    assert.deepEqual(requests[0][1], {redirectedFrom: '/document/example'});
});

test('guest availability updates the rendered button and disconnects on unmount', async () => {
    const {host, socketHandlers, socket} = mountLogin();
    assert.equal(typeof socketHandlers.guestLogin, 'function');
    socketHandlers.guestLogin(false);
    await nextTick();
    assert.equal(host.textContent.includes('auth.loginAsGuest'), false);
    socketHandlers.guestLogin(true);
    await nextTick();
    assert.equal(host.textContent.includes('auth.loginAsGuest'), true);
    cleanups.pop()();
    assert.equal(socket.closed, true);
});

test('login options connect through the application manager with autoConnect disabled', () => {
    const serverURL = 'http://localhost:39080';
    const application = SocketIO(serverURL, {path: '', withCredentials: true, autoConnect: false});
    cleanups.push(() => application.disconnect());
    // Keep the real manager and namespace lifecycle; only prevent a network connection.
    application.io.open = () => application.io;
    const {vm} = mountLogin({socketFactory: SocketIO, serverURL});

    assert.equal(vm.loginOptionsSocket.io, application.io);
    assert.equal(vm.loginOptionsSocket.io._autoConnect, false);
    assert.equal(vm.loginOptionsSocket.active, true);
    assert.equal(application.active, false);
});

test('a guest two-factor challenge keeps the login incomplete', async () => {
    const {vm, respond} = mountLogin();
    const destinations = [];
    vm.$router.push = destination => destinations.push(destination);
    vm.$router.go = () => assert.fail('2FA must complete before reloading');
    respond({status: 200, data: {requiresTwoFactor: true, method: 'totp'}});
    await vm.login_guest();
    assert.equal(destinations[0].name, '2fa-verify-totp');
    assert.equal(vm.isSubmitting, false);
});

test('clearing verification feedback does not queue a hide on an unopened modal', () => {
    const options = loadOptions('auth/EmailVerificationModal.vue');
    const modal = {isShown: false, pendingTransition: null, close: () => assert.fail('An unopened modal must stay usable')};
    const context = {$refs: {emailVerificationModal: modal}};
    options.methods.close.call(context);
    let closed = 0;
    modal.close = () => closed++;
    modal.pendingTransition = 'show';
    options.methods.close.call(context);
    modal.pendingTransition = null;
    modal.isShown = true;
    options.methods.close.call(context);
    assert.equal(closed, 2);
});

test('leaving protected routes clears user and settings and disconnects the application socket', async () => {
    let activityCleared = false, diagnosticsCleared = false;
    const options = loadOptions('App.vue', {
        clearActivity: () => {activityCleared = true;},
        clearDiagnostics: () => {diagnosticsCleared = true;},
    });
    const auth = (await import('../../src/store/modules/auth.js')).default;
    const state = {user: {id: 1, acceptStats: true}};
    let settingsReset = false, disconnected = false;
    const vm = {
        $store: {commit: (mutation, value) => {
            if (mutation === 'auth/SET_USER') auth.mutations.SET_USER(state, value);
            if (mutation === 'settings/resetSettings') settingsReset = true;
        }},
        $socket: {disconnect: () => {disconnected = true;}},
        connect() {},
    };
    vm.resetAppLoadState = options.methods.resetAppLoadState.bind(vm);
    options.watch['$route.meta.requireAuth'].call(vm, false, true);
    assert.equal(state.user, null);
    assert.equal(settingsReset, true);
    assert.equal(disconnected, true);
    assert.equal(activityCleared, true);
    assert.equal(diagnosticsCleared, true);
    assert.equal(Object.values(vm.loaded).some(Boolean), false);
});

test('intentional logout does not report a connection failure', () => {
    const options = loadOptions('App.vue');
    const vm = {disconnected: false};
    options.sockets.disconnect.call(vm, 'io client disconnect');
    assert.equal(vm.disconnected, false);
});

test('real connection failures remain visible in protected areas and clear on reconnect', () => {
    const options = loadOptions('App.vue');
    const vm = {disconnected: false, appLoaded: true};
    options.sockets.disconnect.call(vm, 'transport close');
    assert.equal(vm.disconnected, true);
    options.sockets.connect.call(vm);
    assert.equal(vm.disconnected, false);
});

test('the login page never displays the authenticated connection warning', async () => {
    const source = readFileSync(new URL('../../src/App.vue', import.meta.url), 'utf8');
    const template = source.match(/<template>([\s\S]*?)<\/template>/)[1];
    const options = loadOptions('App.vue');
    const route = VueRouter.createRouter({
        history: VueRouter.createMemoryHistory(),
        routes: [
            {path: '/dashboard', component: {render: () => null}, meta: {requireAuth: true}},
            {path: '/login', component: {render: () => null}, meta: {requireAuth: false}},
        ],
    });
    const leaf = {render: () => null};
    const app = createApp({
        data: () => ({disconnected: true, appLoaded: false, hideTopbar: false, appLoadText: ''}),
        computed: {requireAuth: options.computed.requireAuth},
        components: {
            ConnectionStatus: {
                props: ['disconnected'],
                render() {return this.disconnected ? h('div', {'data-connection-error': ''}, 'Connection error') : null;},
            },
            TopBar: leaf, ApplicationLoading: leaf, PostLoginPrompts: leaf,
            ProblemReportLauncher: leaf, Toast: leaf,
        },
        render: compile(template),
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    await route.push('/dashboard');
    app.use(route);
    app.mount(host);
    cleanups.push(() => {app.unmount(); host.remove();});
    assert.ok(host.querySelector('[data-connection-error]'));
    await route.push('/login');
    await nextTick();
    assert.equal(Boolean(host.querySelector('[data-connection-error]')), false);
});

/**
 * Use real navigation guards with memory history and an injected session check.
 * @param {Function} check Fetch-compatible authentication check.
 * @returns {Object} Router instance.
 */
function createRouter(check) {
    const source = readFileSync(new URL('../../src/router.js', import.meta.url), 'utf8')
        .replace(/^import .*$/gm, '').replace('export default router;', 'return router;');
    return new Function('VueRouter', 'getServerURL', 'fetch', 'window', source)({
        ...VueRouter,
        createWebHistory: VueRouter.createMemoryHistory,
        createRouter: options => VueRouter.createRouter({
            ...options, routes: options.routes.map(route => ({...route, component: {render: () => h('div')}})),
        }),
    }, () => '', check, window);
}

test('back navigation after logout redirects to login with the intended destination', async () => {
    let user = {id: 1};
    const router = createRouter(async () => ({ok: true, json: async () => ({user, wizardCompleted: true})}));
    await router.push('/dashboard');
    await router.push('/document/example');
    user = null;
    await router.replace('/login');
    const navigation = new Promise(resolve => {
        const remove = router.afterEach(() => {remove(); resolve();});
    });
    router.back();
    await navigation;
    assert.equal(router.currentRoute.value.name, 'login');
    assert.equal(router.currentRoute.value.query.redirectedFrom, '/dashboard');
});

test('protected navigation cannot enter a loading screen when the session check fails', async () => {
    for (const check of [async () => ({ok: false}), async () => {throw new Error('Offline');}]) {
        const router = createRouter(check);
        await router.push('/document/example');
        assert.equal(router.currentRoute.value.name, 'login');
        assert.equal(router.currentRoute.value.query.redirectedFrom, '/document/example');
    }
});
