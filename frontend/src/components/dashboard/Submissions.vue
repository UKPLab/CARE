<template>
  <Card
    class="dashboard-page"
    :title="$t('sidebar.nav.submissions')"
  >
    <template #body>
      <div class="sessions-page">
        <NavTabs
          v-model="activeTab"
          :tabs="assignmentTabs"
        />
        <section
          v-for="section in visibleSections"
          :key="section.key"
          class="sessions-section"
        >
          <div
            v-if="section.items.length === 0"
            class="sessions-empty"
          >
            <span
              class="sessions-empty-icon"
              aria-hidden="true"
            >
              <LoadIcon
                :icon-name="section.emptyIcon"
                :size="22"
              />
            </span>
            <p>{{ section.empty }}</p>
          </div>

          <div
            v-else
            class="status-card-grid status-card-grid--list"
          >
            <StatusCard
              v-for="(assignment, index) in section.items"
              :key="section.key + '-' + assignment.id"
              :index="index"
              :tone="assignmentTone(assignment)"
              :state-label="$t(`assignments.dashboard.status.${getAssignmentStatus(assignment)}`)"
              :locked="getAssignmentStatus(assignment) === 'closed'"
              :item-id="assignment.id"
              :title="assignment.name"
              title-clickable
              card-clickable
              :expanded="isOpen(assignment.id)"
              :controls="'submissions-of-' + assignment.id"
              :meta="metaItems(assignment, section.key)"
              @title-click="toggle(assignment.id)"
            >
              <template #footer>
                <div class="status-card-foot-cluster">
                  <!-- Own work handed in and no revision left: say so instead of a dead button -->
                  <span
                    v-if="isSubmittedForGood(assignment)"
                    class="submission-done"
                  >
                    <LoadIcon
                      icon-name="check-circle"
                      :size="14"
                    />
                    {{ $t('assignments.dashboard.submissions.submitted') }}
                  </span>
                  <BasicButton
                    v-else
                    class="btn btn-primary btn-sm"
                    :title="uploadButtonText(assignment)"
                    :text="uploadButtonText(assignment)"
                    icon="file-earmark-arrow-up"
                    :disabled="!canUploadSubmissionForAssignment(assignment)"
                    @click="openUploadModalForAssignment(assignment)"
                  />
                  <BasicButton
                    class="status-card-primary status-card-primary--ghost"
                    :aria-expanded="isOpen(assignment.id) ? 'true' : 'false'"
                    :aria-controls="'submissions-of-' + assignment.id"
                    @click="toggle(assignment.id)"
                  >
                    {{ isOpen(assignment.id) ? $t('common.showLess') : $t('common.details') }}
                    <LoadIcon
                      class="status-card-chevron"
                      icon-name="chevron-down"
                      :size="13"
                    />
                  </BasicButton>
                </div>
              </template>

              <template
                v-if="isOpen(assignment.id)"
                #details
              >
                <AssignmentSubmissionsTable :assignment-id="assignment.id" />
              </template>
            </StatusCard>
          </div>
        </section>
      </div>
    </template>
  </Card>

  <AssignmentUploadModal ref="uploadModal" />
  <ConfirmModal ref="deleteConf" />
</template>

<script>
import Card from "@/basic/dashboard/card/Card.vue";
import NavTabs from "@/components/dashboard/NavTabs.vue";
import BasicButton from "@/basic/Button.vue";
import LoadIcon from "@/basic/Icon.vue";
import AssignmentUploadModal from "@/components/dashboard/assignments/AssignmentUploadModal.vue";
import AssignmentSubmissionsTable from "@/components/dashboard/assignments/AssignmentSubmissionsTable.vue";
import ConfirmModal from "@/basic/modal/ConfirmModal.vue";
import StatusCard from "@/basic/dashboard/card/StatusCard.vue";
import { getTimeDiffString, isListedAssignment } from "@/assets/utils";
import { isAssignmentPastDeadline } from "@/assets/assignmentDeadline.js";

export default {
  name: "DashboardSubmission",
  subscribeTable: ["assignment", "submission", "user", "document"],
  components: { Card, NavTabs, BasicButton, LoadIcon, AssignmentUploadModal, AssignmentSubmissionsTable, ConfirmModal, StatusCard },
  data() {
    return {
      activeTab: "active",
      openAssignmentIds: [],
    };
  },
  computed: {
    sections() {
      return [
        {
          key: "active",
          title: this.$t("assignments.dashboard.submissions.activeTitle"),
          empty: this.$t("assignments.dashboard.submissions.noActive"),
          emptyIcon: "inbox",
          items: this.activeAssignments,
        },
        {
          key: "closed",
          title: this.$t("assignments.dashboard.submissions.closedTitle"),
          empty: this.$t("assignments.dashboard.submissions.noClosed"),
          emptyIcon: "archive",
          items: this.closedAssignments,
        },
      ];
    },
    assignmentTabs() {
      return this.sections.map((section) => ({
        key: section.key,
        label: section.title,
        count: section.items.length,
      }));
    },
    visibleSections() {
      return this.sections.filter((section) => section.key === this.activeTab);
    },
    canUploadForOthers() {
      return this.$store.getters["auth/checkRight"]("frontend.dashboard.assignments.uploadForOthers");
    },
    userId() {
      return this.$store.getters["auth/getUserId"];
    },
    assignments() {
      return this.$store.getters["table/assignment/getFiltered"](
        (assignment) => isListedAssignment(assignment, this.userId)
      ) || [];
    },
    assignmentTimes() {
      return Object.fromEntries(
        this.assignments.map((assignment) => [
          assignment.id,
          assignment.end ? getTimeDiffString(Date.now(), new Date(assignment.end)) : null,
        ])
      );
    },
    activeAssignments() {
      return this.assignments.filter((assignment) => this.getAssignmentStatus(assignment) !== "closed");
    },
    closedAssignments() {
      return this.assignments.filter((assignment) => this.getAssignmentStatus(assignment) === "closed");
    },
  },
  methods: {
    isOpen(assignmentId) {
      return this.openAssignmentIds.includes(assignmentId);
    },
    toggle(assignmentId) {
      const index = this.openAssignmentIds.indexOf(assignmentId);
      if (index >= 0) {
        this.openAssignmentIds.splice(index, 1);
      } else {
        this.openAssignmentIds.push(assignmentId);
      }
    },
    /** StatusCard tone: open green, not started amber (as on Studies), closed violet. */
    assignmentTone(assignment) {
      return {
        open: "success",
        notStarted: "warning",
        closed: "violet",
      }[this.getAssignmentStatus(assignment)] || "neutral";
    },
    metaItems(assignment, sectionKey) {
      const items = [];
      if (!this.canUploadForOthers) {
        items.push({ key: "remaining", icon: "file-earmark-check", text: this.remainingSubmissionsLabel(assignment) });
      } else {
        // Quiet note in the same meta line: the upload is not limited to the viewer's own work
        items.push({ key: "forOthers", icon: "people", text: this.$t("assignments.dashboard.submissions.uploadForOthersHint") });
      }
      if (sectionKey === "active") {
        items.push({ key: "due", icon: "clock", text: this.timeBadgeText(assignment) });
      }
      return items;
    },
    getAssignmentStatus(assignment) {
      if (assignment.closed) {
        return "closed";
      }

      const now = new Date();
      const start = assignment.start ? new Date(assignment.start) : null;

      if (start && now < start) {
        return "notStarted";
      }

      if (isAssignmentPastDeadline(assignment)) {
        return "closed";
      }

      return "open";
    },
    maxRevisionsForAssignment(assignment) {
      return Number(assignment?.maxRevisions || 0);
    },
    currentUserMaxRevisionDepth(assignmentId) {
      const userSubmissions = this.$store.getters["table/submission/getFiltered"](
        (submission) => submission.assignmentId === assignmentId && submission.userId === this.userId && !submission.deleted
      ) || [];

      if (userSubmissions.length === 0) {
        return 0;
      }

      const submissionById = new Map(userSubmissions.map((submission) => [submission.id, submission]));
      const depthCache = new Map();

      const getDepth = (submission) => {
        if (!submission) {
          return 0;
        }
        if (depthCache.has(submission.id)) {
          return depthCache.get(submission.id);
        }

        const visited = new Set();
        let depth = 1;
        let current = submission;

        while (current?.previousSubmissionId && submissionById.has(current.previousSubmissionId)) {
          if (visited.has(current.previousSubmissionId)) {
            break;
          }
          visited.add(current.previousSubmissionId);
          depth += 1;
          current = submissionById.get(current.previousSubmissionId);
        }

        depthCache.set(submission.id, depth);
        return depth;
      };

      return Math.max(...userSubmissions.map((submission) => getDepth(submission)));
    },
    isRevisionLimitReachedForAssignment(assignment) {
      const maxRevisions = this.maxRevisionsForAssignment(assignment);
      if (maxRevisions === -1) {
        return false;
      }
      return this.currentUserMaxRevisionDepth(assignment.id) >= maxRevisions + 1;
    },
    remainingSubmissionsCount(assignment) {
      const maxRevisions = this.maxRevisionsForAssignment(assignment);
      if (maxRevisions === -1) {
        return null;
      }
      return Math.max(maxRevisions + 1 - this.currentUserMaxRevisionDepth(assignment.id), 0);
    },
    remainingSubmissionsLabel(assignment) {
      const remaining = this.remainingSubmissionsCount(assignment);
      if (remaining === null) {
        return this.$t("assignments.dashboard.submissions.unlimited");
      }
      return this.$t("assignments.dashboard.submissions.remainingLeft", { count: remaining });
    },
    isAssignmentOverdue(assignment) {
      return isAssignmentPastDeadline(assignment);
    },
    timeBadgeText(assignment) {
      if (!assignment.end) {
        return this.$t("assignments.dashboard.submissions.noDueDate");
      }
      if (this.isAssignmentOverdue(assignment)) {
        return this.$t("assignments.dashboard.submissions.overdueBy", {
          time: this.assignmentTimes[assignment.id],
        });
      }
      return this.assignmentTimes[assignment.id];
    },
    /**
     * A student (no upload for others) has handed in and used every revision.
     * @param {Object} assignment
     * @returns {boolean}
     */
    isSubmittedForGood(assignment) {
      return !this.canUploadForOthers && this.isRevisionLimitReachedForAssignment(assignment);
    },
    /**
     * "Upload Revision" once a student has handed in and may still replace it.
     * @param {Object} assignment
     * @returns {string}
     */
    uploadButtonText(assignment) {
      if (!this.canUploadForOthers && this.currentUserMaxRevisionDepth(assignment.id) > 0) {
        return this.$t("assignments.dashboard.submissions.uploadRevision");
      }
      return this.$t("dashboard.uploadModal.title");
    },
    canUploadSubmissionForAssignment(assignment) {
      const statusAllowsUpload = this.getAssignmentStatus(assignment) === "open";
      // Uploading for others: the limit is per student, checked by the server for the one picked
      // in the upload dialog; the uploader's own submissions do not count here.
      if (this.canUploadForOthers) return statusAllowsUpload;
      return statusAllowsUpload && !this.isRevisionLimitReachedForAssignment(assignment);
    },
    openUploadModalForAssignment(assignment) {
      if (!this.canUploadForOthers && this.isRevisionLimitReachedForAssignment(assignment)) {
        this.eventBus.emit("toast", {
          title: this.$t("assignments.dashboard.toasts.revisionLimitReached.title"),
          message: this.$t("assignments.dashboard.toasts.revisionLimitReached.message", {
            count: this.maxRevisionsForAssignment(assignment) + 1,
          }),
          variant: "warning",
        });
        return;
      }

      if (!this.canUploadSubmissionForAssignment(assignment)) {
        this.eventBus.emit("toast", {
          title: this.$t("assignments.dashboard.toasts.uploadNotAllowed.title"),
          message: this.$t("assignments.dashboard.toasts.uploadNotAllowed.message"),
          variant: "warning",
        });
        return;
      }

      this.$refs.uploadModal.open(assignment.id);
    },
  },
};
</script>

<style scoped>
.submission-done {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  font-size: 0.875rem;
  font-weight: 500;
  color: var(--bs-success-text-emphasis);
}
</style>
