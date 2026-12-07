<template>
  <div>
    <TableSearch
      class="log-search"
      :model-value="query"
      :schema="filterSchema"
      @update:model-value="$emit('update:query', $event)"
    />
    <BasicTable
      :model-value="modelValue"
      :columns="selectionColumns"
      :data="filteredLogs"
      :options="tableOptions"
      :max-table-height="'50vh'"
      @update:model-value="$emit('update:modelValue', $event)"
    />
  </div>
</template>

<script>
import TableSearch from "@/basic/table/Search.vue";
import BasicTable from "@/basic/Table.vue";
import { DEFAULT_DASHBOARD_TABLE_OPTIONS } from "@/basic/dashboard/constants.js";

// Each log has a single value per qualifier, including error messages that contain commas.
function matchesQualifier(actual, { operator, value }) {
  const values = Array.isArray(value) ? value : [value];
  if (operator === "!=") return !values.includes(actual);
  if (operator === "%") return values.includes(actual);
  return values.every(expected => expected === actual);
}

export default {
  name: "ManageTriggerLogsSelectStep",
  components: { BasicTable, TableSearch },
  props: {
    logs: {
      type: Array,
      required: true,
    },
    statusMaps: {
      type: Object,
      required: true,
    },
    query: {
      type: Object,
      required: true,
    },
    modelValue: {
      type: Array,
      required: true,
    },
  },
  emits: ["update:modelValue", "update:query"],
  data() {
    return {
      tableOptions: { ...DEFAULT_DASHBOARD_TABLE_OPTIONS, selectableRows: true },
    };
  },
  computed: {
    filterSchema() {
      const assignments = new Set(this.logs.map(row => row.assignmentName));
      const errors = new Set(this.logs.map(row => row.errorSummary));
      return {
        assignment: {
          type: "enum",
          label: this.$t("triggers.logs.assignment"),
          options: [...assignments].sort((a, b) => a.localeCompare(b)).map(name => ({
            value: name === "-" ? null : name, label: name,
          })),
        },
        status: {
          type: "enum",
          label: this.$t("triggers.common.status"),
          options: Object.entries(this.statusMaps.keyMapping).map(([value, label]) => ({ value, label })),
        },
        error: {
          type: "enum",
          label: this.$t("triggers.common.error"),
          options: [...errors].sort((a, b) => a.localeCompare(b)).map(error => ({
            value: error || null,
            label: error || this.$t("triggers.logs.manage.noError"),
          })),
        },
      };
    },
    filteredLogs() {
      const search = this.query.search.trim().toLowerCase();
      const filters = Object.entries(this.query.columnFilters);
      return this.logs.filter(row => {
        const fields = {
          assignment: row.assignmentName === "-" ? null : row.assignmentName,
          status: String(row.status),
          error: row.errorSummary || null,
        };
        if (!filters.every(([key, filter]) => matchesQualifier(fields[key], filter))) return false;
        if (!search) return true;
        return [row.triggerName, row.assignmentName, row.userDisplay, this.statusMaps.keyMapping[row.status],
          row.errorDisplay, row.attemptCount, row.startedAt]
          .some(value => value != null && String(value).toLowerCase().includes(search));
      });
    },
    selectionColumns() {
      return [
        { name: this.$t("triggers.common.trigger"), key: "triggerName" },
        { name: this.$t("triggers.logs.assignment"), key: "assignmentName" },
        { name: this.$t("triggers.logs.user"), key: "userDisplay" },
        {
          name: this.$t("triggers.common.status"),
          key: "status",
          type: "badge",
          typeOptions: {
            keyMapping: this.statusMaps.keyMapping,
            classMapping: this.statusMaps.classMapping,
          },
        },
        { name: this.$t("triggers.common.error"), key: "errorDisplay", multiline: true },
        { name: this.$t("triggers.logs.attempts"), key: "attemptCount" },
        { name: this.$t("triggers.logs.started"), key: "startedAt", type: "datetime" },
      ];
    },
  },
  watch: {
    filteredLogs(rows) {
      if (!this.modelValue.length) return;
      const visibleIds = new Set(rows.map(row => row.id));
      const selected = this.modelValue.filter(row => visibleIds.has(row.id));
      if (selected.length !== this.modelValue.length) this.$emit("update:modelValue", selected);
    },
  },
};
</script>

<style scoped>
.log-search :deep(.token-suggestions) {
  left: min(var(--token-menu-left, 0px), max(0px, 100% - 24rem));
  max-width: min(24rem, 100%);
}

.log-search :deep(.token-suggestion),
.log-search :deep(.token-chip) {
  max-width: 100%;
  white-space: normal;
  overflow-wrap: anywhere;
}
</style>
