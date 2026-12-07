<template>
  <StepperModal
    ref="manageModal"
    :steps="steps"
    :validation="stepValid"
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
      <div class="bg-body-tertiary border-start border-4 border-primary rounded p-3">
        <h5 class="mb-2">
          {{ $t("triggers.logs.manage.selectAction") }}
        </h5>
        <p class="text-muted mb-3">
          {{ $t("triggers.logs.manage.selectActionHint") }}
        </p>
        <BasicForm
          v-model="selectedMode"
          :fields="modeSelectionFields"
        />
      </div>
    </template>

    <template #step-2>
      <ManageTriggerLogsSelectStep
        v-model="selectedLogs"
        v-model:assignment-filter="assignmentFilter"
        v-model:status-filter="statusFilter"
        v-model:error-filter="errorFilter"
        :eligible-logs="eligibleLogs"
        :status-maps="statusMaps"
      />
    </template>

    <template #step-3>
      <div
        v-if="confirmCopy"
        class="bg-body border rounded p-3"
        :class="{ 'border-start border-4 border-danger': selectedMode.mode === 'delete' }"
      >
        <h6 class="fw-bold mb-2">
          {{ confirmCopy.heading }}
        </h6>
        <p class="text-muted mb-3">
          {{ confirmCopy.about }}
        </p>
        <ul class="selected-logs-list list-unstyled border rounded p-2 mb-0">
          <li
            v-for="log in selectedLogs"
            :key="log.id"
            class="bg-body-tertiary border-start border-3 border-primary rounded px-3 py-2 mb-2 small"
          >
            {{ $t("triggers.logs.manage.logListItem", {
              trigger: log.triggerName,
              assignment: log.assignmentName,
              user: log.userDisplay,
            }) }}
          </li>
        </ul>
      </div>
    </template>
  </StepperModal>

  <ConfirmModal ref="deleteConf" />
</template>

<script>
import StepperModal from "@/basic/modal/StepperModal.vue";
import ConfirmModal from "@/basic/modal/ConfirmModal.vue";
import BasicForm from "@/basic/Form.vue";
import ManageTriggerLogsSelectStep from "./ManageTriggerLogsSelectStep.vue";
import { resolveApiMessage } from "@/assets/utils";

const BULK_MODES = {
  cancel: {
    eligible: (row) => row.canCancel,
    stepTitleKey: "triggers.logs.manage.confirmCancel",
    headingKey: "triggers.logs.manage.logsToCancel",
    aboutKey: "triggers.logs.manage.aboutToCancel",
    doneTitleKey: "triggers.logs.manage.cancelledTitle",
    doneMessageKey: "triggers.logs.manage.cancelledMessage",
    unchangedTitleKey: "triggers.logs.manage.cancelFinishedTitle",
    unchangedMessageKey: "triggers.logs.manage.noneCancelled",
    failTitleKey: "triggers.errors.cancelTitle",
  },
  retry: {
    eligible: (row) => row.canRetry,
    stepTitleKey: "triggers.logs.manage.confirmRetry",
    headingKey: "triggers.logs.manage.logsToRetry",
    aboutKey: "triggers.logs.manage.aboutToRetry",
    doneTitleKey: "triggers.logs.manage.retriedTitle",
    doneMessageKey: "triggers.logs.manage.retriedMessage",
    unchangedTitleKey: "triggers.logs.manage.retryFinishedTitle",
    unchangedMessageKey: "triggers.logs.manage.noneRetried",
    failTitleKey: "triggers.errors.retryTitle",
  },
  rerun: {
    eligible: (row) => row.canRerun,
    stepTitleKey: "triggers.logs.manage.confirmRerun",
    headingKey: "triggers.logs.manage.logsToRerun",
    aboutKey: "triggers.logs.manage.aboutToRerun",
    doneTitleKey: "triggers.logs.manage.rerunTitle",
    doneMessageKey: "triggers.logs.manage.rerunMessage",
    unchangedTitleKey: "triggers.logs.manage.rerunFinishedTitle",
    unchangedMessageKey: "triggers.logs.manage.noneRerun",
    failTitleKey: "triggers.errors.rerunTitle",
  },
  delete: {
    eligible: () => true,
    stepTitleKey: "triggers.logs.manage.confirmDelete",
    headingKey: "triggers.logs.manage.logsToDelete",
    aboutKey: "triggers.logs.manage.aboutToDelete",
    doneTitleKey: "triggers.logs.manage.deletedTitle",
    doneMessageKey: "triggers.logs.manage.deletedMessage",
    unchangedTitleKey: "triggers.logs.manage.deleteFinishedTitle",
    unchangedMessageKey: "triggers.logs.manage.noneDeleted",
    failTitleKey: "triggers.logs.manage.deleteFailed",
  },
};

export default {
  name: "ManageTriggerLogsModal",
  components: {
    StepperModal,
    ConfirmModal,
    BasicForm,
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
      selectedMode: { mode: null },
      assignmentFilter: "all",
      statusFilter: "all",
      errorFilter: "all",
      selectedLogs: [],
    };
  },
  computed: {
    modeSelectionFields() {
      return [
        {
          key: "mode",
          type: "checkbox",
          selectionMode: "single",
          options: [
            { value: "cancel", label: this.$t("triggers.logs.manage.modes.cancel") },
            { value: "retry", label: this.$t("triggers.logs.manage.modes.retry") },
            { value: "rerun", label: this.$t("triggers.logs.manage.modes.rerun") },
            { value: "delete", label: this.$t("triggers.logs.manage.modes.delete") },
          ],
        },
      ];
    },
    steps() {
      const cfg = BULK_MODES[this.selectedMode.mode];
      return [
        { title: this.$t("triggers.logs.manage.selectAction") },
        { title: this.$t("triggers.logs.manage.selectLogs") },
        { title: this.$t(cfg ? cfg.stepTitleKey : "triggers.logs.manage.confirm") },
      ];
    },
    stepValid() {
      return [
        this.selectedMode.mode !== null,
        this.selectedLogs.length > 0,
        true,
      ];
    },
    eligibleLogs() {
      const cfg = BULK_MODES[this.selectedMode.mode];
      return cfg ? this.logs.filter(cfg.eligible) : [];
    },
    confirmCopy() {
      const cfg = BULK_MODES[this.selectedMode.mode];
      if (!cfg) return null;
      const count = this.selectedLogs.length;
      return {
        heading: this.$t(cfg.headingKey),
        about: this.$t(cfg.aboutKey, { count }),
      };
    },
  },
  watch: {
    "selectedMode.mode"() {
      this.assignmentFilter = "all";
      this.statusFilter = "all";
      this.errorFilter = "all";
      this.selectedLogs = [];
    },
    assignmentFilter() {
      this.selectedLogs = [];
    },
    statusFilter() {
      this.selectedLogs = [];
    },
    errorFilter() {
      this.selectedLogs = [];
    },
  },
  methods: {
    open() {
      this.selectedMode = { mode: null };
      this.assignmentFilter = "all";
      this.statusFilter = "all";
      this.errorFilter = "all";
      this.selectedLogs = [];
      this.$refs.manageModal.open();
    },
    onHide() {
      this.$refs.manageModal?.reset();
    },
    handleSubmit() {
      const mode = this.selectedMode.mode;
      const cfg = BULK_MODES[mode];
      if (!cfg || this.selectedLogs.length === 0) return;

      if (mode !== "delete") {
        this.runBulk(mode, cfg);
        return;
      }
      this.$refs.deleteConf.open(
        this.$t("triggers.logs.manage.modes.delete"),
        "",
        this.$t("triggers.logs.manage.deleteConfirmPrompt"),
        (confirmed) => {
          if (confirmed) {
            this.runBulk(mode, cfg);
          }
        }
      );
    },
    runBulk(mode, cfg) {
      const ids = this.selectedLogs.map((row) => row.id);
      const progressId = this.$refs.manageModal.getProgressId();
      this.$refs.manageModal.startProgress();
      this.$socket.emit("triggerQueueBulkAction", { action: mode, ids, progressId }, (res) => {
        this.$refs.manageModal.stopProgress();
        if (res.success) {
          const count = res.data?.count ?? 0;
          this.eventBus.emit("toast", {
            title: this.$t(count > 0 ? cfg.doneTitleKey : cfg.unchangedTitleKey),
            message: count > 0
              ? this.$t(cfg.doneMessageKey, { count })
              : this.$t(cfg.unchangedMessageKey),
            variant: count > 0 ? "success" : "info",
          });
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

<style scoped>
.selected-logs-list {
  max-height: 320px;
  overflow-y: auto;
}
</style>
