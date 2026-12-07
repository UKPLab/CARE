<template>
  <BasicModal
    ref="modal"
    name="trigger-queue-details"
    size="lg"
  >
    <template #title>
      {{ $t("triggers.logs.detailsTitle") }}
    </template>
    <template #body>
      <BasicDetails
        v-if="detailsData"
        :sections="detailSections"
      >
        <div
          v-if="detailsError"
          class="mt-3"
        >
          <h6 class="mb-2">
            {{ $t("triggers.common.error") }}
          </h6>
          <pre class="bg-danger-subtle border border-danger-subtle rounded p-2 small text-break mb-0">{{ detailsError }}</pre>
        </div>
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
import BasicModal from "@/basic/Modal.vue";
import BasicButton from "@/basic/Button.vue";
import BasicDetails from "@/basic/Details.vue";
import Loading from "@/basic/Loading.vue";
import {
  formatLocalizedDateTime,
  getTimeDiffString,
  resolveApiMessage,
  translateMaybeKey,
} from "@/assets/utils";

export default {
  name: "TriggerLogDetailsModal",
  components: {
    BasicModal,
    BasicButton,
    BasicDetails,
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
      detailsData: null,
      activeRequestId: 0,
    };
  },
  computed: {
    detailSections() {
      if (!this.detailsData?.item) return [];
      const { item, trigger, submission, assignment, submitter } = this.detailsData;
      const eventContext = item.configuration?.event || {};
      const statusLabel = this.statusMaps.keyMapping[item.status] ?? item.status;
      const statusClass = this.statusMaps.classMapping[item.status] || this.statusMaps.classMapping.default;

      const submissionId = item.submissionId ?? submission?.id ?? eventContext.submissionId ?? null;
      const assignmentId = submission?.assignmentId ?? assignment?.id ?? eventContext.assignmentId ?? null;
      const submitterId = submitter?.id ?? submission?.userId ?? eventContext.userId ?? null;
      const fullName = [submitter?.firstName, submitter?.lastName].filter(Boolean).join(" ").trim();
      const assignmentName = assignment?.name
        || eventContext.assignmentName
        || (assignmentId != null ? `#${assignmentId}` : "-");

      const sections = [
        {
          title: this.$t("triggers.logs.sections.execution"),
          items: [
            {
              key: "trigger",
              label: this.$t("triggers.common.trigger"),
              value: (!trigger?.deleted && trigger?.name) || this.$t("triggers.logs.deletedTrigger"),
            },
            {
              key: "status",
              label: this.$t("triggers.common.status"),
              value: statusLabel,
              type: "badge",
              class: statusClass,
            },
            {
              key: "attempts",
              label: this.$t("triggers.logs.attempts"),
              value: item.attemptCount ?? 0,
            },
            {
              key: "queued",
              label: this.$t("triggers.logs.details.queued"),
              value: formatLocalizedDateTime(item.createdAt) || "-",
            },
            {
              key: "started",
              label: this.$t("triggers.logs.started"),
              value: formatLocalizedDateTime(item.startedAt) || "-",
            },
            {
              key: "completed",
              label: this.$t("triggers.logs.details.completed"),
              value: formatLocalizedDateTime(item.completedAt) || "-",
            },
            {
              key: "duration",
              label: this.$t("triggers.logs.details.duration"),
              value: this.formatExecutionDuration(item.startedAt, item.completedAt),
            },
          ],
        },
      ];

      if (submitter || submitterId != null) {
        sections.push({
          title: this.$t("triggers.logs.sections.user"),
          items: [
            {
              key: "fullName",
              label: this.$t("triggers.logs.details.fullName"),
              value: fullName || "-",
            },
            {
              key: "username",
              label: this.$t("triggers.logs.details.username"),
              value: submitter?.userName || "-",
            },
            {
              key: "userId",
              label: this.$t("triggers.logs.details.userId"),
              value: submitterId != null ? submitterId : "-",
            },
            {
              key: "email",
              label: this.$t("triggers.logs.details.email"),
              value: submitter?.email || "-",
            },
          ],
        });
      }

      if (submission || submissionId != null || assignment || assignmentId != null) {
        sections.push({
          title: this.$t("triggers.logs.sections.submission"),
          items: [
            {
              key: "submissionId",
              label: this.$t("triggers.logs.details.submissionId"),
              value: submissionId != null ? `#${submissionId}` : "-",
            },
            {
              key: "submissionName",
              label: this.$t("triggers.logs.details.submissionName"),
              value: submission?.name || "-",
            },
            {
              key: "assignment",
              label: this.$t("triggers.logs.assignment"),
              value: assignmentName,
            },
            {
              key: "uploadType",
              label: this.$t("triggers.logs.details.uploadType"),
              value: this.resolveUploadTypeLabel(eventContext.eventType, submission),
            },
          ],
        });
      }

      return sections;
    },
    detailsError() {
      const item = this.detailsData?.item;
      if (!item) return "";
      const statusFlags = this.statusMaps.flagByValue[item.status] || [];
      if (!item.errorMessage && !statusFlags.includes("hasError")) {
        return "";
      }
      return this.resolveStoredError(item.errorMessage);
    },
  },
  methods: {
    open(queueItemId) {
      const requestId = ++this.activeRequestId;
      this.detailsData = null;
      this.$refs.modal.open();
      this.$socket.emit("triggerQueueGetDetails", { id: queueItemId }, (res) => {
        if (requestId !== this.activeRequestId) {
          return;
        }
        if (res.success) {
          this.detailsData = res.data;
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
    formatExecutionDuration(startedAt, completedAt) {
      if (!startedAt || !completedAt) return "-";
      const start = new Date(startedAt);
      const end = new Date(completedAt);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
        return "-";
      }
      return getTimeDiffString(start, end);
    },
    resolveUploadTypeLabel(eventType, submission) {
      if (eventType === "reuploaded" || eventType === "reupload") {
        return this.$t("triggers.logs.eventTypes.reuploaded");
      }
      if (eventType === "uploaded") {
        return this.$t("triggers.logs.eventTypes.uploaded");
      }
      if (submission?.previousSubmissionId != null) {
        return this.$t("triggers.logs.eventTypes.reuploaded");
      }
      if (submission) {
        return this.$t("triggers.logs.eventTypes.uploaded");
      }
      return "-";
    },
    resolveStoredError(value) {
      if (!value) return this.$t("triggers.logs.noErrorMessage");
      try {
        const parsed = JSON.parse(value);
        if (parsed?.key) return resolveApiMessage(parsed);
      } catch (_error) {
        // Legacy trigger failures are stored as plain text or an i18n key.
      }
      return translateMaybeKey(value);
    },
  },
};
</script>
