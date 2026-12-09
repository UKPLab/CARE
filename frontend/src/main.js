/**
 * This is the main entry point to start the Vue app.
 * @author: Dennis Zyska
 */
import * as Vue from 'vue'
import App from './App.vue'
import SocketIO from 'socket.io-client';
import VueSocketIO from 'vue-3-socket.io';
import store from "./store";
import router from './router';

const app = Vue.createApp({
    render: () => Vue.h(App)
});


// i18n instance lives in its own module to avoid circular imports (utils.js / App.vue → main.js)
import { i18n } from '@/i18n.js'

export { i18n };

app.use(i18n);

// activate devtools in development mode
 
if (process.env.NODE_ENV !== 'production') {
    app.config.devtools = true;
}

// Performance tier (high / medium / low) for weak machines: sets <html data-perf> before the
// first paint, then re-measures every 30 s. Components read it as `this.$perf.tier`.
import { perf, startPerformanceMonitor } from '@/assets/performanceMonitor.js';

startPerformanceMonitor();
app.config.globalProperties.$perf = perf;

// Translated "Loading..." for the CSS that replaces spinners with text on weak devices
// (global.css, Performance tiers). Re-runs when the locale changes.
Vue.watchEffect(() => {
    document.documentElement.style.setProperty(
        '--care-loading-label',
        JSON.stringify(i18n.global.t('common.loading'))
    );
});

// Bootstrap
import 'bootstrap/dist/css/bootstrap.css'
// import 'bootstrap/dist/js/bootstrap.bundle.js'
import 'bootstrap-vue-3/dist/bootstrap-vue-3.css'
import "bootstrap-icons/font/bootstrap-icons.css";
import "quill/dist/quill.snow.css";
// App-wide fonts, chosen in tokens.css. Self-hosted by Vite (no font CDN), SIL Open Font License 1.1.
// Import them only here, not in components.
import "@fontsource-variable/inter/opsz.css";
import "@fontsource-variable/jetbrains-mono/wght.css";
// CARE styles: design tokens first, then the global rules built on them. Both after Bootstrap.
import './assets/styles/tokens.css';
import './assets/styles/global.css';
import BootstrapVue3 from "bootstrap-vue-3";

app.use(BootstrapVue3);

// VNetworkGraph
import VNetworkGraph from 'v-network-graph';
import 'v-network-graph/lib/style.css';
app.use(VNetworkGraph);

// Socket IO
// https://www.npmjs.com/package/vue-3-socket.io
// Server URL for hot reload
import getServerURL from '@/assets/serverUrl.js';

/**
 * Adds the browser time to every "stats" event at the moment it is emitted, so the time stays
 * correct even if the event waits in the socket buffer during a reconnect.
 * @param {Object} socket The socket.io client
 * @returns {Object} The same socket
 */
function withStatsClientTime(socket) {
    const emit = socket.emit.bind(socket);
    socket.emit = (event, payload, ...rest) => {
        if (event === "stats" && payload) {
            payload = {...payload, data: {...payload.data, clientTimestamp: Date.now()}};
        }
        return emit(event, payload, ...rest);
    };
    return socket;
}

// Socket debug logging is opt-in (localStorage "care.debugSocket" = "1"). It used to be on for
// every dev build and console.info'd every socket message with its full payload: with DevTools
// open that formatting (and the payloads kept alive by the console) dominates a profile.
let socketDebug;
try {
    socketDebug = process.env.NODE_ENV !== 'production' && localStorage.getItem('care.debugSocket') === '1';
} catch (_error) {
    // Storage blocked (private mode, sandboxed frame): no socket debug logging
    socketDebug = false;
}

const socketConnection = withStatsClientTime(SocketIO(getServerURL(),
    {
        path: '',
        withCredentials: true,
        reconnect: !0,
        autoConnect: false
    }));

const socketio = new VueSocketIO({
    debug: socketDebug,
    connection: socketConnection,
    vuex: {
        store,
        actionPrefix: 'SOCKET_',
        mutationPrefix: 'SOCKET_'
    }
});

app.use(socketio);

//EventBus
import mitt from 'mitt';

const eventBus = mitt()
app.config.globalProperties.eventBus = eventBus;
app.config.unwrapInjectedRef = true;

app.use(router);
app.use(store);

//Add Auto emits for sockets on mounted
import subscribeTable from "@/plugins/subscribeTable";

app.use(subscribeTable);

// Expose `this.$ai` to every component for AI / LLM requests via ack callbacks
import ai from "@/plugins/ai";

app.use(ai);

// Styled popup for every native <select> (the browser popup cannot be styled)
import selectEnhancer from "@/plugins/selectEnhancer";

app.use(selectEnhancer);

// Recent sanitized diagnostics attached to problem reports
import { installDiagnostics } from "@/assets/diagnostics.js";

installDiagnostics(app, socketConnection, router);

router.isReady().then(() => app.mount('#app'));
