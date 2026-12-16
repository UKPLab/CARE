<template>
  <Card :title="$t('sidebar.nav.assignments')">
    <template #headerElements>
      <div class="btn-group gap-2">
        <BasicButton
          class="btn-primary btn-sm"
          :text="$t('assignments.dashboard.buttons.addAssignment')"
          :title="$t('assignments.dashboard.buttons.addAssignment')"
          icon="plus"
          @click="addAssignment"
        />
      </div>
    </template>
    <template #body>
      <BackendTable
        table="assignment"
        :columns="tableColumns"
        :query-scope="assignmentQueryScope"
        :query-scope-matcher="assignmentScopeMatcher"
        :query-filter-schema="assignmentFilterSchema"
        :query-search-columns="assignmentSearchColumns"
        :enrich-row="enrichAssignmentRow"
        :options="tableOptions"
        :buttons="tableButtons"
        :max-table-height="tableHeight"
        @action="action"
      />
    </template>
  </Card>
  <AssignmentModal ref="assignmentModal" />
  <AssignmentSubmissionsModal ref="assignmentSubmissionsModal" />
  <AssignmentMetadataModal ref="assignmentMetadataModal" />
  <ImportModal ref="importModal" />
  <AssignmentConfirmDialog ref="confirmDialog" />
</template>

<script>
import BasicButton from "@/basic/Button.vue";
import AssignmentModal from "@/components/dashboard/assignments/AssignmentModal.vue";
import AssignmentSubmissionsModal from "@/components/dashboard/assignments/AssignmentSubmissionsModal.vue";
import AssignmentMetadataModal from "@/components/dashboard/assignments/AssignmentMetadataModal.vue";
import ImportModal from "@/components/dashboard/submission/ImportModal.vue";
import AssignmentConfirmDialog from "@/components/dashboard/assignments/AssignmentConfirmDialog.vue";
import Card from "@/basic/dashboard/card/Card.vue";
import BackendTable from "@/basic/BackendTable.vue";
import { DEFAULT_DASHBOARD_TABLE_OPTIONS, DASHBOARD_TABLE_HEIGHT } from "@/basic/dashboard/constants.js";
import { NUMERIC_OPERATORS } from "@/basic/table/searchTokens.js";
import { DASHBOARD_BADGES, dashboardRowAction, dashboardRowButton } from "@/basic/dashboard/actions.js";
import { resolveApiMessage } from "@/assets/utils";
import { isAssignmentPastDeadline } from "@/assets/assignmentDeadline.js";

/**
 * Assignments dashboard.
 *
 * Assignments come page by page from the server (queryTable on assignment, scope `listed`);
 * the "Assigned to" names come with each row (`shares`), so no assignment, share or user
 * table is loaded into Vuex. The modals load the assignment they open by id.
 */
export default {
  name: "DashboardAssignments",
  components: {
    Card,
    BackendTable,
    BasicButton,
    AssignmentModal,
    AssignmentSubmissionsModal,
    AssignmentMetadataModal,
    ImportModal,
    AssignmentConfirmDialog,
  },
  data() {
    return {
      // Mutable: BackendTable writes pagination.total.
      tableOptions: {
        ...DEFAULT_DASHBOARD_TABLE_OPTIONS,
        pagination: {
          serverSide: true,
          itemsPerPage: DEFAULT_DASHBOARD_TABLE_OPTIONS.pagination,
          total: 0,
        },
        // Same order as the Vuex list on dev.
        sort: { column: "id", order: "ASC" },
        search: true,
      },
      tableHeight: DASHBOARD_TABLE_HEIGHT,
    };
  },
  computed: {
    tableColumns() {
      const yesNo = { true: this.$t("common.yes"), false: this.$t("common.no") };
      return [
        { name: this.$t("submission.dashboard.columns.id"), key: "id", sortable: true },
        { name: this.$t("common.name"), key: "name", sortable: true },
        {
          name: this.$t("assignments.dashboard.columns.submissionStatus"),
          key: "submissionStatus",
          type: "badge",
          typeOptions: {
            keyMapping: {
              notStarted: this.$t("assignments.dashboard.status.notStarted"),
              open: this.$t("assignments.dashboard.status.open"),
              closed: this.$t("assignments.dashboard.status.closed"),
            },
            classMapping: {
              notStarted: "bg-secondary",
              open: "bg-success",
              closed: "bg-danger",
            },
          },
        },
        { name: this.$t("assignments.dashboard.columns.assignedTo"), key: "assignedRoles" },
        { name: this.$t("assignments.dashboard.columns.maxRevisions"), key: "maxRevisions" },
        {
          name: this.$t("assignments.dashboard.columns.disable"), key: "disable", type: "badge",
          typeOptions: { keyMapping: yesNo, classMapping: { ...DASHBOARD_BADGES.disabled } },
        },
        {
          name: this.$t("assignments.dashboard.columns.allowReUpload"), key: "allowReUpload", type: "badge",
          typeOptions: { keyMapping: yesNo, classMapping: { ...DASHBOARD_BADGES.yesNo } },
        },
        { name: this.$t("assignments.dashboard.columns.parentAssignmentId"), key: "parentAssignmentId" },
      ];
    },
    tableButtons() {
      // Every assignment row button is small and reports the assignment id in its stats.
      const small = { options: { specifiers: { "btn-sm": true } }, stats: { assignmentId: "id" } };
      const editable = [{ key: "canEditAssignment", value: true }];
      return [
        dashboardRowAction("edit", {
          ...small, filter: editable,
          title: this.$t("assignments.dashboard.actions.editAssignment"), action: "editAssignment",
        }),
        dashboardRowAction("delete", {
          ...small, filter: editable,
          title: this.$t("assignments.dashboard.actions.deleteAssignment"), action: "deleteAssignment",
        }),
        dashboardRowAction("submissions", {
          ...small,
          title: this.$t("assignments.dashboard.actions.inspectSubmissions"), action: "inspectSubmissions",
        }),
        dashboardRowButton("upload", {
          ...small, filter: editable,
          title: this.$t("assignments.dashboard.actions.uploadMetadata"), action: "uploadMetadata",
        }),
        dashboardRowAction("enable", {
          ...small, filter: [...editable, { key: "disable", value: true }], filterMode: "and",
          title: this.$t("assignments.dashboard.actions.toggleDisable"), action: "toggleDisable",
        }),
        dashboardRowAction("disable", {
          ...small, filter: [...editable, { key: "disable", value: false }], filterMode: "and",
          title: this.$t("assignments.dashboard.actions.toggleDisable"), action: "toggleDisable",
        }),
        dashboardRowAction("copy", {
          ...small,
          title: this.$t("assignments.dashboard.actions.copyAssignment"), action: "copyAssignment",
        }),
        dashboardRowButton("box-arrow-in-down", {
          ...small, filter: editable,
          title: this.$t("submission.dashboard.buttons.importMoodle"), action: "importMoodle",
        }),
        dashboardRowAction("close", {
          ...small, filter: [{ key: "canCloseAssignment", value: true }],
          title: this.$t("assignments.dashboard.actions.closeAssignment"), action: "closeAssignment",
        }),
      ];
    },
    canViewAllAssignments() {
      return this.$store.getters["auth/checkRight"]("frontend.dashboard.assignments.admin.viewAll");
    },
    canEditAssignments() {
      return this.$store.getters["auth/checkRight"]("frontend.dashboard.assignments.edit");
    },
    userId() {
      return this.$store.getters["auth/getUserId"];
    },
    /** Rows of the dashboard: Assignment.getQueryTableScopeFilter, `listed`. */
    assignmentQueryScope() {
      return { listed: true };
    },
    /** Filter chips; mirrors assignment.getQueryTableFilterColumns (the server drops other keys). */
    assignmentFilterSchema() {
      return {
        id: { label: this.$t("submission.dashboard.columns.id"), type: "numeric", operators: NUMERIC_OPERATORS },
        submissionStatus: {
          label: this.$t("assignments.dashboard.columns.submissionStatus"),
          type: "enum",
          options: [
            { value: "notStarted", label: this.$t("assignments.dashboard.status.notStarted") },
            { value: "open", label: this.$t("assignments.dashboard.status.open") },
            { value: "closed", label: this.$t("assignments.dashboard.status.closed") },
          ],
        },
        // Role and user names, comma-separated like the cell.
        assignedRoles: { label: this.$t("assignments.dashboard.columns.assignedTo"), type: "text", list: true },
        maxRevisions: { label: this.$t("assignments.dashboard.columns.maxRevisions"), type: "numeric", operators: NUMERIC_OPERATORS },
        parentAssignmentId: { label: this.$t("assignments.dashboard.columns.parentAssignmentId"), type: "numeric", operators: NUMERIC_OPERATORS },
        disable: { label: this.$t("assignments.dashboard.columns.disable"), type: "boolean" },
        allowReUpload: { label: this.$t("assignments.dashboard.columns.allowReUpload"), type: "boolean" },
      };
    },
    /** The server keeps only the name keys the viewer may read (getQueryTableSearchColumns). */
    assignmentSearchColumns() {
      return ["id", "name", "assignedRoleNames", "assignedUserNames", "assignedUserFullNames"];
    },
  },
  methods: {
    /**
     * Whether a live row still belongs to this list (same rule as the server scope).
     * @param {Object} row assignment row
     * @returns {boolean}
     */
    assignmentScopeMatcher(row) {
      // Same rule as Assignment.listedFilter: own, or not disabled.
      return this.canViewAllAssignments || row.userId === this.userId || !row.disable;
    },
    /**
     * Display cells and button flags of one row, as the Vuex list built them on dev.
     * "Assigned to" comes from `shares` (role name, or the user name the viewer may read).
     * @param {Object} assignment assignment row with `shares`
     * @returns {Object}
     */
    enrichAssignmentRow(assignment) {
      const assignedRoles = (Array.isArray(assignment.shares) ? assignment.shares : [])
        .map((share) => share.roleName || (share.userId ? this.shareUserLabel(share) : null))
        .filter(Boolean)
        .join(", ") || "-";
      const isOwner = assignment.userId === this.userId;
      const canEditAssignment = isOwner || this.canEditAssignments;
      return {
        ...assignment,
        isOwner,
        canEditAssignment,
        canCloseAssignment: canEditAssignment && !assignment.closed,
        submissionStatus: this.getSubmissionStatus(assignment),
        assignedRoles,
        maxRevisions: assignment.maxRevisions === -1 ? "∞" : (assignment.maxRevisions ?? 0),
      };
    },
    /**
     * @param {Object} share user share with the names the viewer may read
     * @returns {string}
     */
    shareUserLabel(share) {
      return share.userName
        || `${share.firstName || ""} ${share.lastName || ""}`.trim()
        || this.$t("assignments.dashboard.fallback.userLabel", { id: share.userId });
    },
    getSubmissionStatus(assignment) {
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
    addAssignment() {
      this.$refs.assignmentModal.open();
    },
    action(data) {
      switch (data.action) {
        case "editAssignment":
          if (!this.canModify(data.params, this.$t("assignments.dashboard.toasts.noPermissionEdit"))) return;
          this.$refs.assignmentModal.open(data.params.id);
          break;
        case "deleteAssignment":
          this.deleteAssignment(data.params);
          break;
        case "copyAssignment":
          this.copyAssignment(data.params);
          break;
        case "inspectSubmissions":
          this.$refs.assignmentSubmissionsModal.open(data.params.id);
          break;
        case "uploadMetadata":
          this.$refs.assignmentMetadataModal.open(data.params.id);
          break;
        case "importMoodle":
          this.$refs.importModal.open(data.params.id);
          break;
        case "toggleDisable":
          this.toggleDisable(data.params);
          break;
        case "closeAssignment":
          this.closeAssignment(data.params);
          break;
      }
    },
    /**
     * Owners and users with the edit right may change an assignment; everyone else gets a toast.
     * @param {Object} params - Assignment row
     * @param {string} deniedMessage - Toast message when access is denied
     * @returns {boolean} true when the action may proceed
     */
    canModify(params, deniedMessage) {
      if (params.isOwner || this.canEditAssignments) return true;
      this.eventBus.emit("toast", {
        title: this.$t("common.accessDenied"),
        message: deniedMessage,
        variant: "warning",
      });
      return false;
    },
    closeAssignment(params) {
      if (!this.canModify(params, this.$t("assignments.dashboard.toasts.noPermissionClose"))) return;
      this.$refs.confirmDialog.confirmClose(params);
    },
    toggleDisable(params) {
      if (!this.canModify(params, this.$t("assignments.dashboard.toasts.noPermissionDisable"))) return;
      const newDisableState = !params.disable;
      this.$socket.emit(
        "appDataUpdate",
        {
          table: "assignment",
          data: {
            id: params.id,
            disable: newDisableState,
          },
        },
        (result) => {
          if (result.success) {
            this.eventBus.emit("toast", {
              title: this.$t("assignments.dashboard.toasts.updateSuccess.title"),
              message: this.$t("assignments.dashboard.toasts.updateSuccess.message", {
                state: newDisableState ? this.$t("common.disabled") : this.$t("common.enabled"),
              }),
              variant: "success",
            });
          } else {
            this.eventBus.emit("toast", {
              title: this.$t("assignments.dashboard.toasts.updateFailed"),
              message: resolveApiMessage(result),
              variant: "danger",
            });
          }
        }
      );
    },
    deleteAssignment(params) {
      if (!this.canModify(params, this.$t("assignments.dashboard.toasts.noPermissionDelete"))) return;
      this.$refs.confirmDialog.confirmDelete(params);
    },
    copyAssignment(params) {
      if (!params?.id) {
        this.eventBus.emit("toast", {
          title: this.$t("assignments.dashboard.toasts.copyFailed.title"),
          message: this.$t("assignments.dashboard.toasts.copyFailed.message"),
          variant: "danger",
        });
        return;
      }

      this.$refs.assignmentModal.open(params.id, true);
    },
  },
};
</script>
