<template>
  <BasicCard :title="$t('assessmentManagement.title')">
    <template #body>
      <ul class="nav nav-tabs mb-3">
        <li
          v-for="tab in tabs"
          :key="tab.key"
          class="nav-item"
        >
          <BasicButton
            class="nav-link"
            :class="{ active: activeTab === tab.key }"
            @click="activeTab = tab.key"
          >
            {{ tab.label }}
            <span class="badge bg-secondary ms-1">{{ tab.rows.length }}</span>
          </BasicButton>
        </li>
      </ul>
      <AssessmentTablePanel
        :key="activeTab"
        :title="current.panelTitle"
        :add-label="current.addLabel"
        :columns="current.columns"
        :data="current.rows"
        :buttons="rowButtons"
        :loading="current.loading"
        :error="current.error"
        :empty-text="current.emptyText"
        :import-label="current.kind === 'assessment' ? $t('assessmentManagement.actions.import') : ''"
        @add="openCreate"
        @import="$refs.importModal.open(null, null)"
        @action="onAction"
        @retry="loadVersioned(current.kind)"
      />
    </template>
  </BasicCard>

  <AssessmentModal
    ref="assessmentModal"
    @saved="loadVersioned('assessment', { force: true })"
  />
  <OverviewModal ref="overviewModal" />
  <RubricModal
    ref="rubricModal"
    @saved="loadVersioned('rubric', { force: true })"
  />
  <CriterionModal
    ref="criterionModal"
    @saved="loadVersioned('criterion', { force: true })"
  />
  <!-- Import of assessment definitions: the generic import modal parses the file, this page sends it -->
  <ImportFormatModal
    ref="importModal"
    :title="$t('assessmentManagement.assessment.importTitle')"
    :columns="importColumns"
    :labels="importLabels"
    :extensions="['.json']"
    @items-selected="importDefinitions"
  />
  <!-- Versions modals: the read-only view of a version opens in the modal placed inside, so it nests above it -->
  <VersionsModal
    ref="assessmentVersionsModal"
    kind="assessment"
    kind-label="assessmentManagement.kinds.assessment"
    exportable
    overviewable
    @export="exportDefinition($event.id)"
    @overview="$refs.assessmentVersionOverview.open('assessment', $event.id)"
    @view="viewVersion('assessment', $event)"
    @changed="loadVersioned('assessment', { force: true })"
  >
    <AssessmentModal ref="assessmentViewModal" />
    <OverviewModal ref="assessmentVersionOverview" />
  </VersionsModal>
  <VersionsModal
    ref="rubricVersionsModal"
    kind="rubric"
    kind-label="assessmentManagement.kinds.rubric"
    overviewable
    @overview="$refs.rubricVersionOverview.open('rubric', $event.id)"
    @view="viewVersion('rubric', $event)"
    @changed="loadVersioned('rubric', { force: true })"
  >
    <RubricModal ref="rubricViewModal" />
    <OverviewModal ref="rubricVersionOverview" />
  </VersionsModal>
  <VersionsModal
    ref="criterionVersionsModal"
    kind="criterion"
    kind-label="assessmentManagement.kinds.criterion"
    overviewable
    @overview="$refs.criterionVersionOverview.open('criterion', $event.id)"
    @view="viewVersion('criterion', $event)"
    @changed="loadVersioned('criterion', { force: true })"
  >
    <CriterionModal ref="criterionViewModal" />
    <OverviewModal ref="criterionVersionOverview" />
  </VersionsModal>
</template>

<script>
/**
 * Assessment management dashboard: assessments, rubrics and criteria in three tabs, all backed by the database
 * through the assessment*, rubric* and criterion* socket events.
 *
 * Each tab lists one row per assessment / rubric / criterion: its latest version with the number of versions.
 * A row can be viewed (read-only), copied into a new version (version numbers are assigned by the backend) or
 * opened in the Versions modal, where one version can be viewed or deleted. There is no Delete in the tables.
 * The Overview button of every row (and version) shows it with everything it contains as a read-only tree.
 * Assessment versions can be exported as JSON definitions (row and Versions modal) and imported (new groups).
 *
 * @author Eyad Mohamed
 */
import BasicCard from "@/basic/dashboard/card/Card.vue";
import BasicButton from "@/basic/Button.vue";
import { dashboardRowAction, dashboardRowButton } from "@/basic/dashboard/actions.js";
import AssessmentTablePanel from "@/components/dashboard/assessments/AssessmentTablePanel.vue";
import { localized } from "@/components/dashboard/assessments/multilingual.js";
import ImportFormatModal from "@/basic/modal/ImportFormatModal.vue";
import { downloadDocument } from "@/assets/utils";
import { requestAssessment } from "@/components/dashboard/assessments/assessmentSocket.js";
import { failureText } from "@/components/dashboard/assessments/failureMessage.js";
import { definitionFileName } from "@/components/dashboard/assessments/assessmentDefinitionFile.js";
import AssessmentModal from "@/components/dashboard/assessments/AssessmentModal.vue";
import RubricModal from "@/components/dashboard/assessments/RubricModal.vue";
import CriterionModal from "@/components/dashboard/assessments/CriterionModal.vue";
import VersionsModal from "@/components/dashboard/assessments/VersionsModal.vue";
import OverviewModal from "@/components/dashboard/assessments/OverviewModal.vue";
import { calculationOptions, usageStatusColumn } from "@/components/dashboard/assessments/assessmentConstants.js";
import versionedBackendMixin from "@/components/dashboard/assessments/versionedBackendMixin.js";

/** Tab key → kind of the backend events */
const KIND_OF_TAB = { assessments: "assessment", rubrics: "rubric", criteria: "criterion" };

export default {
  name: "DashboardAssessments",
  components: { BasicCard, BasicButton, AssessmentTablePanel, AssessmentModal, RubricModal, CriterionModal, VersionsModal, ImportFormatModal, OverviewModal },
  mixins: [versionedBackendMixin],
  data() {
    return {
      activeTab: "assessments",
    };
  },
  computed: {
    rowButtons() {
      const buttons = [
        dashboardRowAction("view", { title: this.$t("assessmentManagement.actions.view"), action: "view" }),
        dashboardRowButton("info-circle", { title: this.$t(`assessmentManagement.${this.current.kind}.overviewTitle`), action: "overview" }),
        dashboardRowButton("plus-square", { title: this.$t("assessmentManagement.actions.newVersion"), action: "newVersion" }),
        dashboardRowButton("clock-history", { title: this.$t("assessmentManagement.actions.versions"), action: "versions" }),
      ];
      return this.current.kind === "assessment"
        ? [...buttons, dashboardRowButton("download", { title: this.$t("assessmentManagement.actions.export"), action: "export" })]
        : buttons;
    },
    /** Columns of the import modal: the informational title of each definition in the file */
    importColumns() {
      return [{ name: this.$t("assessmentManagement.fields.name"), key: "title", sortable: true }];
    },
    /** Assessment words for the selection and confirmation steps of the shared import modal (JSON definitions only) */
    importLabels() {
      return {
        stepTitle: this.$t("assessmentManagement.assessment.importStepTitle"),
        // "{file}" is kept for the import modal, which puts the file name there
        selectPrompt: this.$t("assessmentManagement.assessment.importSelectPrompt", { file: "{file}" }),
        confirmQuestion: this.$t("assessmentManagement.assessment.importConfirm"),
      };
    },
    /** Rubric rows with the readable calculation (an older stored value is shown as it is, or as its legacy name) */
    rubricRows() {
      return this.displayRows(this.lists.rubric.rows).map((row) => {
        const method = calculationOptions(row.calculation).find((m) => m.value === row.calculation);
        return { ...row, calculationLabel: method?.labelKey ? this.$t(method.labelKey) : (row.calculation ?? "") };
      });
    },
    tabs() {
      const common = (tabKey, text, rows) => {
        const kind = KIND_OF_TAB[tabKey];
        const list = this.lists[kind];
        return {
          key: tabKey,
          kind,
          label: this.$t(`assessmentManagement.tabs.${tabKey}`),
          panelTitle: this.$t(`assessmentManagement.${kind}.listTitle`),
          addLabel: this.$t(`assessmentManagement.${kind}.add`),
          emptyText: this.$t(`assessmentManagement.${kind}.empty`),
          rows,
          loading: list.loading,
          error: list.error,
          ...text,
        };
      };
      const column = (key, label, extra = {}) => ({ name: this.$t(`assessmentManagement.fields.${label}`), key, sortable: true, ...extra });
      const versionColumns = [column("versionNumber", "latestVersion"), column("versionCount", "versions")];
      const created = column("createdAt", "createdAt", { type: "datetime" });
      // usage of the group (any live version) as a coloured badge; the server checks again before a delete
      const status = usageStatusColumn(this.$t("assessmentManagement.fields.status"), this.$t);
      return [
        common("assessments", {
          columns: [column("name", "name"), column("description", "description"), ...versionColumns, status, created],
        }, this.displayRows(this.lists.assessment.rows)),
        common("rubrics", {
          columns: [
            column("name", "name"), column("description", "description"), ...versionColumns,
            column("calculationLabel", "calculation"), column("minPoints", "minPoints"), column("maxPoints", "maxPoints"), status, created,
          ],
        }, this.rubricRows),
        common("criteria", {
          columns: [
            column("name", "name"), column("description", "description"), ...versionColumns,
            column("minPoints", "minPoints"), column("maxPoints", "maxPoints"), status, created,
          ],
        }, this.displayRows(this.lists.criterion.rows)),
      ];
    },
    current() {
      return this.tabs.find((t) => t.key === this.activeTab);
    },
  },
  methods: {
    /** Rows with the multilingual name and description as text in the interface language (English fallback) */
    displayRows(rows) {
      return rows.map((row) => ({
        ...row,
        name: localized(row.name, this.$i18n.locale),
        description: localized(row.description, this.$i18n.locale),
      }));
    },
    /** The create/view modal of the active tab */
    modalOf(kind) {
      return this.$refs[`${kind}Modal`];
    },
    openCreate() {
      this.modalOf(this.current.kind).openCreate();
    },
    /** All three actions work on the latest version of the row; `versions` opens the history of its group. */
    onAction({ action, params }) {
      const { kind } = this.current;
      if (action === "view") {
        this.modalOf(kind).openView(params.id);
      } else if (action === "newVersion") {
        this.modalOf(kind).openNewVersion(params.id);
      } else if (action === "versions") {
        this.openVersions(kind, params);
      } else if (action === "export") {
        this.exportDefinition(params.id);
      } else if (action === "overview") {
        this.$refs.overviewModal.open(kind, params.id);
      }
    },
    /** Download the JSON definition of one assessment version. */
    async exportDefinition(assessmentId) {
      try {
        const document = await requestAssessment(this.$socket, "assessmentExport", { assessmentId });
        downloadDocument(JSON.stringify(document, null, 2), definitionFileName(document), "json");
      } catch (error) {
        this.eventBus.emit("toast", { title: this.$t("assessmentManagement.messages.exportFailed"), message: failureText(error, this), variant: "danger" });
      }
    },
    /** Import the definitions chosen in the import modal, one request each; the table is reloaded afterwards. */
    async importDefinitions(documents) {
      for (const document of documents) {
        try {
          const imported = await requestAssessment(this.$socket, "assessmentImport", { document });
          this.eventBus.emit("toast", {
            title: this.$t("assessmentManagement.messages.saved"),
            message: this.$t("assessmentManagement.messages.imported", { name: localized(imported.name, this.$i18n.locale) }),
            variant: "success",
          });
        } catch (error) {
          this.eventBus.emit("toast", { title: this.$t("assessmentManagement.messages.importFailed"), message: failureText(error, this), variant: "danger" });
        }
      }
      ["assessment", "rubric", "criterion"].forEach((kind) => this.loadVersioned(kind, { force: true }));
    },
  },
};
</script>
