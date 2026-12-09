<template>
  <div>
    <div v-if="bulk" class="form-check mb-2">
      <input
        id="filterHasDocumentsCheckbox"
        v-model="filterHasDocuments"
        class="form-check-input"
        type="checkbox"
      >
      <label class="form-check-label" for="filterHasDocumentsCheckbox">
        {{ $t("dashboard.study.filterUsersWithDocuments") }}
      </label>
      <br>
      <input
        id="filterSelectedDocumentsCheckbox"
        v-model="filterSelectedDocuments"
        class="form-check-input"
        type="checkbox"
      >
      <label class="form-check-label" for="filterSelectedDocumentsCheckbox">
        {{ $t("dashboard.study.filterUsersFromPreviousDocuments") }}
      </label>
    </div>
    <BackendTable
      ref="reviewerTable"
      table="user"
      :columns="reviewerTableColumns"
      :query-scope="reviewerQueryScope"
      :query-filter-schema="reviewerFilterSchema"
      :query-search-columns="reviewerSearchColumns"
      :options="reviewerTableOptions"
      :max-table-height="'50vh'"
      @selection-change="onSelectionChange"
    />
  </div>
</template>

<script>
import BackendTable from "@/basic/BackendTable.vue";
import {NUMERIC_OPERATORS} from "@/basic/table/searchTokens.js";
import {
  applySavedSelection,
  cloneSelection,
  emptySelection,
  selectionRestoreInfo,
} from "@/basic/table/emptySelection.js";

/**
 * Step component for selecting which users will act as reviewers in the assignment.
 * Displays a filterable, selectable table of all users with optional filters to
 * show only users who have documents or users from previously selected assignments.
 * State is persisted via modalValue so navigating back restores the selection.
 * @author: Dennis Zyska, Alexander Bürkle, Linyin Huang, Karim Ouf
 */
export default {
  name: "ReviewerSelectionStep",
  components: { BackendTable },
  inject: {
    assignmentType: {from: "assignmentType", default: "document"},
  },
  props: {
    bulk: {
      type: Boolean,
      default: true,
    },
    /** Session / submission / document BackendTable getSelection() snapshot. */
    assignmentSelection: {
      type: Object,
      default: null,
    },
    /** Owner ids of explicitly picked rows; used only when no selection snapshot is passed. */
    selectedAssignmentUserIds: {
      type: Array,
      default: () => [],
    },
    initialSelection: {
      type: Object,
      default: null,
    },
  },
  emits: ["update:selection", "update:isValid"],
  data() {
    return {
      filterHasDocuments: false,
      filterSelectedDocuments: false,
      selection: emptySelection(),
    };
  },
  computed: {
    reviewerTableOptions() {
      return {
        striped: true,
        hover: true,
        bordered: false,
        borderless: false,
        small: false,
        selectableRows: true,
        singleSelect: false,
        onlyOneRowSelectable: false,
        pagination: {
          serverSide: true,
          itemsPerPage: 10,
          total: 0,
        },
        search: true,
        sort: {column: "id", order: "ASC"},
      };
    },
    canReadPrivateInformation() {
      return this.$store.getters["auth/checkRight"]("frontend.dashboard.studies.view.userPrivateInfo");
    },
    roleOptions() {
      const names = (this.$store.getters["admin/getSystemRoles"] || []).map((role) => role.name);
      return [...new Set(names)].map((name) => ({value: name, label: name}));
    },
    reviewerTableColumns() {
      const columns = [
        {name: this.$t("common.id"), key: "id"},
      ];
      if (this.canReadPrivateInformation) {
        columns.push(
          {name: this.$t("dashboard.projects.extId"), key: "extId"},
          {name: this.$t("common.firstName"), key: "firstName"},
          {name: this.$t("common.lastName"), key: "lastName"},
        );
      }
      columns.push(
        {name: this.$t("dashboard.projects.numberOfAssignments"), key: "studySessions"},
        {name: this.$t("dashboard.study.documents"), key: "documents"},
        {name: this.$t("dashboard.study.roles"), key: "rolesNames"},
      );
      return columns;
    },
    reviewerFilterSchema() {
      const schema = {
        id: {
          label: this.$t("common.id"),
          type: "numeric",
          operators: NUMERIC_OPERATORS,
        },
      };
      if (this.canReadPrivateInformation) {
        schema.extId = {
          label: this.$t("dashboard.projects.extId"),
          type: "numeric",
          operators: NUMERIC_OPERATORS,
        };
      }
      Object.assign(schema, {
        studySessions: {
          label: this.$t("dashboard.projects.numberOfAssignments"),
          type: "numeric",
          operators: NUMERIC_OPERATORS,
        },
        documents: {
          label: this.$t("dashboard.study.documents"),
          type: "numeric",
          operators: NUMERIC_OPERATORS,
        },
        // A user's roles in one cell: `is not` excludes users with that role (user.getQueryTableFilterColumns).
        // Roles are picked from the system roles; picking Roles again adds to the same chip.
        // Same operators as the former text column (enum alone would drop `~`).
        rolesNames: {
          label: this.$t("dashboard.study.roles"),
          type: "enum",
          list: true,
          operators: ["=", "!=", "~", "%"],
          options: this.roleOptions,
        },
      });
      return schema;
    },
    reviewerSearchColumns() {
      const columns = ["id"];
      if (this.canReadPrivateInformation) {
        columns.push("extId", "firstName", "lastName");
      }
      columns.push("studySessions", "documents", "rolesNames");
      return columns;
    },
    reviewerQueryScope() {
      const assignmentReviewer = {};
      if (this.filterHasDocuments) {
        assignmentReviewer.hasDocuments = true;
      }
      if (this.filterSelectedDocuments) {
        // The server resolves these rows again and takes the users behind them.
        const sourceKey = {
          study_session: "fromSessions",
          submission: "fromSubmissions",
          document: "fromDocuments",
        }[this.assignmentType];
        if (sourceKey && this.assignmentSelection) {
          // Key order matters: restoreSelection compares scopes with JSON.stringify.
          assignmentReviewer[sourceKey] = {
            allMatching: this.assignmentSelection.allMatching,
            excludeIds: this.assignmentSelection.excludeIds || [],
            ids: this.assignmentSelection.ids || [],
            filter: this.assignmentSelection.filter || [],
            query: this.assignmentSelection.query || {},
            scope: this.assignmentSelection.scope || null,
          };
        } else if (this.selectedAssignmentUserIds.length > 0) {
          assignmentReviewer.userIds = this.selectedAssignmentUserIds;
        } else {
          assignmentReviewer.userIds = [];
        }
      }
      if (Object.keys(assignmentReviewer).length === 0) {
        return {assignmentReviewer: {}};
      }
      return {assignmentReviewer};
    },
    isValid() {
      return this.selection.count > 0;
    },
  },
  watch: {
    isValid(val) {
      this.$emit("update:isValid", val);
    },
    filterHasDocuments() {
      if (this._restoring) return;
      this.resetEmittedSelection();
    },
    filterSelectedDocuments() {
      if (this._restoring) return;
      this.resetEmittedSelection();
    },
    assignmentSelection: {
      handler() {
        if (this.filterSelectedDocuments) {
          this.resetEmittedSelection();
        }
      },
      deep: true,
    },
  },
  mounted() {
    this.restoreSelection();
    this.$emit("update:isValid", this.isValid);
  },
  methods: {
    restoreSelection() {
      const saved = this.initialSelection;
      const restore = selectionRestoreInfo(saved);
      if (!restore) return;

      const ar = saved.scope?.assignmentReviewer || {};
      this._restoring = true;
      this.filterHasDocuments = !!ar.hasDocuments;
      this.filterSelectedDocuments = !!(ar.fromSessions || ar.fromSubmissions || ar.fromDocuments || ar.userIds);
      // Flags are local data and remount as false. Put them back, then compare the
      // scope they produce with the saved one. A different document/session list
      // is a fresh page: clear the flags, checks, search, and chips.
      const sameScope = JSON.stringify(saved.scope ?? null) === JSON.stringify(this.reviewerQueryScope ?? null);
      if (!sameScope) {
        this.filterHasDocuments = false;
        this.filterSelectedDocuments = false;
        this._restoring = false;
        this.selection = emptySelection();
        this.$emit("update:selection", emptySelection());
        this.$emit("update:isValid", false);
        return;
      }
      this.$nextTick(() => {
        this._restoring = false;
        const table = this.$refs.reviewerTable;
        applySavedSelection(table, saved, restore);
        this.selection = cloneSelection(table?.getSelection?.());
        this.$emit("update:selection", this.selection);
        this.$emit("update:isValid", this.isValid);
      });
    },
    resetEmittedSelection() {
      this.$refs.reviewerTable?.resetSelection?.();
      const query = this.$refs.reviewerTable?.getSelection?.()?.query || {};
      this.selection = {...emptySelection(), query};
      this.$emit("update:selection", this.selection);
      this.$emit("update:isValid", false);
    },
    onSelectionChange() {
      this.selection = cloneSelection(this.$refs.reviewerTable?.getSelection());
      this.$emit("update:selection", this.selection);
    },
    getSelection() {
      const live = this.$refs.reviewerTable?.getSelection();
      return live ? {...live} : {...this.selection};
    },
  },
};
</script>
