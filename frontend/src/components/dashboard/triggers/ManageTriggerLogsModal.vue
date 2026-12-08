<template>
  <StepperModal
    ref="manageModal"
    :steps="steps"
    :validation="stepValid"
    :submit-text="confirmButtonText"
    size="xl"
    @submit="handleSubmit"
    @hide="onHide"
  >
    <template #title>
      <h5 class="modal-title">
        {{ $t("triggers.logs.manage.title") }}
      </h5>
    </template>

    <template #step-1>
      <ManageTriggerLogsSelectStep
        v-model="selectedLogs"
        v-model:query="query"
        :logs="logs"
        :status-maps="statusMaps"
      />
      <p v-if="selectedLogs.length && !availableActions.length" class="text-muted small" role="status">
        {{ $t("triggers.logs.manage.noSharedAction") }}
      </p>
    </template>

    <template #step-2>
      <FormSelect
        v-model="selectedAction"
        :options="actionField"
      />
    </template>

    <template #step-3>
      <BasicDetails v-if="selectedAction" :items="reviewItems">
        <BasicTable
          :columns="reviewColumns"
          :data="selectedLogs"
          :options="{ striped: true, small: true, pagination: 10 }"
          max-table-height="40vh"
        />
      </BasicDetails>
    </template>
  </StepperModal>
</template>

<script>
import BasicDetails from "@/basic/Details.vue";
import BasicTable from "@/basic/Table.vue";
import FormSelect from "@/basic/form/Select.vue";
import StepperModal from "@/basic/modal/StepperModal.vue";
import ManageTriggerLogsSelectStep from "./ManageTriggerLogsSelectStep.vue";
import { resolveApiMessage } from "@/assets/utils";

const BULK_MODES = {
  cancel: {
    allowedFor: (rows) => rows.length > 0 && rows.every((row) => row.canCancel),
    labelKey: "triggers.logs.manage.modes.cancel",
    confirmKey: "triggers.logs.manage.confirmCancel",
    doneTitleKey: "triggers.logs.manage.cancelledTitle",
    doneMessageKey: "triggers.logs.manage.cancelledMessage",
    unchangedTitleKey: "triggers.logs.manage.cancelFinishedTitle",
    unchangedMessageKey: "triggers.logs.manage.noneCancelled",
    failTitleKey: "triggers.errors.cancelTitle",
  },
  retry: {
    allowedFor: (rows) => rows.length > 0 && rows.every((row) => row.canRetry),
    labelKey: "triggers.logs.manage.modes.retry",
    confirmKey: "triggers.logs.manage.confirmRetry",
    doneTitleKey: "triggers.logs.manage.retriedTitle",
    doneMessageKey: "triggers.logs.manage.retriedMessage",
    unchangedTitleKey: "triggers.logs.manage.retryFinishedTitle",
    unchangedMessageKey: "triggers.logs.manage.noneRetried",
    failTitleKey: "triggers.errors.retryTitle",
  },
  rerun: {
    allowedFor: (rows) => rows.length > 0 && rows.every((row) => row.canRerun),
    labelKey: "triggers.logs.manage.modes.rerun",
    confirmKey: "triggers.logs.manage.confirmRerun",
    doneTitleKey: "triggers.logs.manage.rerunTitle",
    doneMessageKey: "triggers.logs.manage.rerunMessage",
    unchangedTitleKey: "triggers.logs.manage.rerunFinishedTitle",
    unchangedMessageKey: "triggers.logs.manage.noneRerun",
    failTitleKey: "triggers.errors.rerunTitle",
  },
};

export default {
  name: "ManageTriggerLogsModal",
  components: {
    BasicDetails,
    BasicTable,
    FormSelect,
    StepperModal,
    ManageTriggerLogsSelectStep,
  },
  props: {
    logs: {
      type: Array,
      required: true,
    },
    statusMaps: {
      type: Object,
      required: true,
    },
  },
  data() {
    return {
      selectedLogs: [],
      selectedAction: "",
      query: { search: "", columnFilters: {} },
    };
  },
  computed: {
    availableActions() {
      return Object.entries(BULK_MODES)
        .filter(([, cfg]) => cfg.allowedFor(this.selectedLogs))
        .map(([value, cfg]) => ({
          value,
          name: this.$t(cfg.labelKey),
        }));
    },
    actionField() {
      return {
        key: "triggerLogsActionSelect",
        label: this.$t("triggers.common.action"),
        options: [
          { value: "", name: this.$t("triggers.logs.manage.selectActionPlaceholder"), disabled: true },
          ...this.availableActions,
        ],
      };
    },
    steps() {
      return [
        { title: this.$t("triggers.logs.manage.selectLogs") },
        { title: this.$t("triggers.logs.manage.selectAction") },
        { title: this.$t("triggers.logs.manage.confirm") },
      ];
    },
    stepValid() {
      const actionValid = this.availableActions.some((opt) => opt.value === this.selectedAction);
      return [
        this.availableActions.length > 0,
        actionValid,
        true,
      ];
    },
    confirmButtonText() {
      const mode = BULK_MODES[this.selectedAction];
      return mode ? this.$t(mode.confirmKey) : "";
    },
    reviewItems() {
      const action = this.availableActions.find(option => option.value === this.selectedAction);
      return [
        { key: "action", label: this.$t("triggers.common.action"), value: action?.name },
        { key: "count", label: this.$t("triggers.logs.manage.selectedLogs"), value: this.selectedLogs.length },
      ];
    },
    reviewColumns() {
      return [
        { key: "triggerName", name: this.$t("triggers.common.trigger") },
        { key: "assignmentName", name: this.$t("triggers.logs.assignment") },
        { key: "userDisplay", name: this.$t("triggers.logs.user") },
        {
          key: "status",
          name: this.$t("triggers.common.status"),
          type: "badge",
          typeOptions: {
            keyMapping: this.statusMaps.keyMapping,
            classMapping: this.statusMaps.classMapping,
          },
        },
      ];
    },
  },
  watch: {
    availableActions(options) {
      if (this.selectedAction && !options.some((opt) => opt.value === this.selectedAction)) {
        this.selectedAction = "";
      }
    },
  },
  methods: {
    open() {
      this.selectedLogs = [];
      this.selectedAction = "";
      this.query = { search: "", columnFilters: {} };
      this.$refs.manageModal.open();
    },
    onHide() {
      this.$refs.manageModal?.reset();
    },
    handleSubmit() {
      const mode = this.selectedAction;
      const cfg = BULK_MODES[mode];
      if (!cfg || !cfg.allowedFor(this.selectedLogs)) return;

      const ids = this.selectedLogs.map((row) => row.id);
      const progressId = this.$refs.manageModal.getProgressId();
      this.$refs.manageModal.startProgress();
      this.$socket.emit("triggerQueueBulkAction", { action: mode, ids, progressId }, (res) => {
        this.$refs.manageModal.stopProgress();
        if (res.success) {
          const count = res.data?.count ?? 0;
          const total = res.data?.total ?? ids.length;
          const failed = Math.max(0, total - count);
          if (count === 0) {
            this.eventBus.emit("toast", {
              title: this.$t(cfg.unchangedTitleKey),
              message: this.$t(cfg.unchangedMessageKey),
              variant: "info",
            });
          } else if (count < total) {
            this.eventBus.emit("toast", {
              title: this.$t(cfg.unchangedTitleKey),
              message: this.$t("triggers.logs.manage.partialMessage", { count, total, failed }),
              variant: "warning",
            });
          } else {
            this.eventBus.emit("toast", {
              title: this.$t(cfg.doneTitleKey),
              message: this.$t(cfg.doneMessageKey, { count }),
              variant: "success",
            });
          }
          this.$refs.manageModal.close();
        } else {
          this.eventBus.emit("toast", {
            title: this.$t(cfg.failTitleKey),
            message: resolveApiMessage(res, "triggers.errors.action"),
            variant: "danger",
          });
        }
      });
    },
  },
};
</script>
