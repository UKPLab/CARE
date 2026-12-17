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
import './assets/styles/global.css';

const app = Vue.createApp({
    render: () => Vue.h(App)
});


import { createI18n } from 'vue-i18n'
import i18nBundles from '@i18n/i18n-bundles.js'
import { DEFAULT_LOCALE, getInitialLocale } from '@/assets/locale.js'

export const i18n = createI18n({
  legacy: true,
  globalInjection: true,
  locale: getInitialLocale(),
  fallbackLocale: DEFAULT_LOCALE,
  messages: i18nBundles,
  pluralizationRules: {
    fr: (choice, choicesLength) => (choicesLength === 2 && Math.abs(choice) > 1 ? 1 : 0),
  },
});

app.use(i18n);

// activate devtools in development mode
 
if (process.env.NODE_ENV !== 'production') {
    app.config.devtools = true;
}

// Bootstrap
import 'bootstrap/dist/css/bootstrap.css'
// import 'bootstrap/dist/js/bootstrap.bundle.js'
import 'bootstrap-vue-3/dist/bootstrap-vue-3.css'
import "bootstrap-icons/font/bootstrap-icons.css";
import BootstrapVue3 from "bootstrap-vue-3";
import {BToastPlugin} from 'bootstrap-vue-3'

app.use(BootstrapVue3);
app.use(BToastPlugin);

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

const socketConnection = withStatsClientTime(SocketIO(getServerURL(),
    {
        path: '',
        withCredentials: true,
        reconnect: !0,
        autoConnect: false
    }));

const socketio = new VueSocketIO({
     
    debug: (process.env.NODE_ENV !== 'production'),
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

// Recent sanitized diagnostics attached to problem reports
import { installDiagnostics } from "@/assets/diagnostics.js";

installDiagnostics(app, socketConnection, router);

router.isReady().then(() => app.mount('#app'));
