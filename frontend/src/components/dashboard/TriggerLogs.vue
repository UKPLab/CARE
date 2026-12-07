<template>
  <DashboardListPage
    :title="$t('triggers.logs.title')"
    :columns="columns"
    :data="logs"
    :buttons="buttons"
    :table-options="tableOptions"
    @action="onAction"
  />

  <TriggerLogDetailsModal
    ref="detailsModal"
    :status-maps="statusMaps"
  />

  <ConfirmModal ref="confirmModal" />
</template>

<script>
import DashboardListPage from "@/basic/dashboard/ListPage.vue";
import { dashboardRowAction, dashboardRowButton } from "@/basic/dashboard/actions.js";
import { withSearch } from "@/basic/dashboard/constants.js";
import ConfirmModal from "@/basic/modal/ConfirmModal.vue";
import TriggerLogDetailsModal from "./triggers/TriggerLogDetailsModal.vue";
import { resolveApiMessage } from "@/assets/utils";

export default {
  name: "DashboardTriggerLogs",
  subscribeTable: ["trigger_queue", "trigger", "submission", "assignment", "user"],
  components: {
    DashboardListPage,
    TriggerLogDetailsModal,
    ConfirmModal,
  },
  data() {
    return {
      tableOptions: withSearch(),
    };
  },
  computed: {
    queueStatuses() {
      return [
        { name: "PENDING", value: 0, label: this.$t("triggers.status.pending"), badgeClass: "bg-secondary", flags: ["canCancel"] },
        { name: "RUNNING", value: 1, label: this.$t("triggers.status.running"), badgeClass: "bg-primary", flags: ["canCancel"] },
        { name: "COMPLETED", value: 2, label: this.$t("triggers.status.completed"), badgeClass: "bg-success", flags: ["canRerun"] },
        { name: "CANCELLED", value: 3, label: this.$t("triggers.status.cancelled"), badgeClass: "bg-warning text-dark", flags: ["canRetry"] },
        { name: "FAILED", value: 4, label: this.$t("triggers.status.failed"), badgeClass: "bg-danger", flags: ["canRetry", "hasError"] },
      ];
    },
    manageActions() {
      return [
        dashboardRowAction("view", {
          title: this.$t("triggers.actions.viewDetails"),
          action: "viewDetails",
          handler: "detailsModal",
        }),
        dashboardRowButton("x-circle", {
          title: this.$t("triggers.actions.cancel"),
          action: "cancel",
          handler: "confirmCancel",
          socketEvent: "triggerQueueCancel",
          filter: [{ key: "canCancel", value: true }],
          confirm: {
            title: this.$t("triggers.confirm.cancelTitle"),
            message: this.$t("triggers.confirm.cancel", { name: "{triggerName}" }),
          },
          successToast: { title: this.$t("triggers.messages.cancelledTitle"), message: this.$t("triggers.messages.cancelled") },
          errorToast: { title: this.$t("triggers.errors.cancelTitle") },
        }, "warning"),
        dashboardRowButton("arrow-repeat", {
          title: this.$t("triggers.actions.retry"),
          action: "retry",
          handler: "socketCallback",
          socketEvent: "triggerQueueRetry",
          filter: [{ key: "canRetry", value: true }],
          successToast: { title: this.$t("triggers.messages.retryQueuedTitle"), message: this.$t("triggers.messages.retryQueued") },
          errorToast: { title: this.$t("triggers.errors.retryTitle") },
        }),
        dashboardRowButton("arrow-repeat", {
          title: this.$t("triggers.actions.rerun"),
          action: "rerun",
          handler: "confirmSocket",
          socketEvent: "triggerQueueRerun",
          filter: [{ key: "canRerun", value: true }],
          confirm: {
            title: this.$t("triggers.confirm.rerunTitle"),
            message: this.$t("triggers.confirm.rerun", { name: "{triggerName}" }),
          },
          successToast: { title: this.$t("triggers.messages.rerunQueuedTitle"), message: this.$t("triggers.messages.rerunQueued") },
          errorToast: { title: this.$t("triggers.errors.rerunTitle") },
        }),
      ];
    },
    statusMaps() {
      const keyMapping = {};
      const classMapping = { default: "bg-secondary" };
      const flagByValue = {};
      for (const s of this.queueStatuses) {
        keyMapping[s.value] = s.label;
        classMapping[s.value] = s.badgeClass;
        flagByValue[s.value] = s.flags || [];
      }
      return { keyMapping, classMapping, flagByValue };
    },
    statusFilterOptions() {
      return this.queueStatuses.map((s) => ({ key: s.value, name: s.label }));
    },
    assignmentFilterOptions() {
      const names = new Set();
      for (const row of this.logs) {
        if (row.assignmentName && row.assignmentName !== "-") {
          names.add(row.assignmentName);
        }
      }
      return [...names]
        .sort((a, b) => a.localeCompare(b))
        .map((name) => ({ key: name, name }));
    },
    columns() {
      return [
        { name: this.$t("triggers.common.trigger"), key: "triggerName" },
        { name: this.$t("triggers.logs.submission"), key: "submissionLabel" },
        {
          name: this.$t("triggers.logs.assignment"),
          key: "assignmentName",
          filter: this.assignmentFilterOptions,
        },
        { name: this.$t("triggers.logs.user"), key: "userDisplay" },
        { name: this.$t("triggers.common.status"), key: "status", type: "badge", badgeFrom: "statuses" },
        { name: this.$t("triggers.logs.attempts"), key: "attemptCount" },
        { name: this.$t("triggers.logs.started"), key: "startedAt", type: "datetime" },
      ].map((col) => {
        if (col.type === "badge" && col.badgeFrom === "statuses") {
          return {
            ...col,
            filter: this.statusFilterOptions,
            typeOptions: {
              keyMapping: this.statusMaps.keyMapping,
              classMapping: this.statusMaps.classMapping,
            },
          };
        }
        return { ...col };
      });
    },
    buttons() {
      return this.manageActions.map(
        ({ handler, socketEvent, successToast, errorToast, modal, confirm, ...btn }) => btn
      );
    },
    manageActionsByAction() {
      return Object.fromEntries(this.manageActions.map((a) => [a.action, a]));
    },
    logs() {
      const triggersById = Object.fromEntries(
        this.$store.getters["table/trigger/getAll"]
          .filter((t) => !t.deleted)
          .map((t) => [t.id, t])
      );
      const submissionsById = Object.fromEntries(
        this.$store.getters["table/submission/getAll"].map((s) => [s.id, s])
      );
      const assignmentsById = Object.fromEntries(
        this.$store.getters["table/assignment/getAll"].map((a) => [a.id, a])
      );
      const usersById = Object.fromEntries(
        this.$store.getters["table/user/getAll"].map((u) => [u.id, u])
      );
      return this.$store.getters["table/trigger_queue/getAll"]
        .map((item) => this.enrichLogRow(item, { triggersById, submissionsById, assignmentsById, usersById }))
        .sort((a, b) => this.compareLogsNewestFirst(a, b));
    },
  },
  methods: {
    formatUserDisplay(user, userId) {
      const resolvedId = user?.id ?? userId;
      if (user?.userName && resolvedId != null) {
        return `${user.userName} (${resolvedId})`;
      }
      if (user?.userName) {
        return user.userName;
      }
      if (resolvedId != null) {
        return `#${resolvedId}`;
      }
      return "-";
    },
    compareLogsNewestFirst(a, b) {
      const timeA = new Date(a.createdAt || a.startedAt || 0).getTime() || 0;
      const timeB = new Date(b.createdAt || b.startedAt || 0).getTime() || 0;
      if (timeB !== timeA) {
        return timeB - timeA;
      }
      return Number(b.id || 0) - Number(a.id || 0);
    },
    enrichLogRow(item, { triggersById, submissionsById, assignmentsById, usersById }) {
      const { flagByValue } = this.statusMaps;
      const row = { ...item };
      const eventContext = item.configuration?.event || {};
      const trigger = triggersById[item.triggerId];
      row.triggerName = trigger ? trigger.name : this.$t("triggers.logs.deletedTrigger");

      const submissionId = item.submissionId ?? eventContext.submissionId ?? null;
      const submission = submissionId != null ? submissionsById[submissionId] : null;
      row.submissionId = submissionId;
      row.submissionLabel = submissionId != null ? `#${submissionId}` : "-";

      const assignmentId = submission?.assignmentId ?? item.submissionAssignmentId ?? eventContext.assignmentId ?? null;
      const assignment = assignmentId != null ? assignmentsById[assignmentId] : null;
      row.assignmentId = assignmentId;
      row.assignmentName = assignment?.name
        || eventContext.assignmentName
        || (assignmentId != null ? `#${assignmentId}` : "-");

      const submitterId = submission?.userId ?? item.submissionUserId ?? eventContext.userId ?? null;
      const submitter = submitterId != null ? usersById[submitterId] : null;
      row.submitterId = submitterId;
      row.userDisplay = this.formatUserDisplay(submitter, submitterId);

      const statusFlags = flagByValue[item.status] || [];
      row.canRetry = statusFlags.includes("canRetry");
      row.canRerun = statusFlags.includes("canRerun");
      row.hasError = statusFlags.includes("hasError") || !!item.errorMessage;
      row.canCancel = statusFlags.includes("canCancel");

      return row;
    },
    onAction(data) {
      const row = data.params;
      const actionDef = this.manageActionsByAction[data.action];

      if (actionDef.handler === "detailsModal") {
        this.$refs.detailsModal.open(row.id);
        return;
      }

      if (actionDef.handler === "confirmCancel" || actionDef.handler === "confirmSocket") {
        const { confirm } = actionDef;
        this.$refs.confirmModal.open(
          confirm.title,
          confirm.message.replace("{triggerName}", row.triggerName),
          null,
          (ok) => {
            if (ok) {
              this.emitSocket(actionDef.socketEvent, { id: row.id }, actionDef);
            }
          }
        );
        return;
      }

      if (actionDef.handler === "socketCallback") {
        this.emitSocket(actionDef.socketEvent, { id: row.id }, actionDef);
      }
    },
    emitSocket(event, payload, actionDef) {
      this.$socket.emit(event, payload, (res) => {
        if (res.success && actionDef.successToast) {
          this.toast(actionDef.successToast.title, actionDef.successToast.message, "success");
        } else if (!res.success) {
          this.toast(actionDef.errorToast.title, resolveApiMessage(res, "triggers.errors.action"), "danger");
        }
      });
    },
    toast(title, message, variant) {
      this.eventBus.emit("toast", { title, message: message || this.$t("triggers.errors.unknown"), variant });
    },
  },
};
</script>
