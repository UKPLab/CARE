<template>
  <Card
    class="dashboard-page"
    :title="$t('dashboard.sessionOverview.title')"
  >
    <template #headerElements>
      <div class="dashboard-filters">
        <div class="form-check form-switch mb-0">
          <input
            id="showOpenStudiesSwitch"
            v-model="filters.showOpenStudies"
            class="form-check-input"
            type="checkbox"
            role="switch"
          >
          <label class="form-check-label" for="showOpenStudiesSwitch">
            {{ $t('dashboard.sessionOverview.showOnlyOpenStudies') }}
          </label>
        </div>
        <BasicFilterDropdown
          v-model="filters.workflowType"
          :label="$t('dashboard.sessionOverview.filterWorkflowType')"
          icon="diagram-3"
          :options="workflowFilterOptions"
        />
      </div>
    </template>
    <template #body>
      <BackendTable
        ref="sessionTable"
        table="study_session"
        :columns="columns"
        :query-scope="sessionQueryScope"
        :query-filter-schema="sessionFilterSchema"
        :query-search-columns="sessionSearchColumns"
        :enrich-row="(row) => enrichSessionRow(row)"
        :options="tableOptions"
        :max-table-height="tableHeight"
        @action="handleAction"
      />
    </template>
  </Card>
</template>

<script>
import BackendTable from "@/basic/BackendTable.vue";
import Card from "@/basic/dashboard/card/Card.vue";
import BasicFilterDropdown from "@/basic/FilterDropdown.vue";
import { DEFAULT_DASHBOARD_TABLE_OPTIONS, DASHBOARD_TABLE_HEIGHT } from "@/basic/dashboard/constants.js";
import { translateMaybeKey } from "@/assets/utils";
import { NUMERIC_OPERATORS_NE } from "@/basic/table/searchTokens.js";

/** Max Step filter value for sessions whose furthest step no longer exists */
const MAX_STEP_NA = "N/A";

/**
 * Dashboard page showing an overview of all study sessions
 *
 * @author: Karim Ouf, Andrii Nikitin
 */
export default {
  name: "SessionOverview",
  components: { Card, BackendTable, BasicFilterDropdown },
  subscribeTable: ["workflow"],
  data() {
    return {
      filters: {
        showOpenStudies: true,
        workflowType: "all"
      },
      // Step numbers present in the current set (DISTINCT on the server).
      maxStepValues: [],
      tableHeight: DASHBOARD_TABLE_HEIGHT,
      tableOptions: {
        ...DEFAULT_DASHBOARD_TABLE_OPTIONS,
        pagination: {
          serverSide: true,
          itemsPerPage: 20,
          total: 0,
        },
        search: true,
        sort: {column: "createdAt", order: "DESC"},
      },
    };
  },

  computed: {
    canReadPrivateInformation() {
      return this.$store.getters["auth/checkRight"]("frontend.dashboard.studies.view.userPrivateInfo");
    },
    columns() {
      const columns = [
        { name: this.$t('dashboard.sessionOverview.columns.studyName'), key: "studyName", sortable: true },
        { name: this.$t('dashboard.sessionOverview.columns.maxStep'), key: "maxStepLabel", sortKey: "maxStep", sortable: true },
        { name: this.$t('common.createdAt'), key: "createdAt", type: "datetime", sortable: true },
        { name: this.$t('common.updatedAt'), key: "updatedAt", type: "datetime", sortable: true },
        { name: this.$t('dashboard.sessionOverview.columns.numberOfSteps'), key: "numSteps", sortable: true },
        {
          name: this.$t('common.status'),
          key: "status",
          type: "badge",
          sortable: true,
          typeOptions: {
            keyMapping: {
              Running: this.$t('common.running'),
              Finished: this.$t('common.finished'),
            },
            classMapping: {
              Running: "badge-care-primary",
              Finished: "bg-success",
            }
          }
        },
      ];
      // User names are injected only for viewers with userPrivateInfo (same gate as Studies).
      if (this.canReadPrivateInformation) {
        columns.splice(1, 0,
          { name: this.$t('common.firstName'), key: "firstName", sortable: true },
          { name: this.$t('common.lastName'), key: "lastName", sortable: true },
        );
      }
      return columns;
    },
    /**
     * Search-bar chips. Mirrors study_session.getQueryTableFilterColumns — the server drops any
     * key it does not know, so a chip added here needs the model too.
     */
    sessionFilterSchema() {
      const schema = {
        maxStep: {
          label: this.$t('dashboard.sessionOverview.columns.maxStep'),
          type: "enum",
          options: [
            ...this.maxStepValues.map((value) => ({value, label: String(value)})),
            {value: MAX_STEP_NA, label: this.$t('common.na')},
          ],
        },
        createdAt: {label: this.$t('common.createdAt'), type: "date"},
        updatedAt: {label: this.$t('common.updatedAt'), type: "date"},
        numSteps: {
          label: this.$t('dashboard.sessionOverview.columns.numberOfSteps'),
          type: "numeric",
          operators: NUMERIC_OPERATORS_NE,
        },
        status: {
          label: this.$t('common.status'),
          type: "enum",
          options: [
            {value: "Running", label: this.$t('common.running')},
            {value: "Finished", label: this.$t('common.finished')},
          ],
        },
      };
      if (this.canReadPrivateInformation) {
        return {
          firstName: {label: this.$t('common.firstName'), type: "text"},
          lastName: {label: this.$t('common.lastName'), type: "text"},
          ...schema,
        };
      }
      return schema;
    },
    /** Free text only on visible text columns; the model also offers owner / submission fields. */
    sessionSearchColumns() {
      const columns = ["studyName", "status"];
      if (this.canReadPrivateInformation) {
        columns.push("firstName", "lastName");
      }
      return columns;
    },
    /** Open/closed studies switch, without the Filter Workflow type value (that one narrows it). */
    baseQueryScope() {
      return {sessionOverview: {openStudies: this.filters.showOpenStudies}};
    },
    sessionQueryScope() {
      if (this.filters.workflowType === "all") {
        return this.baseQueryScope;
      }
      return {
        sessionOverview: {
          ...this.baseQueryScope.sessionOverview,
          workflowId: Number(this.filters.workflowType),
        },
      };
    },
    workflowOptions() {
      return (this.$store.getters["table/workflow/getAll"] || [])
        .map((workflow) => ({
          value: workflow.id,
          name: translateMaybeKey(workflow.name),
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
    },
    workflowFilterOptions() {
      return [
        { value: "all", label: this.$t('dashboard.sessionOverview.allWorkflows') },
        ...this.workflowOptions.map((wf) => ({ value: wf.value.toString(), label: wf.name })),
      ];
    },
  },
  watch: {
    sessionQueryScope: {
      handler() {
        this.loadMaxStepOptions();
      },
      deep: true,
      immediate: true,
    },
  },
  methods: {
    /**
     * Distinct values of one column in the given scope (same row scope as the table).
     * @param {string} column
     * @param {Object} scope
     * @returns {Promise<Array>}
     */
    loadDistinct(column, scope) {
      return new Promise((resolve) => {
        this.$socket.emit("queryTableDistinct", {
          table: "study_session",
          column,
          scope,
        }, (res) => {
          if (!res?.success) {
            console.warn("queryTableDistinct failed", res);
            resolve([]);
            return;
          }
          resolve(res.data?.values || []);
        });
      });
    },
    /** Step numbers of the sessions in the current set, for the Max Step chip. */
    async loadMaxStepOptions() {
      const scopeKey = JSON.stringify(this.sessionQueryScope);
      const values = await this.loadDistinct("maxStep", this.sessionQueryScope);
      if (scopeKey !== JSON.stringify(this.sessionQueryScope)) return;
      this.maxStepValues = values;
    },
    enrichSessionRow(row) {
      // Idempotent: a row that already went through here carries MAX_STEP_NA instead of null.
      const step = row.maxStep === MAX_STEP_NA ? null : (row.maxStep ?? null);
      return {
        ...row,
        // Filter value (number, or N/A like the server's COALESCE); the cell shows maxStepLabel.
        maxStep: step === null ? MAX_STEP_NA : step,
        maxStepLabel: step === null
          ? this.$t('common.na')
          : this.$t('dashboard.sessionOverview.step', { number: step }),
      };
    },
    handleAction({ action, params }) {
      if (action === "openSession") {
        this.openSession(params);
      }
    },
    openSession(session) {
      if (session.hash) {
        this.$router.push("/study/" + session.hash);
      }
    },
  },
};
</script>

<style scoped>
/* Same padding as DashboardListPage. */
:deep(.card-body) {
  padding: 1rem;
}

.dashboard-filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: .5rem 1rem;
}
</style>
