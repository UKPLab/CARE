<template>
  <StepperModal
    ref="stepper"
    :steps="steps"
    :validation="stepValidation"
    :submit-text="submitText"
    :next-text="$t('assessmentManagement.actions.next')"
    show-close
    @step-change="onStepChange"
    @submit="submit"
  >
    <template #title>
      {{ title }}
    </template>
    <template #step-1>
      <!-- px-2: the modal content area clips horizontally, so flush inputs lose their focus and error rings -->
      <div class="px-2">
        <div
          v-if="submitError"
          class="alert alert-danger py-2 small"
          role="alert"
        >
          {{ submitError }}
        </div>
        <CriterionDetailsStep
          :key="formKey"
          :model-value="form"
          :errors="shownErrors"
          :readonly="isView"
          :show-all-settings-errors="showAll"
          :languages="fieldLanguages"
          @update:model-value="setForm"
          @update:languages="fieldLanguages = $event"
          @touch="touch"
        />
      </div>
    </template>
    <template #step-2>
      <div class="px-2">
        <div
          v-if="submitError"
          class="alert alert-danger py-2 small"
          role="alert"
        >
          {{ submitError }}
        </div>
        <ScoringOptionsStep
          :model-value="scoring"
          :criterion-name="displayName"
          :errors="optionErrors"
          :min="bounds.min"
          :max="bounds.max"
          :readonly="isView"
          :languages="fieldLanguages"
          @update:model-value="setScoring"
          @update:languages="fieldLanguages = $event"
          @add="addOption"
          @remove="removeOption"
        />
      </div>
    </template>
  </StepperModal>
</template>

<script>
/**
 * Two-step modal of the Criteria tab: criterion details (name, description, optional bounds, Advanced Settings),
 * then scoring options.
 *
 * Three modes (criterion versions are immutable, there is no edit):
 * - create:  empty form, `criterionCreate` (new criterion, new group)
 * - view:    a stored version, every input disabled, the last button only closes
 * - version: a stored version as the starting point, `criterionCreateVersion` (new row in the same group; the
 *            original is never changed)
 * The version number is never entered: the backend assigns it and the success message shows it.
 *
 * The list of scoring options (prefill, limit, validation) is handled by scoringListMixin.
 *
 * View and version load the version with `criterionGet` first. A failed request keeps the modal and all
 * entered values; the backend message is shown in the modal, next to the field when it belongs to one.
 * A submit that is already running ignores further clicks.
 *
 * @author Eyad Mohamed
 */
import StepperModal from "@/basic/modal/StepperModal.vue";
import CriterionDetailsStep from "@/components/dashboard/assessments/CriterionDetailsStep.vue";
import ScoringOptionsStep from "@/components/dashboard/assessments/ScoringOptionsStep.vue";
import { failureText } from "@/components/dashboard/assessments/failureMessage.js";
import { DEFAULT_CONTENT_LANGUAGE, localized } from "@/components/dashboard/assessments/multilingual.js";
import { requestAssessment } from "@/components/dashboard/assessments/assessmentSocket.js";
import { shownFieldErrors } from "@/components/dashboard/assessments/assessmentValidation.js";
import scoringListMixin from "@/components/dashboard/assessments/scoringListMixin.js";
import {
  CRITERION_MODES,
  emptyCriterionForm,
  formFromCriterion,
  optionsFromCriterion,
  toCriterionPayload,
  versionRequest,
  versionSource,
  validateCriterionForm,
  activeBounds,
  errorTarget,
} from "@/components/dashboard/assessments/criterionForm.js";

export default {
  name: "CriterionModal",
  components: { StepperModal, CriterionDetailsStep, ScoringOptionsStep },
  mixins: [scoringListMixin],
  props: {
  },
  emits: ["saved"],
  data() {
    return {
      mode: CRITERION_MODES.create,
      form: emptyCriterionForm(),
      /** Content language chosen per multilingual field; every opening starts with English everywhere */
      fieldLanguages: {},
      touched: {},
      /** Changes with every opening so the editors start fresh (settings section open or closed) */
      formKey: 0,
      /** True after a submit attempt: every problem is shown */
      showAll: false,
      /** Version being viewed or copied: id, criterionGroupId, versionNumber, name */
      source: null,
      /** Backend errors that belong to a field, shown until that field changes */
      serverErrors: {},
      submitError: "",
      submitting: false,
      loading: false,
    };
  },
  computed: {
    isView() {
      return this.mode === CRITERION_MODES.view;
    },
    isVersion() {
      return this.mode === CRITERION_MODES.version;
    },
    steps() {
      return [
        { title: this.$t("assessmentManagement.criterion.stepDetails") },
        { title: this.$t("assessmentManagement.criterion.stepScoring") },
      ];
    },
    title() {
      if (this.isView) {
        return this.$t("assessmentManagement.criterion.viewTitle", { version: this.source?.versionNumber ?? "" });
      }
      return this.isVersion
        ? this.$t("assessmentManagement.criterion.versionTitle")
        : this.$t("assessmentManagement.criterion.addTitle");
    },
    submitText() {
      if (this.isView) {
        return this.$t("common.close");
      }
      return this.isVersion
        ? this.$t("assessmentManagement.criterion.createVersion")
        : this.$t("assessmentManagement.criterion.create");
    },
    bounds() {
      return activeBounds(this.form);
    },
    /** Name shown in the scoring step, in the language of the name field (English fallback) */
    displayName() {
      return localized(this.form.name, this.fieldLanguages.name ?? DEFAULT_CONTENT_LANGUAGE);
    },
    errors() {
      return validateCriterionForm(this.form);
    },
    /** An empty field (required, name) waits for its first blur or a submit; every other problem shows at once. */
    shownErrors() {
      if (this.isView) {
        return {};   // a stored version is only displayed, whatever it contains
      }
      // the settings errors are shown by the settings editor itself
      const { settings, ...fieldErrors } = this.errors;
      const translate = (key) => this.$t(`assessmentManagement.errors.${key}`);
      return { ...shownFieldErrors(fieldErrors, this.touched, translate), ...this.serverErrors };
    },
    stepValidation() {
      if (this.isView) {
        return [true, true];
      }
      return [Object.keys(this.errors).length === 0, this.scoringValid];
    },
  },
  methods: {
    /** Open an empty modal to add a criterion. */
    openCreate() {
      this.show(CRITERION_MODES.create, null, emptyCriterionForm(), []);
    },
    /**
     * Open a stored version read-only.
     *
     * @param {number} criterionId - Id of the criterion version
     * @returns {Promise<boolean>} True when the modal opened
     */
    openView(criterionId) {
      return this.openStored(CRITERION_MODES.view, criterionId);
    },
    /**
     * Open a stored version as the starting point of a new one.
     *
     * @param {number} criterionId - Id of the version to copy
     * @returns {Promise<boolean>} True when the modal opened
     */
    openNewVersion(criterionId) {
      return this.openStored(CRITERION_MODES.version, criterionId);
    },
    async openStored(mode, criterionId) {
      if (this.loading) {
        return false;
      }
      this.loading = true;
      try {
        const criterion = await requestAssessment(this.$socket, "criterionGet", { criterionId });
        this.show(mode, criterion, formFromCriterion(criterion), optionsFromCriterion(criterion));
        return true;
      } catch (error) {
        this.eventBus.emit("toast", {
          title: this.$t("assessmentManagement.messages.error"),
          message: this.messageFor(error),
          variant: "danger",
        });
        return false;
      } finally {
        this.loading = false;
      }
    },
    show(mode, criterion, form, options) {
      this.mode = mode;
      this.source = versionSource(criterion);
      this.form = form;
      this.resetScoring(options);
      this.fieldLanguages = {};   // every field starts in English, whatever is translated
      this.touched = {};
      this.serverErrors = {};
      this.submitError = "";
      this.showAll = false;
      this.formKey += 1;
      this.$refs.stepper.open();
    },
    messageFor(error) {
      return failureText(error, this);
    },
    /** A changed field no longer has the backend error it caused. */
    setForm(next) {
      const serverErrors = { ...this.serverErrors };
      for (const field of Object.keys(next)) {
        if (next[field] !== this.form[field]) {
          delete serverErrors[field === "settingsRows" ? "settings" : field];
        }
      }
      this.serverErrors = serverErrors;
      this.submitError = "";
      this.form = next;
    },
    touch(field) {
      this.touched = { ...this.touched, [field]: true };
    },
    async submit() {
      if (this.isView) {
        this.$refs.stepper.close();
        return;
      }
      if (this.submitting) {
        return;
      }
      if (this.stepValidation.includes(false)) {
        this.touched = Object.fromEntries(Object.keys(this.form).map((field) => [field, true]));
        this.showAll = true;
        return;
      }
      this.submitting = true;
      this.submitError = "";
      this.$refs.stepper.setWaiting(true);
      try {
        const created = this.isVersion
          ? await requestAssessment(this.$socket, "criterionCreateVersion", versionRequest(this.source, this.form, this.scoring))
          : await requestAssessment(this.$socket, "criterionCreate", toCriterionPayload(this.form, this.scoring));
        this.eventBus.emit("toast", {
          title: this.$t("assessmentManagement.messages.saved"),
          message: this.$t(
            // a first version and a new version read the same: Criterion "Grammar" (version 2) was created.
            "assessmentManagement.messages.criterionCreated",
            { name: localized(created.name, this.$i18n.locale), version: created.versionNumber }
          ),
          variant: "success",
        });
        this.$refs.stepper.close();
        this.$emit("saved", created);
      } catch (error) {
        this.showError(error);
      } finally {
        this.submitting = false;
        this.$refs.stepper.setWaiting(false);
      }
    },
    /** Keep the modal and every value; show the backend message where the user can act on it. */
    showError(error) {
      const message = this.messageFor(error);
      const { field, step } = errorTarget(error.response);
      if (field) {
        this.serverErrors = { ...this.serverErrors, [field]: message };
        this.touched = { ...this.touched, [field]: true };
      } else {
        this.submitError = message;
      }
      if (step !== null) {
        this.$refs.stepper.currentStep = step;
      }
    },
  },
};
</script>
