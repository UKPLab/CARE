<template>
  <div>
    <div class="d-flex align-items-center gap-3 flex-wrap mb-3">
      <FormSelect
        :model-value="assignmentFilter"
        :options="assignmentField"
        @update:model-value="$emit('update:assignmentFilter', $event)"
      />
      <FormSelect
        :model-value="statusFilter"
        :options="statusField"
        @update:model-value="$emit('update:statusFilter', $event)"
      />
      <FormSelect
        :model-value="errorFilter"
        :options="errorField"
        @update:model-value="$emit('update:errorFilter', $event)"
      />
    </div>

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
import FormSelect from "@/basic/form/Select.vue";
import BasicTable from "@/basic/Table.vue";
import { withSearch } from "@/basic/dashboard/constants.js";

export default {
  name: "ManageTriggerLogsSelectStep",
  components: { BasicTable, FormSelect },
  props: {
    logs: {
      type: Array,
      required: true,
    },
    statusMaps: {
      type: Object,
      required: true,
    },
    assignmentFilter: {
      type: String,
      required: true,
    },
    statusFilter: {
      type: String,
      required: true,
    },
    errorFilter: {
      type: String,
      required: true,
    },
    modelValue: {
      type: Array,
      required: true,
    },
  },
  emits: [
    "update:modelValue",
    "update:assignmentFilter",
    "update:statusFilter",
    "update:errorFilter",
  ],
  data() {
    return {
      tableOptions: withSearch({ selectableRows: true }),
    };
  },
  computed: {
    assignmentField() {
      const names = new Set();
      for (const row of this.logs) {
        if (row.assignmentName && row.assignmentName !== "-") {
          names.add(row.assignmentName);
        }
      }
      return {
        id: "triggerLogsAssignmentSelect",
        label: this.$t("triggers.logs.manage.filterAssignments"),
        options: [
          { value: "all", name: this.$t("triggers.logs.manage.allAssignments") },
          ...[...names].sort((a, b) => a.localeCompare(b)).map(name => ({ value: name, name })),
        ],
      };
    },
    statusField() {
      const statuses = new Set(this.logs.map(row => row.status).filter(status => status != null));
      return {
        id: "triggerLogsStatusSelect",
        label: this.$t("triggers.logs.manage.filterStatus"),
        options: [
          { value: "all", name: this.$t("triggers.logs.manage.allStatuses") },
          ...[...statuses].sort((a, b) => a - b).map(status => ({
            value: String(status),
            name: this.statusMaps.keyMapping[status] ?? String(status),
          })),
        ],
      };
    },
    errorField() {
      const errors = new Set();
      for (const row of this.logs) {
        if (row.errorSummary) {
          errors.add(row.errorSummary);
        }
      }
      const options = [{ value: "all", name: this.$t("triggers.logs.manage.allErrors") }];
      if (this.logs.some(row => !row.errorSummary)) {
        options.push({ value: "none", name: this.$t("triggers.logs.manage.noError") });
      }
      return {
        id: "triggerLogsErrorSelect",
        label: this.$t("triggers.logs.manage.filterError"),
        options: options.concat([...errors].sort((a, b) => a.localeCompare(b)).map(name => ({ value: name, name }))),
      };
    },
    filteredLogs() {
      return this.logs.filter((row) => {
        if (this.assignmentFilter !== "all" && row.assignmentName !== this.assignmentFilter) {
          return false;
        }
        if (this.statusFilter !== "all" && String(row.status) !== this.statusFilter) {
          return false;
        }
        if (this.errorFilter === "none" && row.errorSummary) {
          return false;
        }
        if (this.errorFilter !== "all" && this.errorFilter !== "none" && row.errorSummary !== this.errorFilter) {
          return false;
        }
        return true;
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
};
</script>
