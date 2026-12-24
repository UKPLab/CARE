<template>
  <Card :title="$t('problemReport.admin.title')">
    <template #headerButtons>
      <BasicButton
        class="btn-primary btn-sm"
        icon="download"
        :text="$t('problemReport.admin.exportCsv')"
        :loading="exporting"
        @click="exportCsv"
      />
    </template>
    <template #body>
      <p class="text-body-secondary small">
        {{ $t('problemReport.admin.description') }}
      </p>
      <BasicTable
        :columns="columns"
        :data="rows"
        :options="options"
        :buttons="buttons"
        :max-table-height="'65vh'"
        @action="onAction"
        @pagination-update="load"
      />
    </template>
  </Card>
  <ProblemReportDetailModal
    v-if="selectedReport"
    ref="detailModal"
    :report="selectedReport"
    @hide="selectedReport = null"
  />
  <ConfirmModal ref="confirmModal" />
</template>

<script>
import BasicButton from "@/basic/Button.vue";
import FileSaver from "file-saver";
import { collectReports, reportsArchive, MISSING_ATTACHMENTS_FILE } from "@/assets/problemReportExport.js";
import BasicTable from "@/basic/Table.vue";
import Card from "@/basic/dashboard/card/Card.vue";
import ConfirmModal from "@/basic/modal/ConfirmModal.vue";
import ProblemReportDetailModal from "@/components/dashboard/problem_reports/ProblemReportDetailModal.vue";
import { dashboardRowAction } from "@/basic/dashboard/actions.js";
import { choiceLabel } from "@/assets/problemReport.js";
import { resolveApiMessage } from "@/assets/utils";

const DESCRIPTION_PREVIEW_LENGTH = 120;

/**
 * Admin page listing problem reports submitted from the floating Report button.
 * Reports are loaded page by page from the backend, which allows administrators only.
 *
 * @author Akash Gundapuneni
 */
export default {
  name: "ProblemReports",
  components: { BasicButton, Card, BasicTable, ConfirmModal, ProblemReportDetailModal },
  data() {
    return {
      reports: [],
      exporting: false,
      selectedReport: null,
      pagination: {
        page: 0,
        limit: 25,
      },
      options: {
        striped: true,
        hover: true,
        bordered: false,
        borderless: false,
        small: false,
        pagination: {
          serverSide: true,
          itemsPerPage: 25,
          itemsPerPageList: [10, 25, 50, 100],
          total: 0,
        },
      },
    };
  },
  computed: {
    columns() {
      return [
        { name: this.$t('problemReport.admin.columns.id'), key: "id", width: 1 },
        { name: this.$t('problemReport.summary.reportedAt'), key: "reportedAt", width: 2 },
        { name: this.$t('problemReport.admin.columns.reporter'), key: "creator_name", width: 1 },
        { name: this.$t('problemReport.summary.problemTypes'), key: "types", width: 2 },
        { name: this.$t('problemReport.admin.columns.blocked'), key: "blockedText", width: 1 },
        { name: this.$t('problemReport.summary.page'), key: "page", width: 2 },
        { name: this.$t('problemReport.summary.description'), key: "descriptionPreview", width: 4 },
        { name: this.$t('problemReport.summary.attachments'), key: "attachmentCount", width: 1 },
      ];
    },
    rows() {
      return this.reports.map((report) => ({
        ...report,
        reportedAt: new Date(report.context?.reportedAt || report.createdAt).toLocaleString(this.$i18n.locale),
        types: (report.problemTypes || []).map((type) => choiceLabel(this.$t, "problemTypes", type)).join(", "),
        blockedText: this.blockedText(report.blocked),
        page: report.context?.page || "",
        descriptionPreview: report.description.length > DESCRIPTION_PREVIEW_LENGTH
          ? `${report.description.slice(0, DESCRIPTION_PREVIEW_LENGTH)}…`
          : report.description,
        attachmentCount: (report.attachments || []).length,
      }));
    },
    buttons() {
      return [
        dashboardRowAction("view", {
          title: this.$t('problemReport.admin.view'),
          action: "viewReport",
        }),
        dashboardRowAction("delete", {
          title: this.$t('problemReport.admin.delete'),
          action: "deleteReport",
        }),
      ];
    },
  },
  mounted() {
    this.load({ page: 0, limit: this.options.pagination.itemsPerPage });
  },
  methods: {
    /**
     * Download all reports and their attachments as one ZIP.
     * Attachments that cannot be downloaded are skipped; a warning toast reports how many.
     * @returns {Promise<void>} Resolves after saving or showing the failure toast.
     */
    async exportCsv() {
      if (this.exporting) return;
      this.exporting = true;
      try {
        const request = (event, payload) => new Promise((resolve, reject) => {
          this.$socket.timeout(30000).emit(event, payload, (error, response) => {
            if (error) reject(new Error(this.$t('problemReport.messages.timeout')));
            else if (!response.success) reject(new Error(resolveApiMessage(response)));
            else resolve(response.data);
          });
        });
        const reports = await collectReports((pagination) => request("problemReportExportPage", pagination));
        const { archive, missing } = await reportsArchive(reports, this.$t,
          (attachment) => request("problemReportAttachmentGet", attachment));
        FileSaver.saveAs(new Blob([archive], { type: "application/zip" }), "problem-reports.zip");
        if (missing.length > 0) {
          this.eventBus.emit("toast", {
            title: this.$t('problemReport.admin.exportIncomplete'),
            message: this.$t('problemReport.admin.exportIncompleteText', { count: missing.length, file: MISSING_ATTACHMENTS_FILE }),
            variant: "warning",
          });
        }
      } catch (error) {
        this.eventBus.emit("toast", {
          title: this.$t('problemReport.admin.exportFailed'),
          message: error.message,
          variant: "danger",
        });
      } finally {
        this.exporting = false;
      }
    },
    /**
     * Load one dashboard page.
     * @param {Object} pagination Zero-based page and limit.
     * @returns {void}
     */
    load(pagination) {
      this.pagination = { page: pagination.page, limit: pagination.limit };
      this.$socket.emit("problemReportGetAll", { page: pagination.page, limit: pagination.limit }, (response) => {
        if (response.success) {
          this.options.pagination.total = response.data.count;
          // If deleting emptied the current page while earlier pages exist, reload the new last page
          // to stay aligned with BasicTable's own page clamp.
          if (response.data.rows.length === 0 && pagination.page > 0 && response.data.count > 0) {
            const limit = pagination.limit > 0 ? pagination.limit : this.options.pagination.itemsPerPage;
            const lastPage = Math.max(0, Math.ceil(response.data.count / limit) - 1);
            if (lastPage !== pagination.page) {
              this.load({ page: lastPage, limit });
              return;
            }
          }
          this.reports = response.data.rows;
        } else {
          this.eventBus.emit("toast", {
            title: this.$t('problemReport.admin.loadFailed'),
            message: resolveApiMessage(response),
            variant: "danger",
          });
        }
      });
    },
    /**
     * Confirm and permanently delete a problem report and its attachments.
     * @param {Object} report Selected table row.
     * @returns {void}
     */
    deleteReport(report) {
      this.$refs.confirmModal.open(
        this.$t('problemReport.admin.deleteTitle'),
        this.$t('problemReport.admin.deleteConfirm', { id: report.id }),
        this.$t('problemReport.admin.deleteWarning'),
        (confirmed) => {
          if (!confirmed) return;
          this.$socket.emit("problemReportDelete", { id: report.id }, (response) => {
            if (response.success) {
              if (this.selectedReport?.id === report.id) {
                this.selectedReport = null;
              }
              this.eventBus.emit("toast", {
                title: this.$t('problemReport.admin.deleted'),
                message: this.$t('problemReport.admin.deletedText', { id: report.id }),
                variant: "success",
              });
              this.load(this.pagination);
            } else {
              this.eventBus.emit("toast", {
                title: this.$t('problemReport.admin.deleteFailed'),
                message: resolveApiMessage(response),
                variant: "danger",
              });
            }
          });
        },
      );
    },
    /**
     * @param {boolean|null} blocked Optional answer.
     * @returns {string} Translated answer or empty text.
     */
    blockedText(blocked) {
      if (blocked === true) {
        return this.$t('problemReport.form.yes');
      }
      if (blocked === false) {
        return this.$t('problemReport.form.no');
      }
      return "";
    },
    /**
     * @param {Object} data Table action and row parameters.
     * @returns {void} Opens or deletes the selected report.
     */
    onAction(data) {
      if (data.action === "viewReport") {
        this.selectedReport = this.reports.find((report) => report.id === data.params.id) || null;
        this.$nextTick(() => this.$refs.detailModal?.open());
      } else if (data.action === "deleteReport") {
        const target = this.reports.find((report) => report.id === data.params.id);
        if (target) {
          this.deleteReport(target);
        }
      }
    },
  },
};
</script>
