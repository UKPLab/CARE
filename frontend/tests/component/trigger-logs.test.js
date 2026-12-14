/**
 * Component tests for DashboardTriggerLogs and ManageTriggerLogsModal (#570).
 *
 * Verifies Assignment (filterable) and User ("username (<userid>)") columns, search +
 * newest-first ordering, untouched per-row Manage actions, and the top-of-table Manage
 * logs stepper (filtering by Assignment, Status, and Error type before bulk cancel /
 * retry / re-run).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, describe, it } from "node:test";
import { Window } from "happy-dom";

const window = new Window();
Object.assign(globalThis, {
  window,
  document: window.document,
  Document: window.Document,
  ShadowRoot: window.ShadowRoot,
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

const searchTokens = await import("../../src/basic/table/searchTokens.js");
const { DEFAULT_DASHBOARD_TABLE_OPTIONS, withSearch } = await import("../../src/basic/dashboard/constants.js");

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

  const { dashboardRowButton } = loadModule("basic/dashboard/actions.js", { resolveApiMessage });

  let capturedListProps = null;
  let capturedSelectTableProps = null;
  let errorModalOpen = false;
  let manageModalOpen = false;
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
      return h("div", { class: "list-page-stub" }, [this.$slots.headerActions?.()]);
    },
  };

  const BasicButtonStub = {
    props: ["title", "text", "icon"],
    emits: ["click"],
    render() {
      return h(
        "button",
        { type: "button", class: "header-btn-stub", onClick: () => this.$emit("click") },
        this.text || this.title
      );
    },
  };

  const BasicModalStub = {
    props: ["name", "size"],
    methods: {
      open() { errorModalOpen = true; },
      close() { errorModalOpen = false; },
    },
    render() {
      return h("div", { class: "error-modal-stub" }, [
        this.$slots.title?.(),
        this.$slots.body?.(),
      ]);
    },
  };

  const BasicFormStub = {
    props: ["modelValue", "fields"],
    emits: ["update:modelValue"],
    render() {
      return h("div", { class: "form-stub" });
    },
  };

  const BasicTableStub = {
    props: ["modelValue", "columns", "data", "options", "maxTableHeight"],
    emits: ["update:modelValue"],
    render() {
      capturedSelectTableProps = {
        modelValue: this.modelValue,
        columns: this.columns,
        data: this.data,
        options: this.options,
      };
      return h("div", { class: "select-table-stub" });
    },
  };

  const StepperModalStub = {
    props: ["steps", "validation", "size", "submitText"],
    emits: ["submit", "hide"],
    methods: {
      open() { manageModalOpen = true; },
      close() { manageModalOpen = false; },
      reset() {},
      getProgressId() { return "prog-test"; },
      startProgress() {},
      stopProgress() {},
    },
    render() {
      return h("div", { class: "stepper-modal-stub" }, [
        this.$slots.title?.(),
        this.$slots["step-1"]?.(),
        this.$slots["step-2"]?.(),
        this.$slots["step-3"]?.(),
        h("button", { class: "confirm-action", onClick: () => this.$emit("submit") }, this.submitText),
      ]);
    },
  };

  const ConfirmModalStub = {
    render() {
      return h("div", { class: "confirm-stub" });
    },
  };

  const LoadingStub = {
    render() {
      return h("div", { class: "loading-stub" }, "loading");
    },
  };

  const FormElement = loadModule("basic/form/Element.vue", {
    translateMaybeKey,
    FormHelp: { render: () => null },
  }).default;
  const FormSelect = loadModule("basic/form/Select.vue", { FormElement, translateMaybeKey }).default;

  const searchParts = { ...searchTokens, markRaw: vueRuntime.markRaw, LoadIcon: { render: () => null } };
  for (const name of ["TokenEditor", "TokenCaret", "TokenChips", "PendingFilter", "DraftInput",
    "SuggestionsMenu", "SearchField", "QueryActions"]) {
    searchParts[name] = loadModule(`basic/table/search/${name}.vue`, searchParts).default;
  }
  const TableSearch = loadModule("basic/table/Search.vue", searchParts).default;
  const ManageTriggerLogsSelectStep = loadModule("components/dashboard/triggers/ManageTriggerLogsSelectStep.vue", {
    BasicTable: BasicTableStub,
    DEFAULT_DASHBOARD_TABLE_OPTIONS,
    TableSearch,
  }).default;

  const BasicDetails = loadModule("basic/Details.vue", { translateMaybeKey }).default;
  const PlainTableStub = {
    props: ["columns", "data", "options"],
    render() {
      return h("table", { class: "review-table" }, [
        h("thead", h("tr", this.columns.map(column => h("th", column.name)))),
        h("tbody", this.data.map(row => h("tr", this.columns.map(column =>
          h("td", column.typeOptions?.keyMapping[row[column.key]] ?? row[column.key])
        )))),
      ]);
    },
  };

  const ManageTriggerLogsModal = loadModule("components/dashboard/triggers/ManageTriggerLogsModal.vue", {
    BasicDetails,
    BasicTable: PlainTableStub,
    StepperModal: StepperModalStub,
    FormSelect,
    ManageTriggerLogsSelectStep,
    resolveApiMessage,
  }).default;

  const triggerLogHelpers = loadModule("components/dashboard/triggers/triggerLogHelpers.js", {
    resolveApiMessage,
    translateMaybeKey,
  });

  let historyModalOpen = false;
  const HistoryModalWrapperStub = {
    props: ["name", "size"],
    methods: {
      open() { historyModalOpen = true; },
      close() { historyModalOpen = false; },
    },
    render() {
      return h("div", { class: "history-modal-stub" }, [
        this.$slots.title?.(),
        this.$slots.body?.(),
      ]);
    },
  };

  const TriggerLogHistoryModal = loadModule("components/dashboard/triggers/TriggerLogHistoryModal.vue", {
    BasicButton: BasicButtonStub,
    BasicDetails,
    BasicModal: HistoryModalWrapperStub,
    BasicTable: PlainTableStub,
    Loading: LoadingStub,
    resolveApiMessage,
    buildAttemptHistoryRows: triggerLogHelpers.buildAttemptHistoryRows,
  }).default;

  const TriggerLogs = loadModule("components/dashboard/TriggerLogs.vue", {
    DashboardListPage: DashboardListPageStub,
    dashboardRowButton,
    withSearch,
    BasicButton: BasicButtonStub,
    BasicModal: BasicModalStub,
    BasicForm: BasicFormStub,
    ConfirmModal: ConfirmModalStub,
    Loading: LoadingStub,
    ManageTriggerLogsModal,
    TriggerLogHistoryModal,
    ...triggerLogHelpers,
    resolveApiMessage,
  }).default;

  const makeTableModule = (rows) => ({
    namespaced: true,
    getters: { getAll: () => rows },
  });

  const store = createStore({
    modules: {
      table: {
        namespaced: true,
        modules: {
          trigger: makeTableModule(triggers),
          trigger_queue: makeTableModule(queueItems),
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
    on() {},
    off() {},
    emit(event, payload) {
      if (event === "toast") toasts.push(payload);
    },
  };

  const vm = app.mount(container);

  return {
    vm,
    container,
    getListProps: () => capturedListProps,
    getSelectTableProps: () => capturedSelectTableProps,
    isErrorModalOpen: () => errorModalOpen,
    isHistoryModalOpen: () => historyModalOpen,
    isManageModalOpen: () => manageModalOpen,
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
  it("keeps original row manage actions, formats user as 'username (<userid>)', resolves assignment and user from event context, and sorts newest first", () => {
    mounted = mountTriggerLogs({
      triggers: [{ id: 1, name: "AI Preprocess", deleted: false }],
      assignments: [
        { id: 10, name: "Essay 2" },
        { id: 11, name: "Essay 1" },
      ],
      users: [
        { id: 42, userName: "alice" },
        { id: 43, userName: "bob" },
      ],
      queueItems: [
        {
          id: 1,
          triggerId: 1,
          status: 2,
          attemptCount: 1,
          createdAt: "2026-12-07T09:00:00.000Z",
          startedAt: "2026-12-07T09:00:02.000Z",
          configuration: { event: { assignmentId: 11, userId: 43 } },
        },
        {
          id: 2,
          triggerId: 1,
          status: 0,
          attemptCount: 0,
          createdAt: "2026-12-07T11:00:00.000Z",
          startedAt: null,
          configuration: { event: { assignmentId: 10, userId: 42 } },
        },
        {
          id: 3,
          triggerId: 1,
          status: 4,
          attemptCount: 2,
          errorMessage: "errors.triggers.executionTimedOut",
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
      ["triggerName", "assignmentName", "userDisplay", "status", "attemptCount", "startedAt"]
    );
    assert.deepEqual(
      props.buttons.map((b) => b.action),
      ["cancel", "retry", "rerun", "viewError", "viewHistory"]
    );
    const historyBtn = props.buttons.find((b) => b.action === "viewHistory");
    assert.equal(historyBtn.filter, undefined);
    assert.deepEqual(props.data.map((r) => r.id), [2, 3, 1]);
    assert.equal(props.data[0].assignmentName, "Essay 2");
    assert.equal(props.data[0].userDisplay, "alice (42)");
    assert.equal(props.data[1].userDisplay, "#99");
    assert.equal(props.data[2].assignmentName, "Essay 1");
    assert.equal(props.data[2].userDisplay, "bob (43)");
  });

  it("selects logs in Step 1 (with assignment, status, and error filters), offers status-compatible dropdown actions in Step 2, and runs bulk actions", async () => {
    const emitted = [];
    mounted = mountTriggerLogs({
      triggers: [{ id: 1, name: "AI Preprocess", deleted: false }],
      assignments: [
        { id: 10, name: "Essay 1" },
        { id: 11, name: "Essay 2" },
      ],
      users: [
        { id: 42, userName: "alice" },
        { id: 43, userName: "bob" },
      ],
      queueItems: [
        { id: 1, triggerId: 1, status: 4, errorMessage: "Timeout error", attemptCount: 1, createdAt: "2026-12-07T10:00:00.000Z", configuration: { event: { assignmentId: 10, userId: 42 } } },
        { id: 2, triggerId: 1, status: 4, errorMessage: "NLP crashed", attemptCount: 1, createdAt: "2026-12-07T10:01:00.000Z", configuration: { event: { assignmentId: 10, userId: 42 } } },
        { id: 3, triggerId: 1, status: 0, errorMessage: null, attemptCount: 0, createdAt: "2026-12-07T10:02:00.000Z", configuration: { event: { assignmentId: 11, userId: 43 } } },
        { id: 4, triggerId: 1, status: 2, errorMessage: null, attemptCount: 1, createdAt: "2026-12-07T10:03:00.000Z", configuration: { event: { assignmentId: 11, userId: 43 } } },
      ],
      socketEmit(event, payload, cb) {
        emitted.push({ event, payload, cb });
      },
    });

    const manageBtn = mounted.container.querySelector(".header-btn-stub");
    assert.ok(manageBtn);
    manageBtn.click();
    await nextTick();
    assert.equal(mounted.isManageModalOpen(), true);

    const modalVm = mounted.vm.$refs.manageLogsModal;
    function selectControl(key) {
      const label = mounted.container.querySelector(`label[for="${key}"]`);
      const control = label?.closest("fieldset")?.querySelector("select");
      assert.ok(label && control);
      return control;
    }
    async function choose(control, value) {
      control.value = value;
      control.dispatchEvent(new Event("change", { bubbles: true }));
      await nextTick();
    }
    const actionSelect = selectControl("triggerLogsActionSelect");
    const actionValues = () => Array.from(actionSelect.options, option => option.value);
    assert.equal(actionSelect.value, "");
    assert.equal(actionSelect.options[0].disabled, true);

    // Step 1 shows all logs newest-first
    assert.deepEqual(mounted.getSelectTableProps().data.map((r) => r.id), [4, 3, 2, 1]);

    // Step 1: select Completed log (#4) -> Step 2 dropdown allows Re-run (not Cancel or Retry)
    modalVm.selectedLogs = [mounted.getSelectTableProps().data[0]];
    await nextTick();
    assert.deepEqual(actionValues(), ["", "rerun"]);

    // Step 1: select Pending log (#3) -> Step 2 dropdown allows Cancel (not Retry or Re-run)
    modalVm.selectedLogs = [mounted.getSelectTableProps().data[1]];
    await nextTick();
    assert.deepEqual(actionValues(), ["", "cancel"]);

    // Step 1: mixed selection (Completed + Pending) -> no shared action
    modalVm.selectedLogs = [mounted.getSelectTableProps().data[0], mounted.getSelectTableProps().data[1]];
    await nextTick();
    assert.deepEqual(actionValues(), [""]);
    assert.equal(modalVm.stepValid[0], false);
    assert.match(mounted.container.textContent, /no action in common/i);

    const searchInput = mounted.container.querySelector("input[aria-label='table-search']");
    async function enterQuery(text) {
      searchInput.value = text;
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
      await nextTick();
      searchInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await nextTick();
    }
    await enterQuery('status:failed assignment:"Essay 1" alice');
    assert.deepEqual(mounted.getSelectTableProps().data.map(row => row.id), [2, 1]);
    assert.deepEqual(modalVm.selectedLogs, []);
    assert.equal(mounted.container.querySelectorAll(".token-chip").length, 2);

    mounted.container.querySelector("button[title='Clear search']").click();
    await nextTick();
    assert.equal(mounted.getSelectTableProps().data.length, 4);
    await enterQuery('error:null status:!=completed');
    assert.deepEqual(mounted.getSelectTableProps().data.map(row => row.id), [3]);
    mounted.container.querySelector("button[title='Clear search']").click();
    await nextTick();
    await enterQuery('error:"Timeout error" status:failed');
    assert.deepEqual(mounted.getSelectTableProps().data.map(row => row.id), [1]);

    // Select Failed log (#1) -> Step 2 dropdown allows Retry (not Cancel or Re-run)
    modalVm.selectedLogs = [mounted.getSelectTableProps().data[0]];
    await nextTick();
    assert.deepEqual(actionValues(), ["", "retry"]);

    await choose(actionSelect, "retry");
    const review = mounted.container.querySelector(".basic-details");
    assert.deepEqual(Array.from(review.querySelectorAll("dd"), item => item.textContent), ["Retry failed / cancelled logs", "1"]);
    assert.deepEqual(Array.from(review.querySelectorAll("th"), cell => cell.textContent), ["Trigger", "Assignment", "User", "Status"]);
    assert.deepEqual(Array.from(review.querySelectorAll("td"), cell => cell.textContent), ["AI Preprocess", "Essay 1", "alice (42)", "Failed"]);
    const confirmButton = mounted.container.querySelector(".confirm-action");
    assert.equal(confirmButton.textContent, "Confirm retry");
    confirmButton.click();

    assert.equal(emitted.length, 1);
    assert.equal(emitted[0].event, "triggerQueueBulkAction");
    assert.deepEqual(emitted[0].payload, { action: "retry", ids: [1], progressId: "prog-test" });

    emitted[0].cb({ success: true, data: { count: 1, total: 1 } });
    await nextTick();
    assert.equal(mounted.isManageModalOpen(), false);
    assert.equal(mounted.toasts[0].variant, "success");

    // Partial bulk success shows a warning toast with processed/total/failed counts
    manageBtn.click();
    await nextTick();
    modalVm.selectedLogs = mounted.getSelectTableProps().data.filter((r) => r.status === 4);
    await nextTick();
    await choose(actionSelect, "retry");
    confirmButton.click();

    assert.equal(emitted.length, 2);
    emitted[1].cb({ success: true, data: { count: 3, total: 5 } });
    await nextTick();
    assert.equal(mounted.isManageModalOpen(), false);
    assert.deepEqual(mounted.toasts[1], {
      title: "Retry finished",
      message: "3 of 5 trigger logs processed, 2 failed.",
      variant: "warning",
    });
  });

  it("opens attempt history from row manage actions for succeeded or failed logs and shows all previous attempt errors", async () => {
    const emitted = [];
    mounted = mountTriggerLogs({
      triggers: [{ id: 1, name: "AI Preprocess", deleted: false }],
      assignments: [{ id: 10, name: "Essay 1" }],
      users: [{ id: 42, userName: "alice" }],
      queueItems: [
        {
          id: 50,
          triggerId: 1,
          status: 2,
          attemptCount: 3,
          startedAt: "2026-12-07T10:10:00.000Z",
          completedAt: "2026-12-07T10:10:05.000Z",
          errorMessage: null,
          createdAt: "2026-12-07T10:00:00.000Z",
          configuration: {
            event: { assignmentId: 10, userId: 42 },
            attempts: [
              {
                attempt: 1,
                status: 4,
                startedAt: "2026-12-07T10:00:00.000Z",
                completedAt: "2026-12-07T10:00:10.000Z",
                errorMessage: JSON.stringify({ key: "errors.triggers.executionTimedOut", params: {} }),
              },
              {
                attempt: 2,
                status: 4,
                startedAt: "2026-12-07T10:05:00.000Z",
                completedAt: "2026-12-07T10:05:02.000Z",
                errorMessage: "NLP crashed on attempt 2",
              },
              {
                attempt: 3,
                status: 2,
                startedAt: "2026-12-07T10:10:00.000Z",
                completedAt: "2026-12-07T10:10:05.000Z",
                errorMessage: null,
              },
            ],
          },
        },
        {
          id: 51,
          triggerId: 1,
          status: 1,
          attemptCount: 2,
          startedAt: "2026-12-07T10:15:00.000Z",
          completedAt: null,
          errorMessage: null,
          createdAt: "2026-12-07T10:11:00.000Z",
          configuration: {
            event: { assignmentId: 10, userId: 42 },
            attempts: [
              {
                attempt: 1,
                status: 4,
                startedAt: "2026-12-07T10:11:00.000Z",
                completedAt: "2026-12-07T10:11:04.000Z",
                errorMessage: "Initial network failure",
              },
            ],
          },
        },
      ],
      socketEmit(event, payload, cb) {
        emitted.push({ event, payload, cb });
      },
    });

    // Completed log (#50) still exposes full attempt history including prior errors
    const completedRow = mounted.getListProps().data.find((r) => r.id === 50);
    mounted.vm.onAction({ action: "viewHistory", params: completedRow });
    await nextTick();

    assert.equal(mounted.isHistoryModalOpen(), true);
    assert.equal(emitted.length, 1);
    assert.equal(emitted[0].event, "triggerQueueGetDetails");
    assert.deepEqual(emitted[0].payload, { id: 50 });

    emitted[0].cb({
      success: true,
      data: {
        item: completedRow,
        trigger: { id: 1, name: "AI Preprocess", deleted: false },
      },
    });
    await nextTick();

    const readRows = () => Array.from(
      mounted.container.querySelectorAll(".history-modal-stub table tbody tr"),
      (tr) => Array.from(tr.querySelectorAll("td"), (td) => td.textContent.trim())
    );
    const completedHistory = readRows();
    assert.equal(completedHistory.length, 3);
    assert.equal(completedHistory[0][0], "3");
    assert.equal(completedHistory[0][1], "Completed");
    assert.equal(completedHistory[0][4], "-");
    assert.equal(completedHistory[1][0], "2");
    assert.equal(completedHistory[1][1], "Failed");
    assert.equal(completedHistory[1][4], "NLP crashed on attempt 2");
    assert.equal(completedHistory[2][0], "1");
    assert.equal(completedHistory[2][1], "Failed");
    assert.equal(completedHistory[2][4], "The trigger execution timed out.");

    // In-progress attempt (#51) shows both the running attempt 2 and prior failed attempt 1
    const runningRow = mounted.getListProps().data.find((r) => r.id === 51);
    mounted.vm.onAction({ action: "viewHistory", params: runningRow });
    await nextTick();
    emitted[1].cb({
      success: true,
      data: {
        item: runningRow,
        trigger: { id: 1, name: "AI Preprocess", deleted: false },
      },
    });
    await nextTick();

    const runningHistory = readRows();
    assert.equal(runningHistory.length, 2);
    assert.equal(runningHistory[0][0], "2");
    assert.equal(runningHistory[0][1], "Running");
    assert.equal(runningHistory[0][4], "-");
    assert.equal(runningHistory[1][0], "1");
    assert.equal(runningHistory[1][1], "Failed");
    assert.equal(runningHistory[1][4], "Initial network failure");
  });
});
