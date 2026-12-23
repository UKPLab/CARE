<template>
  <div>
    <template v-if="isSessionType">
      <SessionSelectionTable
          v-if="queryScope"
          ref="sessionTable"
          :query-scope="queryScope"
          :bulk="bulk"
          @selection-change="onSessionSelectionChange"
      />
      <p v-else class="text-muted">
        {{ $t("dashboard.study.selectTargetWorkflow") }}
      </p>
    </template>
    <SubmissionSelectionTable
        v-else-if="isSubmissionType"
        ref="submissionTable"
        :bulk="bulk"
        @selection-change="onSubmissionSelectionChange"
    />
    <BackendTable
        v-else
        ref="documentTable"
        table="document"
        :columns="documentsTableColumns"
        :query-scope="documentQueryScope"
        :query-filter-schema="documentFilterSchema"
        :query-search-columns="documentSearchColumns"
        :enrich-row="enrichDocumentRow"
        :options="documentTableOptions"
        :max-table-height="'50vh'"
        @selection-change="onDocumentSelectionChange"
    />
  </div>
</template>

<script>
import BackendTable from "@/basic/BackendTable.vue";
import {NUMERIC_OPERATORS} from "@/basic/table/searchTokens.js";
import SessionSelectionTable from "./SessionSelectionTable.vue";
import SubmissionSelectionTable from "./SubmissionSelectionTable.vue";
import {
  applySavedSelection,
  cloneSelection,
  emptySelection,
  selectionRestoreInfo,
} from "@/basic/table/emptySelection.js";

/**
 * Step component for selecting the items to be assigned in the bulk assignment wizard.
 * Renders a selectable table of documents, submissions, or study sessions depending
 * on the assignment type chosen in the template step. Supports both single-select
 * (for single assignment flow) and multi-select (for bulk flow).
 * Documents, submissions and sessions use BackendTable / queryTable; nothing is loaded into Vuex.
 * @author: Dennis Zyska, Alexander Bürkle, Linyin Huang, Karim Ouf
 */
export default {
  name: "AssignmentSelectionStep",
  components: { BackendTable, SessionSelectionTable, SubmissionSelectionTable },
  inject: {
    assignmentType: {type: String, required: false, default: "document"},
    bulk: {type: Boolean, required: false, default: true},
    targetWorkflowId: {required: false, default: null},
  },
  props: {
    modalValue: {
      type: Array,
      default: () => [],
    },
    initialSelection: {
      type: Object,
      default: null,
    },
  },
  emits: [
    "update:modalValue",
    "update:selectedAssignmentUserIds",
    "update:selection",
    "update:isValid",
  ],
  data() {
    return {
      sessionSelection: emptySelection(),
      documentSelection: emptySelection(),
      submissionSelection: emptySelection(),
    };
  },
  computed: {
    isSessionType() {
      return this.assignmentType === "study_session";
    },
    isSubmissionType() {
      return this.assignmentType === "submission";
    },
    isDocumentType() {
      return !this.isSessionType && !this.isSubmissionType;
    },
    queryScope() {
      if (!this.isSessionType || !this.targetWorkflowId) {
        return null;
      }
      return {assignmentBulk: {workflowId: this.targetWorkflowId}};
    },
    documentTableOptions() {
      return {
        striped: true,
        hover: true,
        bordered: false,
        borderless: false,
        small: false,
        selectableRows: true,
        singleSelect: !this.bulk,
        onlyOneRowSelectable: !this.bulk,
        pagination: {
          serverSide: true,
          itemsPerPage: 10,
          total: 0,
        },
        search: true,
        sort: {column: "id", order: "ASC"},
      };
    },
    canReadPublicInformation() {
      return this.$store.getters["auth/checkRight"]("frontend.dashboard.studies.view.userPublicInfo");
    },
    canReadPrivateInformation() {
      return this.$store.getters["auth/checkRight"]("frontend.dashboard.studies.view.userPrivateInfo");
    },
    /** PDFs ready for review (Document.assignmentDocumentFilter), resolved on the server. */
    documentQueryScope() {
      return {assignmentDocuments: true};
    },
    /** Filter chips; mirrors document.getQueryTableFilterColumns (owner names need the same rights). */
    documentFilterSchema() {
      const schema = {
        id: {label: this.$t("common.id"), type: "numeric", operators: NUMERIC_OPERATORS},
      };
      if (this.canReadPublicInformation) {
        schema.userName = {label: this.$t("common.userName"), type: "text"};
      }
      if (this.canReadPrivateInformation) {
        schema.firstName = {label: this.$t("common.firstName"), type: "text"};
        schema.lastName = {label: this.$t("common.lastName"), type: "text"};
      }
      schema.createdAt = {label: this.$t("common.createdAt"), type: "date"};
      return schema;
    },
    documentSearchColumns() {
      const columns = ["id", "name"];
      if (this.canReadPublicInformation) {
        columns.push("userName");
      }
      if (this.canReadPrivateInformation) {
        columns.push("firstName", "lastName");
      }
      return columns;
    },
    documentsTableColumns() {
      return [
        {name: this.$t("common.id"), key: "id", sortable: true},
        {name: this.$t("dashboard.study.typeDocument"), key: "name", sortable: true},
        {name: this.$t("common.firstName"), key: "firstName"},
        {name: this.$t("common.lastName"), key: "lastName"},
      ];
    },
    selectedAssignmentUserIds() {
      return (this.documentSelection.rows || [])
          .map((assignment) => assignment.userId)
          .filter((userId) => userId != null);
    },
    isValid() {
      if (this.isSessionType) {
        return this.bulk ? this.sessionSelection.count > 0 : this.sessionSelection.count === 1;
      }
      if (this.isSubmissionType) {
        return this.bulk ? this.submissionSelection.count > 0 : this.submissionSelection.count === 1;
      }
      return this.bulk ? this.documentSelection.count > 0 : this.documentSelection.count === 1;
    },
  },
  watch: {
    isValid(val) {
      this.$emit("update:isValid", val);
    },
    targetWorkflowId() {
      if (!this.isSessionType) return;
      this.sessionSelection = emptySelection();
      this.$emit("update:selection", this.sessionSelection);
    },
  },
  mounted() {
    this.restoreSessionSelection();
    this.restoreSubmissionSelection();
    this.restoreDocumentSelection();
    this.$emit("update:isValid", this.isValid);
  },
  methods: {
    restoreSessionSelection() {
      const saved = this.initialSelection;
      if (!this.isSessionType || !saved) return;
      const restore = selectionRestoreInfo(saved);
      if (!restore) return;
      // Workflow (query scope) can change while this step is unmounted.
      // A different list is a fresh page: no checks, no search, no chips.
      const sameScope = JSON.stringify(saved.scope ?? null) === JSON.stringify(this.queryScope ?? null);
      if (!sameScope) {
        this.sessionSelection = emptySelection();
        this.$emit("update:selection", emptySelection());
        this.$emit("update:isValid", false);
        return;
      }
      this.$nextTick(() => {
        const table = this.$refs.sessionTable;
        applySavedSelection(table, saved, restore);
        this.sessionSelection = cloneSelection(table?.getSelection?.());
        this.$emit("update:selection", this.sessionSelection);
        this.$emit("update:isValid", this.isValid);
      });
    },
    onSessionSelectionChange() {
      this.sessionSelection = cloneSelection(this.$refs.sessionTable?.getSelection());
      this.$emit("update:selection", this.sessionSelection);
    },
    slimSubmission(row) {
      return {
        id: row.id,
        userId: row.userId,
        name: row.name ?? null,
        userName: row.userName ?? null,
        firstName: row.firstName ?? null,
        lastName: row.lastName ?? null,
        createdAt: row.createdAt ?? null,
      };
    },
    publishSubmissionSelection(selection) {
      const raw = cloneSelection(selection);
      const rows = (raw.rows || []).map((row) => this.slimSubmission(row));
      const slim = {...raw, rows};
      this.submissionSelection = slim;
      this.$emit("update:selection", slim);
      this.$emit("update:modalValue", raw.allMatching ? [] : rows);
      this.$emit("update:isValid", this.isValid);
    },
    restoreSubmissionSelection() {
      const saved = this.initialSelection;
      if (!this.isSubmissionType || !saved) return;
      const restore = selectionRestoreInfo(saved);
      if (!restore) return;
      this.$nextTick(() => {
        const table = this.$refs.submissionTable;
        applySavedSelection(table, saved, restore);
        this.publishSubmissionSelection(table?.getSelection?.() || saved);
      });
    },
    onSubmissionSelectionChange() {
      this.publishSubmissionSelection(this.$refs.submissionTable?.getSelection());
    },
    /**
     * Display cells of a document row: owner names fall back to "unknown" as before.
     * @param {Object} row document row
     * @returns {Object}
     */
    enrichDocumentRow(row) {
      return {
        ...row,
        firstName: row.firstName || this.$t("common.unknown"),
        lastName: row.lastName || this.$t("common.unknown"),
      };
    },
    /** Columns the wizard keeps for a picked document (confirmation summary, distribution). */
    slimDocument(row) {
      return {
        id: row.id,
        userId: row.userId,
        name: row.name ?? null,
        userName: row.userName ?? null,
        firstName: row.firstName ?? null,
        lastName: row.lastName ?? null,
      };
    },
    publishDocumentSelection(selection) {
      const raw = cloneSelection(selection);
      const rows = (raw.rows || []).map((row) => this.slimDocument(row));
      const slim = {...raw, rows};
      this.documentSelection = slim;
      this.$emit("update:selection", slim);
      // Select-all has no rows on the client; the modal resolves them before Distribution.
      this.$emit("update:modalValue", raw.allMatching ? [] : rows);
      this.$emit("update:selectedAssignmentUserIds", this.selectedAssignmentUserIds);
      this.$emit("update:isValid", this.isValid);
    },
    restoreDocumentSelection() {
      const saved = this.initialSelection;
      if (!this.isDocumentType || !saved) return;
      const restore = selectionRestoreInfo(saved);
      if (!restore) return;
      this.$nextTick(() => {
        const table = this.$refs.documentTable;
        applySavedSelection(table, saved, restore);
        this.publishDocumentSelection(table?.getSelection?.() || saved);
      });
    },
    onDocumentSelectionChange() {
      this.publishDocumentSelection(this.$refs.documentTable?.getSelection());
    },
    getSelection() {
      if (this.isDocumentType) {
        const live = this.$refs.documentTable?.getSelection();
        if (!live) return {...this.documentSelection};
        const rows = (live.rows || []).map((row) => this.slimDocument(row));
        return {...live, rows};
      }
      if (this.isSubmissionType) {
        const live = this.$refs.submissionTable?.getSelection();
        if (!live) return {...this.submissionSelection};
        const rows = (live.rows || []).map((row) => this.slimSubmission(row));
        return {...live, rows};
      }
      const live = this.$refs.sessionTable?.getSelection();
      return live ? {...live} : {...this.sessionSelection};
    },
  },
};
</script>
