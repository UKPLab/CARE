/**
 * Component tests for DashboardTriggerLogs and TriggerLogDetailsModal (#570).
 *
 * Verifies Submission (#id), Assignment (with filter), and User ("username (<userid>)") columns,
 * soft-deleted submission resolution, search + newest-first default ordering, and the View details
 * BasicDetails modal across all queue statuses.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, describe, it } from "node:test";
import { Window } from "happy-dom";

const window = new Window();
Object.assign(globalThis, {
  window,
  document: window.document,
  Element: window.Element,
  HTMLElement: window.HTMLElement,
  SVGElement: window.SVGElement,
  Node: window.Node,
  Event: window.Event,
  KeyboardEvent: window.KeyboardEvent,
  getComputedStyle: window.getComputedStyle.bind(window),
});

const vueRuntime = await import("vue");
const { compile, createApp, h, nextTick } = vueRuntime;
const { createI18n } = await import("vue-i18n");
const { createStore } = await import("vuex");

const MESSAGES = {
  common: JSON.parse(readFileSync(new URL("../../../utils/modules/i18n/en/common.json", import.meta.url), "utf8")),
  triggers: JSON.parse(readFileSync(new URL("../../../utils/modules/i18n/en/triggers.json", import.meta.url), "utf8")),
  errors: JSON.parse(readFileSync(new URL("../../../utils/modules/i18n/en/errors.json", import.meta.url), "utf8")),
};

function parseImportBindings(clause) {
  const entries = [];
  const braceMatch = clause.match(/\{([^}]*)\}/);
  const defaultPart = clause.replace(/\{[^}]*\}/, "").split(",").map((s) => s.trim()).find(Boolean);
  if (defaultPart && !defaultPart.startsWith("*")) {
    entries.push({ local: defaultPart, exported: "default", isNamed: false });
  }
  if (braceMatch) {
    for (const item of braceMatch[1].split(",").map((s) => s.trim()).filter(Boolean)) {
      const [exported, local = exported] = item.split(/\s+as\s+/);
      entries.push({ local, exported, isNamed: true });
    }
  }
  return entries;
}

function loadModule(relPath, stubs = {}) {
  const url = new URL(`../../src/${relPath}`, import.meta.url);
  const source = readFileSync(url, "utf8");
  const isVue = relPath.endsWith(".vue");
  const script = isVue ? source.match(/<script>([\s\S]*?)<\/script>/)[1] : source;
  const importPattern = /^import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?[ \t]*$/gm;
  const names = [];
  const values = [];

  for (const [, clause] of script.matchAll(importPattern)) {
    for (const { local } of parseImportBindings(clause)) {
      names.push(local);
      values.push(stubs[local] ?? {});
    }
  }

  const exports = [...script.matchAll(/export\s+(?:const|let|function)\s+(\w+)/g)].map((m) => m[1]);
  const body = script
    .replace(importPattern, "")
    .replace(/export default/, "const defaultExport =")
    .replace(/export (?=(?:const|let|function)\b)/g, "");
  const result = new Function(
    ...names,
    `${body}\nreturn {${exports.join(",")}${exports.length ? "," : ""} default: typeof defaultExport === "undefined" ? undefined : defaultExport};`
  )(...values);

  if (isVue && result.default) {
    const template = source.match(/<template>([\s\S]*)<\/template>/);
    if (template) {
      result.default.render = compile(template[1]);
    }
  }
  return result;
}

const { withSearch } = await import("../../src/basic/dashboard/constants.js");

function createI18nInstance() {
  return createI18n({
    legacy: true,
    locale: "en",
    fallbackLocale: "en",
    messages: { en: MESSAGES },
  });
}

function mountTriggerLogs({
  triggers = [],
  queueItems = [],
  submissions = [],
  assignments = [],
  users = [],
  socketEmit = () => {},
} = {}) {
  const i18n = createI18nInstance();
  const translateMaybeKey = (value, params = {}) =>
    typeof value === "string" && i18n.global.te(value) ? i18n.global.t(value, params) : value;
  const resolveApiMessage = (res, fallbackKey = "errors.server.unknownError") => {
    if (res?.key && i18n.global.te(res.key)) return i18n.global.t(res.key, res.params || {});
    if (res?.message && i18n.global.te(res.message)) return i18n.global.t(res.message, res.params || {});
    if (res?.message) return res.message;
    return i18n.global.t(fallbackKey);
  };
  const formatLocalizedDateTime = (value) => (value ? `DT:${value}` : "");
  const getTimeDiffString = (start, end) => `${Math.round(Math.abs(end - start) / 1000)} seconds`;

  const { dashboardRowAction, dashboardRowButton } = loadModule("basic/dashboard/actions.js", {
    resolveApiMessage,
  });
  const BasicDetails = loadModule("basic/Details.vue", { translateMaybeKey }).default;

  let capturedListProps = null;
  let modalOpen = false;
  const toasts = [];

  const DashboardListPageStub = {
    props: ["title", "columns", "data", "buttons", "tableOptions"],
    emits: ["action"],
    render() {
      capturedListProps = {
        title: this.title,
        columns: this.columns,
        data: this.data,
        buttons: this.buttons,
        tableOptions: this.tableOptions,
      };
      return h("div", { class: "list-page-stub" });
    },
  };

  const BasicModalStub = {
    props: ["name", "size"],
    methods: {
      open() {
        modalOpen = true;
      },
      close() {
        modalOpen = false;
      },
    },
    render() {
      return h("div", { class: "modal-stub" }, [
        this.$slots.title?.(),
        this.$slots.body?.(),
        this.$slots.footer?.(),
      ]);
    },
  };

  const BasicButtonStub = {
    props: ["title"],
    emits: ["click"],
    render() {
      return h("button", { type: "button", onClick: () => this.$emit("click") }, this.title);
    },
  };

  const ConfirmModalStub = {
    methods: { open() {} },
    render() {
      return h("div", { class: "confirm-stub" });
    },
  };

  const LoadingStub = {
    render() {
      return h("div", { class: "loading-stub" }, "loading");
    },
  };

  const TriggerLogDetailsModal = loadModule("components/dashboard/triggers/TriggerLogDetailsModal.vue", {
    BasicModal: BasicModalStub,
    BasicButton: BasicButtonStub,
    BasicDetails,
    Loading: LoadingStub,
    formatLocalizedDateTime,
    getTimeDiffString,
    resolveApiMessage,
    translateMaybeKey,
  }).default;

  const TriggerLogs = loadModule("components/dashboard/TriggerLogs.vue", {
    DashboardListPage: DashboardListPageStub,
    dashboardRowAction,
    dashboardRowButton,
    withSearch,
    TriggerLogDetailsModal,
    ConfirmModal: ConfirmModalStub,
    resolveApiMessage,
  }).default;

  const makeTableModule = (rows) => ({
    namespaced: true,
    getters: {
      getAll: () => rows,
    },
  });

  const store = createStore({
    modules: {
      table: {
        namespaced: true,
        modules: {
          trigger: makeTableModule(triggers),
          trigger_queue: makeTableModule(queueItems),
          submission: makeTableModule(submissions),
          assignment: makeTableModule(assignments),
          user: makeTableModule(users),
        },
      },
    },
  });

  const container = document.createElement("div");
  document.body.appendChild(container);

  const app = createApp(TriggerLogs);
  app.use(store);
  app.use(i18n);
  app.config.globalProperties.$socket = { emit: socketEmit };
  app.config.globalProperties.eventBus = {
    emit(event, payload) {
      if (event === "toast") toasts.push(payload);
    },
  };

  const vm = app.mount(container);

  return {
    vm,
    container,
    getListProps: () => capturedListProps,
    isModalOpen: () => modalOpen,
    toasts,
    unmount() {
      app.unmount();
      container.remove();
    },
  };
}

let mounted = null;

afterEach(() => {
  if (mounted) {
    mounted.unmount();
    mounted = null;
  }
});

describe("DashboardTriggerLogs", () => {
  it("formats user as 'username (<userid>)', resolves soft-deleted submissions, enables search, and sorts newest first", () => {
    mounted = mountTriggerLogs({
      triggers: [{ id: 1, name: "AI Preprocess", deleted: false }],
      assignments: [
        { id: 10, name: "Essay 2" },
        { id: 11, name: "Essay 1" },
      ],
      submissions: [
        // Submission 201 is active; submission 200 was soft-deleted/replaced so it is absent from table/submission.
        { id: 201, assignmentId: 10, userId: 42 },
      ],
      users: [
        { id: 42, userName: "alice" },
        { id: 43, userName: "bob" },
      ],
      queueItems: [
        {
          id: 1,
          triggerId: 1,
          submissionId: 200,
          submissionUserId: 43,
          submissionAssignmentId: 11,
          status: 2,
          attemptCount: 1,
          createdAt: "2026-12-07T09:00:00.000Z",
          startedAt: "2026-12-07T09:00:02.000Z",
          configuration: { event: { submissionId: 200 } },
        },
        {
          id: 2,
          triggerId: 1,
          submissionId: 201,
          status: 0,
          attemptCount: 0,
          createdAt: "2026-12-07T11:00:00.000Z",
          startedAt: null,
          configuration: { event: { submissionId: 201 } },
        },
        {
          id: 3,
          triggerId: 1,
          submissionId: null,
          status: 4,
          attemptCount: 2,
          createdAt: "2026-12-07T10:00:00.000Z",
          startedAt: "2026-12-07T10:00:05.000Z",
          configuration: { event: { userId: 99 } },
        },
      ],
    });

    const props = mounted.getListProps();

    assert.equal(props.tableOptions.search, true);
    assert.deepEqual(
      props.columns.map((c) => c.key),
      ["triggerName", "submissionLabel", "assignmentName", "userDisplay", "status", "attemptCount", "startedAt"]
    );

    // Assignment filter options sorted alphabetically and exclude "-"
    const assignmentCol = props.columns.find((c) => c.key === "assignmentName");
    assert.deepEqual(assignmentCol.filter, [
      { key: "Essay 1", name: "Essay 1" },
      { key: "Essay 2", name: "Essay 2" },
    ]);

    // Sorted newest first: id 2 (11:00) -> id 3 (10:00) -> id 1 (09:00)
    assert.deepEqual(props.data.map((r) => r.id), [2, 3, 1]);

    // Active submission resolves user as "username (<userid>)"
    assert.equal(props.data[0].submissionLabel, "#201");
    assert.equal(props.data[0].assignmentName, "Essay 2");
    assert.equal(props.data[0].userDisplay, "alice (42)");

    // Missing user falls back to "#<userid>" and missing submission to "-"
    assert.equal(props.data[1].submissionLabel, "-");
    assert.equal(props.data[1].assignmentName, "-");
    assert.equal(props.data[1].userDisplay, "#99");

    // Soft-deleted submission resolves via submissionUserId / submissionAssignmentId
    assert.equal(props.data[2].submissionLabel, "#200");
    assert.equal(props.data[2].assignmentName, "Essay 1");
    assert.equal(props.data[2].userDisplay, "bob (43)");
  });

  it("shows View details button on every row and renders BasicDetails sections for completed runs", async () => {
    const callbacks = [];
    mounted = mountTriggerLogs({
      triggers: [{ id: 1, name: "AI Preprocess", deleted: false }],
      queueItems: [
        { id: 10, triggerId: 1, submissionId: 200, status: 2, attemptCount: 1, createdAt: "2026-12-07T10:00:00.000Z" },
      ],
      socketEmit(event, payload, cb) {
        callbacks.push({ event, payload, cb });
      },
    });

    const viewButton = mounted.getListProps().buttons.find((b) => b.action === "viewDetails");
    assert.ok(viewButton, "viewDetails button should exist");
    assert.equal(viewButton.filter, undefined, "viewDetails should be available on every status");

    mounted.vm.onAction({ action: "viewDetails", params: mounted.getListProps().data[0] });
    assert.equal(mounted.isModalOpen(), true);
    assert.equal(callbacks.length, 1);
    assert.equal(callbacks[0].event, "triggerQueueGetDetails");
    assert.deepEqual(callbacks[0].payload, { id: 10 });

    callbacks[0].cb({
      success: true,
      data: {
        item: {
          id: 10,
          triggerId: 1,
          submissionId: 200,
          status: 2,
          attemptCount: 1,
          createdAt: "2026-12-07T10:00:00.000Z",
          startedAt: "2026-12-07T10:00:05.000Z",
          completedAt: "2026-12-07T10:00:20.000Z",
          errorMessage: null,
          configuration: { event: { eventType: "reuploaded" } },
        },
        trigger: { id: 1, name: "AI Preprocess", deleted: false },
        submission: { id: 200, name: "essay-final.pdf", assignmentId: 11, userId: 42, deleted: true },
        assignment: { id: 11, name: "Essay 1", deleted: false },
        submitter: { id: 42, firstName: "Alice", lastName: "Smith", userName: "alice", email: "alice@example.org" },
      },
    });
    await nextTick();

    const text = mounted.container.textContent;
    assert.match(text, /AI Preprocess/);
    assert.match(text, /15 seconds/);
    assert.match(text, /Alice Smith/);
    assert.match(text, /alice@example\.org/);
    assert.match(text, /#200/);
    assert.match(text, /essay-final\.pdf/);
    assert.match(text, /Essay 1/);
    assert.match(text, /Re-upload/);
    assert.equal(mounted.container.querySelector("pre"), null);
  });

  it("renders error block for failed runs and shows toast + closes modal when details fetch fails", async () => {
    const callbacks = [];
    mounted = mountTriggerLogs({
      triggers: [{ id: 1, name: "AI Preprocess", deleted: false }],
      queueItems: [
        { id: 11, triggerId: 1, status: 4, attemptCount: 1, createdAt: "2026-12-07T10:00:00.000Z" },
      ],
      socketEmit(event, payload, cb) {
        callbacks.push({ event, payload, cb });
      },
    });

    mounted.vm.onAction({ action: "viewDetails", params: mounted.getListProps().data[0] });
    callbacks[0].cb({
      success: true,
      data: {
        item: {
          id: 11,
          triggerId: 1,
          status: 4,
          attemptCount: 1,
          createdAt: "2026-12-07T10:00:00.000Z",
          startedAt: "2026-12-07T10:00:01.000Z",
          completedAt: "2026-12-07T10:00:03.000Z",
          errorMessage: "NLP worker crashed",
          configuration: { event: {} },
        },
        trigger: { id: 1, name: "AI Preprocess", deleted: false },
        submission: null,
        assignment: null,
        submitter: null,
      },
    });
    await nextTick();

    assert.equal(mounted.container.querySelector("pre")?.textContent, "NLP worker crashed");

    // Failed fetch closes modal and emits error toast without throwing
    mounted.vm.onAction({ action: "viewDetails", params: mounted.getListProps().data[0] });
    callbacks[1].cb({ success: false, message: "Access denied" });
    await nextTick();

    assert.equal(mounted.isModalOpen(), false);
    assert.equal(mounted.toasts.length, 1);
    assert.equal(mounted.toasts[0].variant, "danger");
    assert.equal(mounted.toasts[0].message, "Access denied");
  });
});
