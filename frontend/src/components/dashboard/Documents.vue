<template>
  <Card
    class="dashboard-page"
    :title="$t('documents.title')"
  >
    <template #headerElements>
      <HeaderActions :actions="headerActions">
        <BasicButton
            v-if="canUploadDocument"
            class="btn-primary btn-sm"
            :title="$t('documents.addDocument')"
            :text="$t('documents.uploadDocument')"
            icon="upload"
            @click="$refs.uploadModal.open()"
        />
      </HeaderActions>
    </template>
    <template #body>
      <BackendTable
        ref="documentsBackendTable"
        table="document"
        :columns="columns"
        :query-scope="documentQueryScope"
        :query-scope-matcher="documentScopeMatcher"
        :query-filter-schema="documentFilterSchema"
        :query-search-columns="documentSearchColumns"
        :enrich-row="enrichDocumentRow"
        :options="options"
        :buttons="buttons"
        :max-table-height="tableHeight"
        :empty-action="emptyAction"
        @action="action"
      />
      <EditorDownload ref="editorDownload"/>
    </template>
  </Card>
  <PublishModal ref="publishModal"/>
  <ConfirmModal ref="deleteConf"/>
  <UploadModal v-if="canUploadDocument" ref="uploadModal"/>
  <CreateModal ref="createModal"/>
  <EditModal ref="editModal"/>
  <DownloadPDFModal ref="pdfDownloadModal"/>
</template>

<script>
import PublishModal from "./documents/PublishModal.vue";
import ConfirmModal from "@/basic/modal/ConfirmModal.vue";
import BasicButton from "@/basic/Button.vue";
import UploadModal from "./documents/UploadModal.vue";
import CreateModal from "./documents/CreateModal.vue";
import EditModal from "./documents/EditModal.vue";
import EditorDownload from "@/components/editor/editor/EditorDownload.vue";
import DownloadPDFModal from "./documents/DownloadPDFModal.vue";
import Card from "@/basic/dashboard/card/Card.vue";
import HeaderActions from "@/basic/dashboard/HeaderActions.vue";
import BackendTable from "@/basic/BackendTable.vue";
import { DEFAULT_DASHBOARD_TABLE_OPTIONS, DASHBOARD_TABLE_HEIGHT } from "@/basic/dashboard/constants.js";
import { NUMERIC_OPERATORS } from "@/basic/table/searchTokens.js";
import { isOwnListedDocument } from "@/assets/utils";
import { DASHBOARD_BADGES, dashboardRowAction, confirmSoftDelete } from "@/basic/dashboard/actions.js";

/**
 * Document list component
 *
 * This component loads the user-specific documents from the server
 * and allows to interact with them. The user can delete existing
 * documents or access the annotator view for the respective pdf.
 *
 * Documents come page by page from the server (queryTable on document, scope `ownListed`);
 * nothing is loaded into Vuex. The modals get the table row instead of a store lookup.
 *
 * @author Nils Dycke, Dennis Zyska
 */
export default {
  name: "DashboardDocument",
  components: {
    UploadModal,
    Card,
    HeaderActions,
    BackendTable,
    BasicButton,
    PublishModal,
    ConfirmModal,
    EditModal,
    CreateModal,
    EditorDownload,
    DownloadPDFModal,
  },
  data() {
    return {
      // Mutable: BackendTable writes pagination.total.
      options: {
        ...DEFAULT_DASHBOARD_TABLE_OPTIONS,
        pagination: {
          serverSide: true,
          itemsPerPage: DEFAULT_DASHBOARD_TABLE_OPTIONS.pagination,
          total: 0,
        },
        search: true,
      },
      tableHeight: DASHBOARD_TABLE_HEIGHT,
    };
  },
  computed: {
    canUploadDocument() {
      return this.$store.getters["auth/checkRight"]("frontend.dashboard.documents.upload");
    },
    /** Secondary header buttons; collapse into "..." when the header is too narrow. */
    headerActions() {
      if (!this.showCreateButton) return [];
      return [
        {key: "createDocument", text: this.$t('documents.createDocument'), icon: "file-earmark-plus", onClick: () => this.$refs.createModal.open()},
      ];
    },
    /** Same as the header upload button; offered while the table is empty. */
    emptyAction() {
      if (!this.canUploadDocument) return null;
      return {
        label: this.$t('documents.uploadDocument'),
        icon: "upload",
        handler: () => this.$refs.uploadModal.open(),
      };
    },
    columns() {
      return [
        {name: this.$t('common.id'), key: "id", sortable: true},
        {
          name: this.$t('common.title'),
          key: "name",
          multiline: true,
          width: 5,
          sortable: true,
        },
        {name: this.$t('common.createdAt'), key: "createdAt", type: "datetime", sortable: true},
        // Display cells are formatted copies; sort on the raw value the server sends.
        {name: this.$t('common.type'), key: "typeName", sortable: true, sortKey: "type"},
        {
          name: this.$t('common.public'),
          key: "publicBadge",
          type: "badge",
          sortable: true,
          sortKey: "public",
        },
      ];
    },
    /** The viewer's own listed documents of the current project (Document.ownListedFilter). */
    documentQueryScope() {
      return {ownListed: {projectId: this.projectId}};
    },
    /** Filter chips; mirrors document.getQueryTableFilterColumns (the server drops other keys). */
    documentFilterSchema() {
      return {
        id: {label: this.$t('common.id'), type: "numeric", operators: NUMERIC_OPERATORS},
        createdAt: {label: this.$t('common.createdAt'), type: "date"},
        type: {
          label: this.$t('common.type'),
          type: "enum",
          options: [
            {value: 0, label: this.$t('documents.types.pdf')},
            {value: 1, label: this.$t('documents.types.html')},
            {value: 2, label: this.$t('documents.types.modal')},
          ],
        },
        public: {label: this.$t('common.public'), type: "boolean"},
      };
    },
    documentSearchColumns() {
      return ["id", "name"];
    },
    projectId() {
      return this.$store.getters["settings/getValueAsInt"]("projects.default");
    },
    userId() {
      return this.$store.getters["auth/getUserId"];
    },
    buttons() {
      const buttons = [
        dashboardRowAction("open", {
          title: this.$t('documents.accessDocument'),
          action: "accessDoc",
          stats:{
            documentId: "id",
          }
        }),
        dashboardRowAction("delete", {
          title: this.$t('documents.deleteDocument'),
          action: "deleteDoc",
          filter: [
            {
              key: "canDelete",
              value: true,
            },
          ],
          stats:{
            documentId: "id",
          }
        }),
        dashboardRowAction("publish", {
          title: this.$t('documents.publishDocument'),
          action: "publicDoc",
          filter: [
            {
              key: "uploadedByUserId",
              value: this.userId,
            },
            {
              key: "uploadedByUserId",
              value: null
            }
          ],
          stats:{
            documentId: "id",
          }
        }),
        dashboardRowAction("edit", {
          title: this.$t('documents.renameDocument'),
          action: "renameDoc",
          filter: [
            {
              key: "uploadedByUserId",
              value: this.userId,
            },
            {
              key: "uploadedByUserId",
              value: null
            }
          ],
          stats:{
            documentId: "id",
          }
        }),
      ];
      if (this.showDeltaDownloadButton) {
        buttons.push(dashboardRowAction("exportDelta", {
          title: this.$t('documents.exportDelta'),
          action: "exportDeltaDoc",
          filter: [
            {
              key: "type",
              value: 1,
            }],
          stats: {
            documentId: "id",
          }
        }));
      }
      if (this.showHTMLDownloadButton) {
        buttons.push(dashboardRowAction("exportHtml", {
          title: this.$t('documents.exportHtml'),
          action: "exportHTMLDoc",
          filter: [
            {
              key: "type",
              value: 1,
            }],
          stats: {
            documentId: "id",
          }
        }));
      }
      if (this.showPDFDownloadButton) {
        buttons.push(dashboardRowAction("exportPdf", {
          title: this.$t('documents.downloadPdfWithAnnotations'),
          action: "exportWithAnnotations",
          filter: [
            {
            key: "type",
            value: 0,
          }
        ],
        }));
      }
      return buttons;
    },
    showCreateButton() {
      return this.$store.getters["settings/getValue"]('editor.document.showButtonCreate') === 'true';
    },
    showDeltaDownloadButton() {
      return this.$store.getters["settings/getValue"]('editor.document.showButtonDeltaDownload') === 'true';
    },
    showHTMLDownloadButton() {
      return this.$store.getters["settings/getValue"]('editor.document.showButtonHTMLDownload') === 'true';
    },
    showPDFDownloadButton() {
      return this.$store.getters["settings/getValue"]('editor.document.showButtonPDFDownload') === 'true'
    },
  },
  methods: {
    /**
     * Same rule as the server scope, for live rows (an upload or a publish elsewhere).
     * @param {Object} row raw document row
     * @returns {boolean}
     */
    documentScopeMatcher(row) {
      return isOwnListedDocument(row, this.userId, this.projectId);
    },
    /**
     * Display cells of one row. Raw `type`, `uploadedByUserId` stay on the row for the button filters.
     * @param {Object} d document row
     * @returns {Object}
     */
    enrichDocumentRow(d) {
      const newD = {...d};
      const uploadedByOwner = d.uploadedByUserId === this.userId || d.uploadedByUserId === null;
      newD.canDelete = uploadedByOwner && d.submissionId == null;
      newD.typeName = d.type === 0 ? this.$t('documents.types.pdf') : d.type === 1 ? this.$t('documents.types.html') : this.$t('documents.types.modal');
      newD.publicBadge = {
        class: DASHBOARD_BADGES.publicPrivate[!!newD.public],
        text: newD.public ? this.$t('common.yes') : this.$t('common.no'),
      };
      return newD;
    },
    action(data) {
      switch (data.action) {
        case "accessDoc":
          this.accessDoc(data.params);
          break;
        case "deleteDoc":
          this.deleteDoc(data.params);
          break;
        case "publicDoc":
          this.publishDoc(data.params);
          break;
        case "renameDoc":
          this.renameDoc(data.params);
          break;
        case "exportDeltaDoc":
          this.$refs.editorDownload.exportDeltaDoc(data.params);
          break;
        case "exportHTMLDoc":
          this.$refs.editorDownload.exportHTMLDoc(data.params);
          break;
        case "exportWithAnnotations":
          this.$refs.pdfDownloadModal.open(data.params);
          break;
      }
    },
    async deleteDoc(row) {
      // Studies that use the document in a step, kept up to date on the row by the server
      // (study_step.updateDocumentStudyUsageCount); the full study table is not in Vuex.
      const studyCount = Number(row.studyUsageCount) || 0;
      const warning = studyCount > 0
        ? this.$t('documents.messages.studyWarning', { count: studyCount })
        : "";

      confirmSoftDelete(
        {
          confirmRef: this.$refs.deleteConf,
          socket: this.$socket,
          eventBus: this.eventBus,
        },
        {
          table: "document",
          id: row.id,
          title: this.$t('documents.messages.deleteTitle'),
          message: this.$t('documents.messages.deleteConfirm'),
          warning,
          failTitle: this.$t('errors.documents.deleteFailed'),
        }
      );
    },
    renameDoc(row) {
      this.$refs.editModal.open(row.id, row);
    },
    accessDoc(row) {
      this.$router.push(`/document/${row.hash}`);
    },
    publishDoc(row) {
      this.$refs.publishModal.open(row.id, row);
    },
  },
};
</script>

<style scoped>
/* Same padding as DashboardListPage. */
:deep(.card-body) {
  padding: 1rem;
}
</style>
