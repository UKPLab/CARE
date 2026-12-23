<template>
  <BasicCoordinator
      ref="coordinator"
      table="study"
      :title="isTemplateMode ? $t('studies.template') : $t('studies.study')"
      :text-add="isTemplateMode ? $t('common.create') : $t('common.add')"
      :custom-submit="isTemplateMode"
      :default-value="{ isTemplateMode: isTemplateMode }"
      :original-data="originalDates"
      @success="success"
      @submit="handleSubmit"
      @hide="dropFormData"
  >
    <template #title>
      {{ modalTitle }}
    </template>
    <template #success>
      <div v-if="isTemplateMode">
        {{ $t(templateWasEdited ? 'studies.messages.templateEditedSuccess' : 'studies.messages.templateCreatedSuccess') }}
      </div>
      <div v-else>
        {{ $t('studies.messages.studyPublishedSuccess') }}<br>
        {{ $t('studies.messages.participantsCanJoin') }}<br><br>
        <a
            :href="link"
            target="_blank"
        >{{ link }}</a>
      </div>
    </template>
    <template v-if="isSuccess" #buttons>
      <BasicButton
          v-if="!isTemplateMode"
          class="btn btn-primary"
          :text="$t('studies.copyLink')"
          @click="copyURL"
      />
    </template>
  </BasicCoordinator>
</template>

<script>
import { resolveApiMessage } from "@/assets/utils";
import BasicCoordinator from "@/basic/dashboard/Coordinator.vue";
import BasicButton from "@/basic/Button.vue";

/**
 * StudyCoordinator - coordinator to add or edit studies
 *
 * @author Dennis Zyska
 *
 */
export default {
  name: "CoordinatorStudy",
  components: {BasicCoordinator, BasicButton},
  emits: ["published"],
  subscribeTable: ['ai_budget'],
  data() {
    return {
      studyId: 0,
      isSuccess: false,
      isTemplateMode: false,
      isUsingTemplate: false,
      studyRecord: null,
      formSubscriptionIds: [],
      templateWasEdited: false,
      originalDates: null,
    }
  },
  computed: {
    study() {
      if (this.studyRecord && Number(this.studyRecord.id) === Number(this.studyId)) {
        return { ...this.studyRecord };
      }
      if (this.studyId !== 0) {
        const fromStore = this.$store.getters["table/study/get"](this.studyId);
        if (fromStore) {
          return { ...fromStore };
        }
      }
      return this.studyRecord ? { ...this.studyRecord } : {};
    },
    link() {
      if (!this.study.hash) {
        return "";
      }
      return window.location.origin + "/study/" + this.study.hash;
    },
    modalTitle() {
      if (this.isUsingTemplate) {
        return this.isTemplateMode ? this.$t('studies.modalTitle.createTemplate') : this.$t('studies.modalTitle.createStudy');
      } 

      if (this.studyId !== 0) {
        return this.isTemplateMode ? this.$t('studies.modalTitle.editTemplate') : this.$t('studies.modalTitle.editStudy');
      }

      return this.isTemplateMode ? this.$t('studies.modalTitle.newTemplate') : this.$t('studies.modalTitle.newStudy');
    },
  },
  methods: {
    subscribeAppData(payload) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(this.$t('errors.studies.formLoadTimeout'))), 20000);
        this.$socket.emit("subscribeAppData", payload, (result) => {
          clearTimeout(timer);
          if (result?.success) {
            this.formSubscriptionIds.push(result.data);
            if (Array.isArray(this.subscriptionIds)) {
              this.subscriptionIds.push(result.data);
            }
            resolve(result.data);
          } else {
            reject(new Error(resolveApiMessage(result)));
          }
        });
      });
    },
    /**
     * Rows the form reads from Vuex. Documents are not loaded as a whole table: only the
     * viewer's own documents of this project (the options of the step document select,
     * study_step.fields) and the documents the loaded steps point to (Coordinator copies
     * their parentDocumentId into the step entries).
     * @param {number} studyId 0 for a new study
     * @returns {Promise<Array>}
     */
    loadFormData(studyId) {
      const userId = this.$store.getters["auth/getUserId"];
      const projectId = parseInt(this.$store.getters["settings/getValue"]("projects.default"));
      const waits = [
        this.subscribeAppData({
          table: "document",
          filter: [
            {key: "userId", value: userId},
            {key: "projectId", value: Number.isNaN(projectId) ? null : projectId},
            {key: "hideInFrontend", value: false},
          ],
        }),
        this.subscribeAppData({table: "tag_set"}),
      ];
      if (studyId) {
        waits.push(this.subscribeAppData({
          table: "study_step",
          filter: [{key: "studyId", value: Number(studyId)}],
        }).then(() => this.subscribeStepDocuments(studyId)));
      }
      return Promise.all(waits);
    },
    /**
     * Subscribe the documents the steps of a study use. Runs after the study_step subscription
     * resolved, so the steps are already in the store.
     * @param {number} studyId
     * @returns {Promise<string|null>} subscription id, or null when no step has a document
     */
    subscribeStepDocuments(studyId) {
      const steps = this.$store.getters["table/study_step/getFiltered"](
        (step) => step.studyId === Number(studyId)
      ) || [];
      const ids = [...new Set(steps.map((step) => step.documentId).filter((id) => id != null))];
      if (ids.length === 0) {
        return Promise.resolve(null);
      }
      return this.subscribeAppData({table: "document", filter: [{key: "id", values: ids}]});
    },
    /**
     * @param {number} studyId 0 for a new study
     * @param {boolean} loadInitialized show the success view right away
     * @param {boolean} templateMode create/edit a template
     * @param {boolean} copy start a new study/template from studyId
     * @param {Object|null} studyRow row from the backend table; the full `study` table is not in Vuex
     */
    async open(studyId, loadInitialized = false, templateMode = false, copy = false, studyRow = null) {
      this.isSuccess = false;
      this.templateWasEdited = false;
      this.studyId = studyId;
      this.isTemplateMode = templateMode;
      this.isUsingTemplate = copy && studyId !== 0;
      this.studyRecord = studyRow ? { ...studyRow } : null;
      this.hash = this.studyId !== 0 ? this.study.hash : this.hash;
      this.originalDates = null;

      if (studyId !== 0 && !copy) {
        const savedStudy =
          this.$store.getters["table/study/get"](studyId);

        if (savedStudy) {
          this.originalDates = {
            start: savedStudy.start,
            end: savedStudy.end,
          };
        }
      }

      if (!loadInitialized) {
        try {
          await this.loadFormData(studyId);
          await this.$nextTick();
        } catch (err) {
          this.eventBus.emit("toast", {
            title: this.$t('errors.studies.formLoadFailed'),
            message: err.message,
            variant: "danger",
          });
          return;
        }
      }

      if (loadInitialized) {
        this.$refs.coordinator.showSuccess();
      }
      const aiOverrides = studyId !== 0 ? this.findExistingStudyCaps(studyId) : {};
      this.$refs.coordinator.open(
          studyId,
          {isTemplateMode: templateMode},
          copy,
          aiOverrides,
          this.studyRecord
      );
    },
    findExistingStudyCaps(studyId) {
      const getter = this.$store.getters["table/ai_budget/getFiltered"];
      if (!getter) return {};
      const rows = getter(
        (b) => !b.deleted && Number(b.studyId) === Number(studyId) && !b.studyStepId
      );
      const out = {};
      for (const row of rows) {
        const value = Number(row.costLimit);
        if (!Number.isFinite(value)) continue;
        if (Number(row.limitType) === 0) out.aiCostLimitTotal = value;
        if (Number(row.limitType) === 1) out.aiCostLimitPerSession = value;
        if (Number(row.limitType) === 2) out.aiCostLimitPerUser = value;
      }
      return out;
    },
    handleSubmit(data) {
      if (this.isTemplateMode) {
        const replacing = !this.isUsingTemplate && this.studyId !== 0;
        this.$socket.emit("studySaveAsTemplate", {
          onlyTemplate: true,
          templateData: data,
          ...(replacing ? { replaceTemplateId: this.studyId } : {}),
        }, (result) => {
          this.$refs.coordinator.$refs.coordinatorModal.waiting = false;
          if (!result.success) {
            this.eventBus.emit('toast', {
              title: this.$t('errors.studies.templateCreationFailed'),
              message: resolveApiMessage(result),
              variant: "danger",
            });
          } else {
            this.templateWasEdited = replacing;
            this.eventBus.emit('toast', {
              title: this.$t(replacing ? 'studies.messages.templateEdited' : 'studies.messages.templateCreated'),
              message: this.$t(replacing ? 'studies.messages.templateEditedMessage' : 'studies.messages.templateCreatedMessage'),
              variant: "success",
            });
            this.studyId = result.data;
            this.isSuccess = true;
            this.$refs.coordinator.showSuccess();
          }
        });
      }
    },
    success(payload) {
      if (!this.isTemplateMode) {
        const published = payload && typeof payload === "object"
          ? payload
          : {id: payload};
        if (published.hash) {
          this.studyId = published.id;
          this.studyRecord = {
            ...(this.studyRecord || {}),
            id: published.id,
            hash: published.hash,
          };
        } else if (published.id) {
          this.studyId = published.id;
          if (!this.studyRecord || Number(this.studyRecord.id) !== Number(published.id)) {
            this.studyRecord = {id: published.id};
          }
        }
        this.isSuccess = true;
        this.$emit("published", published);
      }
    },
    dropFormData() {
      const ids = [...this.formSubscriptionIds];
      this.formSubscriptionIds = [];
      ids.forEach((id) => {
        this.$socket.emit("unsubscribeAppData", id);
        const list = this.subscriptionIds;
        if (Array.isArray(list)) {
          const index = list.indexOf(id);
          if (index >= 0) {
            list.splice(index, 1);
          }
        }
      });
      if (!this.studyId) {
        return;
      }
      const steps = this.$store.getters["table/study_step/getFiltered"](
        (step) => Number(step.studyId) === Number(this.studyId)
      ) || [];
      if (steps.length) {
        this.$store.commit(
          "table/study_step/SOCKET_study_stepRefresh",
          steps.map((step) => ({id: step.id, deleted: true}))
        );
      }
    },
    close() {
      this.$refs.coordinator.close();
    },
    async copyURL() {
      try {
        await navigator.clipboard.writeText(this.link);
        this.eventBus.emit('toast', {
          title: this.$t('studies.messages.linkCopied'),
          message: this.$t('studies.messages.linkCopiedMessage'),
          variant: "success"
        });
      } catch (_error) {
        this.eventBus.emit('toast', {
          title: this.$t('errors.clipboard.linkNotCopied'),
          message: this.$t('errors.clipboard.copyFailed'),
          variant: "danger"
        });
      }
    },
  }
}
</script>


<style scoped>

</style>
