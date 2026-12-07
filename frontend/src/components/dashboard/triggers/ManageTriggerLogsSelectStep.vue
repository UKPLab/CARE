<template>
  <div>
    <div class="d-flex align-items-center gap-3 flex-wrap mb-3">
      <div class="d-flex align-items-center gap-2">
        <label
          for="triggerLogsAssignmentSelect"
          class="mb-0 fw-bold"
        >
          {{ $t("triggers.logs.manage.filterAssignments") }}
        </label>
        <select
          id="triggerLogsAssignmentSelect"
          :value="assignmentFilter"
          class="form-select form-select-sm w-auto"
          @change="$emit('update:assignmentFilter', $event.target.value)"
        >
          <option value="all">
            {{ $t("triggers.logs.manage.allAssignments") }}
          </option>
          <option
            v-for="name in assignmentOptions"
            :key="name"
            :value="name"
          >
            {{ name }}
          </option>
        </select>
      </div>

      <div class="d-flex align-items-center gap-2">
        <label
          for="triggerLogsStatusSelect"
          class="mb-0 fw-bold"
        >
          {{ $t("triggers.logs.manage.filterStatus") }}
        </label>
        <select
          id="triggerLogsStatusSelect"
          :value="statusFilter"
          class="form-select form-select-sm w-auto"
          @change="$emit('update:statusFilter', $event.target.value)"
        >
          <option value="all">
            {{ $t("triggers.logs.manage.allStatuses") }}
          </option>
          <option
            v-for="status in statusOptions"
            :key="status.value"
            :value="String(status.value)"
          >
            {{ status.label }}
          </option>
        </select>
      </div>

      <div class="d-flex align-items-center gap-2">
        <label
          for="triggerLogsErrorSelect"
          class="mb-0 fw-bold"
        >
          {{ $t("triggers.logs.manage.filterError") }}
        </label>
        <select
          id="triggerLogsErrorSelect"
          :value="errorFilter"
          class="form-select form-select-sm w-auto"
          @change="$emit('update:errorFilter', $event.target.value)"
        >
          <option value="all">
            {{ $t("triggers.logs.manage.allErrors") }}
          </option>
          <option
            v-if="hasRowsWithoutError"
            value="none"
          >
            {{ $t("triggers.logs.manage.noError") }}
          </option>
          <option
            v-for="errorType in errorOptions"
            :key="errorType"
            :value="errorType"
          >
            {{ errorType }}
          </option>
        </select>
      </div>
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
import BasicTable from "@/basic/Table.vue";
import { withSearch } from "@/basic/dashboard/constants.js";

export default {
  name: "ManageTriggerLogsSelectStep",
  components: { BasicTable },
  props: {
    eligibleLogs: {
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
    assignmentOptions() {
      const names = new Set();
      for (const row of this.eligibleLogs) {
        if (row.assignmentName && row.assignmentName !== "-") {
          names.add(row.assignmentName);
        }
      }
      return [...names].sort((a, b) => a.localeCompare(b));
    },
    statusOptions() {
      const seen = new Set();
      const options = [];
      for (const row of this.eligibleLogs) {
        if (row.status == null || seen.has(row.status)) continue;
        seen.add(row.status);
        options.push({
          value: row.status,
          label: this.statusMaps.keyMapping[row.status] ?? String(row.status),
        });
      }
      return options.sort((a, b) => a.value - b.value);
    },
    hasRowsWithoutError() {
      return this.eligibleLogs.some((row) => !row.errorSummary);
    },
    errorOptions() {
      const errors = new Set();
      for (const row of this.eligibleLogs) {
        if (row.errorSummary) {
          errors.add(row.errorSummary);
        }
      }
      return [...errors].sort((a, b) => a.localeCompare(b));
    },
    filteredLogs() {
      return this.eligibleLogs.filter((row) => {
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
