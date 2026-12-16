<template>
  <BackendTable
    ref="userTable"
    table="user"
    :columns="columns"
    :query-filter-schema="filterSchema"
    :query-search-columns="searchColumns"
    :options="tableOptions"
    :max-table-height="400"
    @selection-change="onSelectionChange"
  />
</template>

<script>
import BackendTable from "@/basic/BackendTable.vue";
import {NUMERIC_OPERATORS} from "@/basic/table/searchTokens.js";

/**
 * Searchable single-select table of users, used by admins to choose whose
 * submission they are uploading. Server-paged (queryTable on user): the user list is not
 * loaded into Vuex. The model value is the picked row, as an array of one ([] when none).
 */
export default {
  name: "SubmissionUserPicker",
  components: { BackendTable },
  props: {
    modelValue: {
      type: Array,
      default: () => [],
    },
  },
  emits: ["update:modelValue"],
  data() {
    return {
      // Mutable: BackendTable writes pagination.total.
      tableOptions: {
        striped: true,
        hover: true,
        bordered: false,
        borderless: false,
        small: false,
        selectableRows: true,
        singleSelect: true,
        onlyOneRowSelectable: true,
        pagination: {
          serverSide: true,
          itemsPerPage: 10,
          total: 0,
        },
        search: true,
        sort: {column: "id", order: "ASC"},
      },
    };
  },
  computed: {
    columns() {
      return [
        { name: this.$t("dashboard.uploadModal.columns.id"), key: "id", sortable: true },
        { name: this.$t("dashboard.uploadModal.columns.extId"), key: "extId", sortable: true },
        { name: this.$t("dashboard.uploadModal.columns.firstName"), key: "firstName", sortable: true },
        { name: this.$t("dashboard.uploadModal.columns.lastName"), key: "lastName", sortable: true },
        { name: this.$t("dashboard.uploadModal.columns.userName"), key: "userName", sortable: true },
      ];
    },
    canReadPrivateInformation() {
      return this.$store.getters["auth/checkRight"]("frontend.dashboard.studies.view.userPrivateInfo");
    },
    filterSchema() {
      const schema = {
        id: {label: this.$t("dashboard.uploadModal.columns.id"), type: "numeric", operators: NUMERIC_OPERATORS},
        userName: {label: this.$t("dashboard.uploadModal.columns.userName"), type: "text"},
      };
      // Same right as the server (user.getQueryTableFilterColumns) and the reviewer picker.
      if (this.canReadPrivateInformation) {
        Object.assign(schema, {
          extId: {label: this.$t("dashboard.uploadModal.columns.extId"), type: "numeric", operators: NUMERIC_OPERATORS},
          firstName: {label: this.$t("dashboard.uploadModal.columns.firstName"), type: "text"},
          lastName: {label: this.$t("dashboard.uploadModal.columns.lastName"), type: "text"},
        });
      }
      return schema;
    },
    searchColumns() {
      const columns = ["id", "userName"];
      if (this.canReadPrivateInformation) {
        columns.push("extId", "firstName", "lastName");
      }
      return columns;
    },
  },
  mounted() {
    // Coming back to this step: show the user picked before as ticked.
    if (this.modelValue.length > 0) {
      this.$refs.userTable?.applySelection?.({ids: this.modelValue.map((user) => user.id)});
    }
  },
  methods: {
    onSelectionChange() {
      const rows = this.$refs.userTable?.getSelection()?.rows || [];
      this.$emit("update:modelValue", rows.slice(0, 1));
    },
  },
};
</script>
