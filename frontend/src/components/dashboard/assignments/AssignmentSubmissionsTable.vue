<template>
  <div>
    <BackendTable
      v-if="assignmentId"
      ref="submissionsTable"
      table="submission"
      :columns="columns"
      :query-filter="queryFilter"
      :query-filter-schema="filterSchema"
      :query-search-columns="searchColumns"
      :enrich-row="enrichRow"
      :options="tableOptions"
      :buttons="tableButtons"
      @action="handleAction"
    />
    <AssignmentUploadModal ref="uploadModal" />
    <ConfirmModal ref="deleteConf" />
  </div>
</template>

<script>
import BackendTable from "@/basic/BackendTable.vue";
import AssignmentUploadModal from "@/components/dashboard/assignments/AssignmentUploadModal.vue";
import ConfirmModal from "@/basic/modal/ConfirmModal.vue";
import { dashboardRowAction } from "@/basic/dashboard/actions.js";
import { DEFAULT_DASHBOARD_TABLE_OPTIONS } from "@/basic/dashboard/constants.js";
import { NUMERIC_OPERATORS } from "@/basic/table/searchTokens.js";
import { resolveApiMessage } from "@/assets/utils";
import { isAssignmentPastDeadline } from "@/assets/assignmentDeadline.js";
import JSZip from "jszip";
import FileSaver from "file-saver";

/**
 * Table displaying submissions for a specific assignment.
 *
 * Server-paged (queryTable on submission, filtered by assignmentId): the submissions, users and
 * documents are no longer loaded into Vuex. The server sends, per row, how often its documents are
 * used in studies (studyUsageCount) and the submitter's name when the viewer may see it; the read
 * rights decide which submissions are listed, as before (all with viewAll, else the own ones).
 * The documents of a submission are only loaded when it is downloaded.
 * Provides actions to download, replace, or delete individual submissions.
 *
 * @author Karim Ouf
 */
export default {
  name: "AssignmentSubmissionsTable",
  components: { BackendTable, AssignmentUploadModal, ConfirmModal },
  props: {
    assignmentId: {
      type: Number,
      required: false,
      default: null,
    },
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
        search: true,
        sort: { column: "createdAt", order: "DESC" },
      },
    };
  },
  computed: {
    columns() {
      return [
        { name: this.$t("submission.dashboard.columns.id"), key: "id", sortable: true },
        { name: this.$t("assignments.dashboard.submissionsTable.columns.name"), key: "name", sortable: true },
        { name: this.$t("submission.dashboard.columns.createdAt"), key: "createdAt", type: "datetime", sortable: true },
        { name: this.$t("assignments.dashboard.submissionsTable.columns.updatedAt"), key: "updatedAt", type: "datetime", sortable: true },
      ];
    },
    queryFilter() {
      return [{ key: "assignmentId", value: this.assignmentId }];
    },
    filterSchema() {
      return {
        id: { label: this.$t("submission.dashboard.columns.id"), type: "numeric", operators: NUMERIC_OPERATORS },
        createdAt: { label: this.$t("submission.dashboard.columns.createdAt"), type: "date" },
        updatedAt: { label: this.$t("assignments.dashboard.submissionsTable.columns.updatedAt"), type: "date" },
      };
    },
    searchColumns() {
      return ["id", "name"];
    },
    hasAdminRights() {
      return this.$store.getters["auth/isAdmin"] || this.$store.getters["auth/checkRight"]("frontend.dashboard.assignments.viewAll");
    },
    isAdmin() {
      return this.$store.getters["auth/isAdmin"];
    },
    canReplaceDeleteSubmissions() {
      return this.$store.getters["auth/checkRight"]("frontend.dashboard.assignments.replaceDeleteSubmissions");
    },
    currentUserId() {
      return this.$store.getters["auth/getUserId"];
    },
    authUser() {
      return this.$store.getters["auth/getUser"] || {};
    },
    assignment() {
      if (!this.assignmentId) {
        return null;
      }
      return this.$store.getters["table/assignment/get"](this.assignmentId);
    },
    /** What the row rights depend on: a change re-enriches the rows in view. */
    assignmentStateKey() {
      const assignment = this.assignment;
      return assignment ? [assignment.closed, assignment.end, assignment.allowReUpload].join("|") : "";
    },
    tableButtons() {
      return [
        dashboardRowAction("download", {
          filter: [{ key: "canDownload", value: true }],
          title: this.$t("submission.dashboard.actions.download"),
          action: "downloadSubmission",
          stats: { submissionId: "id" },
        }),
        dashboardRowAction("replace", {
          filter: [{ key: "canReplace", value: true }],
          title: this.$t("assignments.dashboard.submissionsTable.actions.replace"),
          action: "replaceSubmission",
          stats: { submissionId: "id" },
        }),
        dashboardRowAction("delete", {
          filter: [{ key: "canReplaceDelete", value: true }],
          title: this.$t("assignments.dashboard.submissionsTable.actions.delete"),
          action: "deleteSubmission",
          stats: { submissionId: "id" },
        }),
      ];
    },
  },
  watch: {
    /** Only this table's assignment, not the whole table (its rules drive the row buttons). */
    assignmentId: {
      handler(id) {
        if (id) this.$subscribeAppDataByIds("assignment", [id]);
      },
      immediate: true,
    },
    // Also when the assignment arrives after the first page: rows enriched without it get fresh buttons.
    assignmentStateKey(next, previous) {
      if (next !== previous) {
        this.$refs.submissionsTable?.refetchCurrentWindow?.();
      }
    },
  },
  methods: {
    /**
     * Row rights, the same rules as before; the server row already carries studyUsageCount.
     * @param {Object} submission queryTable row
     * @returns {Object}
     */
    enrichRow(submission) {
      const assignment = this.assignment || {};
      const studyUsageCount = Number(submission.studyUsageCount || 0);
      const isStudyLocked = studyUsageCount > 0;
      const isOpen = assignment.closed === null && !isAssignmentPastDeadline(assignment);
      const canReplaceDelete = ((submission.userId === this.currentUserId && assignment.allowReUpload) || this.canReplaceDeleteSubmissions && !isStudyLocked) && isOpen;
      const ownName = submission.userId === this.currentUserId ? this.authUser?.userName : null;

      return {
        ...submission,
        assignmentId: this.assignmentId,
        canDownload: this.hasAdminRights || (submission.userId === this.currentUserId),
        canReplaceDelete: canReplaceDelete,
        // Admins may also replace (not delete) after the assignment is closed or past its deadline.
        canReplace: canReplaceDelete || (this.isAdmin && !isStudyLocked),
        isStudyLocked,
        studyUsageCount,
        name: submission.name || "-",
        userName: submission.userName || ownName || "unknown",
        group: submission.group ?? "-",
        description: submission.description || "",
      };
    },
    handleAction(data) {
      switch (data.action) {
        case "downloadSubmission":
          this.downloadSubmission(data.params);
          break;
        case "replaceSubmission":
          this.replaceSubmission(data.params);
          break;
        case "deleteSubmission":
          this.deleteSubmission(data.params);
          break;
      }
    },
    async downloadSubmission(submission) {
      try {
        // Only now: the documents of this one submission, not the whole document table.
        await this.$subscribeAppDataByIds("document", [submission.id], "submissionId");
        const docs = this.$store.getters["table/document/getFiltered"](
          (d) => d.submissionId === submission.id && !d.deleted
        ) || [];

        if (docs.length === 0) {
          this.eventBus.emit("toast", {
            title: this.$t("submission.dashboard.toasts.noDocumentsTitle"),
            message: this.$t("submission.dashboard.toasts.noDocumentsMessage"),
            variant: "warning",
          });
          return;
        }

        const zip = new JSZip();
        const userName = submission.userName || "unknown";
        const folderName = `submission_${submission.id}_${userName}`;

        for (const doc of docs) {
          try {
            const response = await new Promise((resolve, reject) => {
              this.$socket.emit("documentGet", { documentId: doc.id }, (res) => {
                if (res.success) {
                  resolve(res.data);
                } else {
                  reject(new Error(resolveApiMessage(res) || this.$t("assignments.dashboard.submissionsTable.toasts.documentFetchFailed")));
                }
              });
            });

            let fileExtension;
            switch (doc.type) {
              case 3:
                fileExtension = ".json";
                break;
              case 4:
                fileExtension = ".zip";
                break;
              default:
                fileExtension = ".pdf";
            }

            const fileName = `${doc.name}${fileExtension}`;

            if (response.file) {
              if (typeof response.file === "string") {
                zip.file(`${folderName}/${fileName}`, response.file, { binary: false });
              } else {
                zip.file(`${folderName}/${fileName}`, response.file, { binary: true });
              }
            }
          } catch (error) {
            this.eventBus.emit("toast", {
              title: this.$t("submission.dashboard.toasts.downloadErrorTitle"),
              message: this.$t("submission.dashboard.toasts.downloadErrorMessage", { name: doc.name, error: error.message }),
              variant: "danger",
            });
          }
        }

        const content = await zip.generateAsync({ type: "blob" });
        FileSaver.saveAs(content, `${folderName}.zip`);

        this.eventBus.emit("toast", {
          title: this.$t("submission.dashboard.toasts.downloadCompleteTitle"),
          message: this.$t("submission.dashboard.toasts.downloadCompleteMessage", {
            id: submission.id,
            count: docs.length,
          }),
          variant: "success",
        });
      } catch (error) {
        this.eventBus.emit("toast", {
          title: this.$t("submission.dashboard.toasts.downloadFailedTitle"),
          message: this.$t("submission.dashboard.toasts.downloadFailedMessage", {
            error: error.message,
          }),
          variant: "danger",
        });
      }
    },
    replaceSubmission(row) {
      if (row.isStudyLocked) {
        this.eventBus.emit("toast", {
          title: this.$t("assignments.dashboard.submissionsTable.toasts.replaceNotAllowed.title"),
          message: this.$t("assignments.dashboard.submissionsTable.toasts.replaceNotAllowed.message"),
          variant: "warning",
        });
        return;
      }

      const assignmentId = row.assignmentId || this.assignmentId;
      if (!assignmentId) {
        this.eventBus.emit("toast", {
          title: this.$t("assignments.dashboard.submissionsTable.toasts.replaceFailed.title"),
          message: this.$t("assignments.dashboard.submissionsTable.toasts.replaceFailed.message"),
          variant: "danger",
        });
        return;
      }
      this.$refs.uploadModal.open(assignmentId, row);
    },
    deleteSubmission(row) {
      if (row.isStudyLocked) {
        this.eventBus.emit("toast", {
          title: this.$t("assignments.dashboard.submissionsTable.toasts.deleteNotAllowed.title"),
          message: this.$t("assignments.dashboard.submissionsTable.toasts.deleteNotAllowed.message"),
          variant: "warning",
        });
        return;
      }

      this.$refs.deleteConf.open(
        this.$t("assignments.dashboard.submissionsTable.confirm.delete.title"),
        this.$t("assignments.dashboard.submissionsTable.confirm.delete.message"),
        "",
        (confirmed) => {
          if (!confirmed) return;

          this.$socket.emit(
            "submissionDelete",
            {
              id: row.id,
              force: true,
            },
            (res) => {
              if (res.success) {
                this.eventBus.emit("toast", {
                  title: this.$t("assignments.dashboard.submissionsTable.toasts.deleteSuccess.title"),
                  message: this.$t("assignments.dashboard.submissionsTable.toasts.deleteSuccess.message"),
                  variant: "success",
                });
              } else {
                this.eventBus.emit("toast", {
                  title: this.$t("assignments.dashboard.submissionsTable.toasts.deleteFailed"),
                  message: resolveApiMessage(res),
                  variant: "danger",
                });
              }
            }
          );
        }
      );
    },
  },
};
</script>
