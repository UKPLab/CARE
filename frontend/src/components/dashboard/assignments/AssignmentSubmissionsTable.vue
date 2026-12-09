<template>
  <div>
    <BasicTable
      :columns="columns"
      :data="tableRows"
      :options="tableOptions"
      :buttons="tableButtons"
      @action="handleAction"
    />
    <AssignmentUploadModal ref="uploadModal" />
    <ConfirmModal ref="deleteConf" />
  </div>
</template>

<script>
import BasicTable from "@/basic/Table.vue";
import AssignmentUploadModal from "@/components/dashboard/assignments/AssignmentUploadModal.vue";
import ConfirmModal from "@/basic/modal/ConfirmModal.vue";
import { dashboardRowAction } from "@/basic/dashboard/actions.js";
import { withSearch } from "@/basic/dashboard/constants.js";
import { resolveApiMessage } from "@/assets/utils";
import { isAssignmentPastDeadline } from "@/assets/assignmentDeadline.js";
import JSZip from "jszip";
import FileSaver from "file-saver";

/**
 * Table displaying submissions for a specific assignment.
 *
 * Can be used standalone via the assignmentId prop or with pre-fetched rows.
 * Shows submission metadata (name, creation date, last update) and
 * provides actions to download, replace, or delete individual submissions.
 * Supports bulk download as a ZIP archive.
 *
 * @author Karim Ouf
 */
export default {
  name: "AssignmentSubmissionsTable",
  components: { BasicTable, AssignmentUploadModal, ConfirmModal },
  subscribeTable: ["submission", "user", "document", "assignment"],
  props: {
    rows: {
      type: Array,
      required: false,
      default: () => [],
    },
    assignmentId: {
      type: Number,
      required: false,
      default: null,
    },
  },
  data() {
    return {
      tableOptions: withSearch(),
    };
  },
  computed: {
    columns() {
      return [
        { name: this.$t("submission.dashboard.columns.id"), key: "id" },
        { name: this.$t("assignments.dashboard.submissionsTable.columns.name"), key: "name" },
        { name: this.$t("submission.dashboard.columns.createdAt"), key: "createdAt", type: "datetime" },
        { name: this.$t("assignments.dashboard.submissionsTable.columns.updatedAt"), key: "updatedAt", type: "datetime" },
      ];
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
    tableRows() {
      if (!this.assignmentId) {
        return this.rows;
      }

      const submissions = this.$store.getters["table/submission/getFiltered"](
        (submission) => submission.assignmentId === this.assignmentId && !submission.deleted
      ) || [];
      
      // Documents grouped by submission in one pass: a getFiltered per submission scanned the
      // whole document table for every row (submissions x documents).
      const wanted = new Set(submissions.map((submission) => submission.id));
      const documentsBySubmission = new Map();
      for (const document of this.$store.getters["table/document/getAll"] || []) {
        if (document.deleted || !wanted.has(document.submissionId)) continue;
        const list = documentsBySubmission.get(document.submissionId);
        if (list) list.push(document);
        else documentsBySubmission.set(document.submissionId, [document]);
      }

      return submissions
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
        .map((submission) => {
          const user = this.$store.getters["table/user/get"](submission.userId);
          const submissionDocuments = documentsBySubmission.get(submission.id) || [];
        
          const studyUsageCount = submissionDocuments
            .reduce((total, document) => total + Number(document.studyUsageCount || 0), 0);
          const isStudyLocked = studyUsageCount > 0;
          const isOpen = this.assignment.closed === null && !isAssignmentPastDeadline(this.assignment);
          const canReplaceDelete = ((submission.userId === this.currentUserId && this.assignment.allowReUpload) || this.canReplaceDeleteSubmissions && !isStudyLocked) && isOpen;

          return {
            id: submission.id,
            userId: submission.userId,
            assignmentId: this.assignmentId,
            canDownload: this.hasAdminRights || (submission.userId === this.currentUserId),
            canReplaceDelete: canReplaceDelete,
            // Admins may also replace (not delete) after the assignment is closed or past its deadline.
            canReplace: canReplaceDelete || (this.isAdmin && !isStudyLocked),
            isStudyLocked,
            studyUsageCount,
            name: submission.name || "-",
            userName: user?.userName || this.authUser?.userName || "unknown",
            group: submission.group ?? "-",
            description: submission.description || "",
            createdAt: submission.createdAt,
            updatedAt: submission.updatedAt,
          };
        });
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
  methods: {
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
