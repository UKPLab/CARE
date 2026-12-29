<template>
  <BasicModal
    ref="modal"
    name="overview"
    size="lg"
  >
    <template #title>
      {{ title }}
    </template>
    <template #body>
      <!-- one fixed height for every state; only the tree area below the toolbar scrolls -->
      <div class="overview-body d-flex flex-column">
        <BasicLoading
          v-if="loading"
          class="my-auto"
          text-class="text-body"
        />
        <div
          v-else-if="error"
          class="alert alert-danger d-flex align-items-center justify-content-between gap-2 mb-0"
          role="alert"
        >
          <span>{{ error }}</span>
          <BasicButton
            class="btn-outline-danger btn-sm"
            icon="arrow-clockwise"
            :text="$t('assessmentManagement.actions.retry')"
            @click="load"
          />
        </div>
        <template v-else-if="tree">
          <div class="d-flex flex-wrap align-items-center justify-content-end gap-2 border-bottom pb-3 mb-3">
            <span class="text-body-secondary me-auto">{{ $t("assessmentManagement.overview.readOnly") }}</span>
            <div class="d-flex gap-2">
              <BasicButton
                class="btn-sm rounded-pill border px-3 text-body-secondary"
                icon="arrows-expand"
                :text="$t('assessmentManagement.overview.expandAll')"
                @click="$refs.tree.expandAll()"
              />
              <BasicButton
                class="btn-sm rounded-pill border px-3 text-body-secondary"
                icon="arrows-collapse"
                :text="$t('assessmentManagement.overview.collapseAll')"
                @click="$refs.tree.collapseAll()"
              />
            </div>
          </div>
          <div class="overview-scroll flex-grow-1 overflow-auto pe-2">
            <OverviewTree
              ref="tree"
              :key="`${kind}-${entityId}`"
              :root="tree"
              :label="title"
            />
          </div>
        </template>
      </div>
    </template>
    <template #footer>
      <div class="btn-group">
        <BasicButton
          class="btn-secondary"
          :title="$t('common.close')"
          @click="close"
        />
      </div>
    </template>
  </BasicModal>
</template>

<script>
/**
 * Read-only overview of one assessment, rubric or criterion version as a collapsible tree of everything it contains.
 * One `<kind>Get` request per opening holds everything that is shown; the backend checks the access right. Texts
 * follow the interface language (with the usual fallback), like the dashboard tables.
 *
 * @author Eyad Mohamed
 */
import BasicButton from "@/basic/Button.vue";
import BasicLoading from "@/basic/Loading.vue";
import BasicModal from "@/basic/Modal.vue";
import OverviewTree from "@/components/dashboard/assessments/OverviewTree.vue";
import { buildOverviewTree } from "@/components/dashboard/assessments/overviewTree.js";
import { requestAssessment } from "@/components/dashboard/assessments/assessmentSocket.js";
import { failureText } from "@/components/dashboard/assessments/failureMessage.js";

export default {
  name: "OverviewModal",
  components: { BasicButton, BasicLoading, BasicModal, OverviewTree },
  data() {
    return {
      kind: "assessment",
      entityId: null,
      entity: null,
      loading: false,
      error: "",
      loadSeq: 0,
    };
  },
  computed: {
    title() {
      return this.$t(`assessmentManagement.${this.kind}.overviewTitle`);
    },
    /** Rebuilt when the interface language changes; the open nodes stay, their keys do not depend on it */
    tree() {
      if (!this.entity) {
        return null;
      }
      return buildOverviewTree(this.kind, this.entity, { t: (key, params) => this.$t(key, params ?? {}), locale: this.$i18n.locale });
    },
  },
  methods: {
    /**
     * @param {"assessment"|"rubric"|"criterion"} kind
     * @param {number} id - The version to show
     */
    open(kind, id) {
      this.kind = kind;
      this.entityId = id;
      this.entity = null;
      this.$refs.modal.open();
      return this.load();
    },
    close() {
      this.$refs.modal.close();
    },
    /** Only the answer for the newest request is applied. */
    async load() {
      const seq = ++this.loadSeq;
      this.loading = true;
      this.error = "";
      try {
        const entity = await requestAssessment(this.$socket, `${this.kind}Get`, { [`${this.kind}Id`]: this.entityId });
        if (seq === this.loadSeq) {
          this.entity = entity;
        }
      } catch (error) {
        if (seq === this.loadSeq) {
          this.error = failureText(error, this);
        }
      } finally {
        if (seq === this.loadSeq) {
          this.loading = false;
        }
      }
    },
  },
};
</script>

<style scoped>
/* the viewport minus the dialog margins, header, footer and body padding, so the modal body itself never scrolls */
.overview-body {
  height: calc(100vh - 14rem);
  min-height: 12rem;
}

.overview-scroll {
  min-height: 0;
}
</style>
