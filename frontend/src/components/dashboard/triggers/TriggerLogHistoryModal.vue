<template>
  <BasicModal
    ref="modal"
    name="trigger-log-history"
    size="xl"
  >
    <template #title>
      {{ $t("triggers.logs.history.title") }}
    </template>
    <template #body>
      <BasicDetails v-if="details" :items="detailItems">
        <BasicTable
          v-if="attemptRows.length"
          :columns="attemptColumns"
          :data="attemptRows"
          :options="{ striped: true, small: true, pagination: 10 }"
          max-table-height="45vh"
        />
        <p v-else class="text-muted small mb-0">
          {{ $t("triggers.logs.history.empty") }}
        </p>
      </BasicDetails>
      <Loading v-else />
    </template>
    <template #footer>
      <div class="btn-group">
        <BasicButton
          :title="$t('triggers.common.close')"
          class="btn btn-secondary"
          @click="$refs.modal.close()"
        />
      </div>
    </template>
  </BasicModal>
</template>

<script>
import BasicButton from "@/basic/Button.vue";
import BasicDetails from "@/basic/Details.vue";
import BasicModal from "@/basic/Modal.vue";
import BasicTable from "@/basic/Table.vue";
import Loading from "@/basic/Loading.vue";
import { resolveApiMessage } from "@/assets/utils";
import { buildAttemptHistoryRows } from "./triggerLogHelpers.js";

export default {
  name: "TriggerLogHistoryModal",
  components: {
    BasicButton,
    BasicDetails,
    BasicModal,
    BasicTable,
    Loading,
  },
  props: {
    statusMaps: {
      type: Object,
      required: true,
    },
  },
  data() {
    return {
      details: null,
      requestSeq: 0,
    };
  },
  computed: {
    attemptRows() {
      return buildAttemptHistoryRows(this.details?.item);
    },
    detailItems() {
      if (!this.details) return [];
      const { item, trigger, assignmentName, userDisplay } = this.details;
      const triggerName = (!trigger?.deleted && trigger?.name)
        || this.$t("triggers.logs.deletedTrigger");
      return [
        { key: "trigger", label: this.$t("triggers.common.trigger"), value: triggerName },
        { key: "assignment", label: this.$t("triggers.logs.assignment"), value: assignmentName || "-" },
        { key: "user", label: this.$t("triggers.logs.user"), value: userDisplay || "-" },
        {
          key: "status",
          label: this.$t("triggers.common.status"),
          value: this.statusMaps.keyMapping[item.status] || item.status,
          type: "badge",
          class: this.statusMaps.classMapping[item.status] || this.statusMaps.classMapping.default,
        },
        { key: "attempts", label: this.$t("triggers.logs.attempts"), value: item.attemptCount ?? 0 },
      ];
    },
    attemptColumns() {
      return [
        { key: "attempt", name: this.$t("triggers.logs.history.attempt") },
        {
          key: "status",
          name: this.$t("triggers.common.status"),
          type: "badge",
          typeOptions: {
            keyMapping: this.statusMaps.keyMapping,
            classMapping: this.statusMaps.classMapping,
          },
        },
        { key: "startedAt", name: this.$t("triggers.logs.started"), type: "datetime" },
        { key: "completedAt", name: this.$t("triggers.logs.history.completed"), type: "datetime" },
        { key: "errorDisplay", name: this.$t("triggers.common.error"), multiline: true },
      ];
    },
  },
  methods: {
    open(row) {
      this.details = null;
      const seq = ++this.requestSeq;
      this.$refs.modal.open();
      this.$socket.emit("triggerQueueGetDetails", { id: row.id }, (res) => {
        if (seq !== this.requestSeq) return;
        if (res.success) {
          this.details = {
            item: res.data.item,
            trigger: res.data.trigger,
            assignmentName: row.assignmentName,
            userDisplay: row.userDisplay,
          };
        } else {
          this.$refs.modal.close();
          this.eventBus.emit("toast", {
            title: this.$t("triggers.errors.detailsTitle"),
            message: resolveApiMessage(res, "triggers.errors.details"),
            variant: "danger",
          });
        }
      });
    },
  },
};
</script>
