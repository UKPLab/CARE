/**
 * This plugin will emit socket events on mounted to the backend
 * to make sure we get the latest data from the backend
 *
 * Static subscriptions: `subscribeTable: ["table", {table, filter, inject}]` in a component.
 * A subscription without a filter loads every row the user may read: for big tables (study,
 * study_session, annotation, comment) subscribe with a filter instead, once the ids are known:
 *
 *   this.$subscribeAppData({table: "study", filter: [{key: "id", value: studyId}]})
 *   this.$subscribeAppDataByIds("study_session", sessionIds)   // only ids not subscribed yet
 *
 * Dynamic subscriptions end when the component unmounts, like the static ones.
 * Note: the server also sends the related rows of what it sends (see autoTable in the models),
 * e.g. a study_session row comes with its study, and a study row with its study steps.
 *
 * @author Dennis Zyska
 */

// Ids of dynamic subscriptions per component instance (not reactive, nothing renders them)
const dynamicSubscriptions = new WeakMap();
// Largest id list sent in one subscription
const IDS_PER_SUBSCRIPTION = 500;

function dynamicState(instance) {
    let state = dynamicSubscriptions.get(instance);
    if (!state) {
        state = {ids: [], keys: new Set(), byIds: new Map(), unmounted: false};
        dynamicSubscriptions.set(instance, state);
    }
    return state;
}

export default {
    install: (app, _options = {namespace: "table"}) => {
        /**
         * Subscribes to the rows of a table matching a filter, until the component unmounts.
         * The same subscription twice from one component is sent once.
         * @param {Object} spec {table, filter, inject} as for subscribeAppData
         * @returns {Promise<boolean>} true once the server has sent the data
         */
        app.config.globalProperties.$subscribeAppData = function (spec) {
            const state = dynamicState(this.$);
            const key = JSON.stringify(spec);
            if (state.unmounted || state.keys.has(key)) {
                return Promise.resolve(true);
            }
            state.keys.add(key);
            return new Promise((resolve) => {
                this.$socket.timeout(30000).emit("subscribeAppData", spec, (err, result) => {
                    if (err || !result?.success) {
                        state.keys.delete(key);
                        resolve(false);
                        return;
                    }
                    if (state.unmounted) {
                        this.$socket.emit("unsubscribeAppData", result.data);
                    } else {
                        state.ids.push(result.data);
                    }
                    resolve(true);
                });
            });
        };

        /**
         * Subscribes to the rows of a table with the given values of a column (default: id),
         * only for the values this component has not subscribed to yet.
         * @param {string} table
         * @param {Array<number>} values
         * @param {string} [column="id"]
         * @returns {Promise<boolean>}
         */
        app.config.globalProperties.$subscribeAppDataByIds = function (table, values, column = "id") {
            const state = dynamicState(this.$);
            const mapKey = `${table}.${column}`;
            if (!state.byIds.has(mapKey)) {
                state.byIds.set(mapKey, new Set());
            }
            const done = state.byIds.get(mapKey);
            const fresh = [...new Set(values)].filter((v) => v !== null && v !== undefined && !done.has(v));
            if (fresh.length === 0) {
                return Promise.resolve(true);
            }
            fresh.forEach((v) => done.add(v));
            const requests = [];
            for (let i = 0; i < fresh.length; i += IDS_PER_SUBSCRIPTION) {
                const chunk = fresh.slice(i, i + IDS_PER_SUBSCRIPTION);
                requests.push(this.$subscribeAppData({table, filter: [{key: column, values: chunk}]}));
            }
            return Promise.all(requests).then((results) => results.every(Boolean));
        };

        app.mixin({
            // Only components that subscribe get the reactive list. This mixin is global, so a
            // plain data() here added a reactive object + array to every component instance.
            // subscriptionsPending counts subscriptions the server has not answered yet. The server
            // sends the table data before it answers, so 0 means "the data is in the store".
            // BasicTable reads it to show a loader instead of "Nothing here yet" meanwhile.
            data() {
                const tables = this.$options.subscribeTable;
                return tables ? {subscriptionIds: [], subscriptionsPending: tables.length} : {};
            },
            mounted() {
                if (this.$options.subscribeTable) {
                    if (this.$options.subscribeTable.length > 0) {
                        this.$options.subscribeTable.forEach((table) => {
                            if (typeof table !== "object") {
                                table = {table: table};
                            }
                            // timeout(): a lost answer must not leave the page "loading" forever.
                            this.$socket.timeout(30000).emit("subscribeAppData", table, (err, result) => {
                                this.$data.subscriptionsPending = Math.max(0, this.$data.subscriptionsPending - 1);
                                if (!err && result?.success) {
                                    this.$data.subscriptionIds.push(result.data);
                                }
                            });
                        });
                    }
                }
            },
            unmounted() {
                if (this.$data.subscriptionIds && this.$data.subscriptionIds.length > 0) {
                    this.$data.subscriptionIds.forEach((id) => {
                        this.$socket.emit("unsubscribeAppData", id, (result) => {
                            if (!result?.success) {
                                console.warn("unsubscribeAppData failed", { id, result });
                            }
                        });
                    });
                    this.$data.subscriptionIds = [];
                }
                const dynamic = dynamicSubscriptions.get(this.$);
                if (dynamic) {
                    dynamic.unmounted = true;
                    dynamic.ids.forEach((id) => this.$socket.emit("unsubscribeAppData", id));
                    dynamic.ids = [];
                }
            }
        })

    }
}
