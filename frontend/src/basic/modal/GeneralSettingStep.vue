
<template>
  <BasicForm
    :model-value="formData"
    :fields="fields"
    @update:model-value="updateData"
  />
</template>
<script>

/**
 * GeneralStep Component
 * 
 * A component that uses StepTemplate to display general configuration
 * forms and settings in a consistent wrapper.
 *
 * Fields of a workflow step can name a dynamic option source instead of a store table:
 * `options: {source: "assessmentVersions"}` lists the latest live version of each assessment for a new choice; a
 * step that already pins an older version keeps it listed and selected. The step stores the exact version id
 * (`settings.assessmentId`), and a newer version never replaces it automatically.
 */
import BasicForm from "@/basic/Form.vue";
import { studyAssessmentOptions } from "@/basic/modal/settingSources.js";

export default {
  name: "GeneralStep",
  components: { BasicForm },
  inject: {
    studyStepId: {
      type: Number,
      required: true
    },
    documentId: {
      type: Number,
      required: false,
      default: null
    },
    workflowSteps: {
      type: Array,
      required: true
    },
    isTemplateMode: {
      type: Boolean,
      default: false
    }
  },
  props: {
    modelValue: {
      type: Object,
      required: false,
      default: () => ({})
    }
  },
  emits: ['update:formData', 'validation-change'],
  data() {
    return {
      formData: this.modelValue?.settings || {},
      /** Live assessment versions for fields with the option source "assessmentVersions" */
      assessmentVersions: [],
      /** Values the step stored when the settings were opened (an older pinned version stays selectable) */
      storedSettings: { ...(this.modelValue?.settings || {}) },
    };
  },
  computed: {
    settings() {
      return this.workflowSteps.find(s => s.id === this.studyStepId)?.configuration?.settings || [];
    },
    /** Fields of the workflow step; a dynamic option source is replaced by its options */
    fields() {
      return (this.settings.fields || []).map((field) => {
        if (field?.options?.source !== "assessmentVersions") {
          return field;
        }
        return {
          ...field,
          options: studyAssessmentOptions(
            this.assessmentVersions,
            [this.storedSettings[field.key], this.formData?.[field.key]],
            this.$i18n.locale,
            this.$t("assessmentManagement.study.olderVersion"),
            this.$t("assessmentManagement.study.none")
          ),
        };
      });
    },
    isValid() {
      const fieldsValid = this.fields.every((field) => {
        if (!field || field.required !== true) return true;
        const value = this.formData ? this.formData[field.key] : undefined;
        // In template mode, allow null/undefined values for required fields
        if (this.isTemplateMode) {
          return true;
        }
        return value !== undefined && value !== null;
      });
      return fieldsValid;
    },
  },
  watch: {
    'modelValue.settings': {
      handler(newVal) {
        if (newVal !== undefined) {
          this.formData = newVal;
        }
      },
      deep: true
    },
    isValid: {
      handler(newVal) {
        this.$emit('validation-change', newVal);
      },
      immediate: true
    },
  },
  mounted() {
    if ((this.settings.fields || []).some((field) => field?.options?.source === "assessmentVersions")) {
      this.$socket.emit("assessmentGetSelectable", {}, (response) => {
        this.assessmentVersions = response?.success ? response.data : [];
      });
    }
  },
  methods: {
    updateData(newData) {
      this.formData = newData;
      this.$emit('update:formData', newData);
    },
  },
};
</script>

<style scoped>
.general-step {
  padding: 1rem;
}

.section-title {
  color: var(--bs-body-color, #495057);
  font-weight: 600;
  margin-bottom: 1rem;
  padding-bottom: 0.5rem;
  border-bottom: 1px solid var(--bs-border-color, #dee2e6);
}

.config-fields {
  background-color: var(--bs-tertiary-bg, #f8f9fa);
  padding: 1rem;
  border-radius: 0.5rem;
  border: 1px solid var(--bs-border-color, #e9ecef);
}

.general-settings {
  background-color: var(--bs-body-bg, #ffffff);
  padding: 1rem;
  border-radius: 0.5rem;
  border: 1px solid var(--bs-border-color, #e9ecef);
}

.setting-item {
  padding: 0.75rem;
  background-color: var(--bs-tertiary-bg, #f8f9fa);
  border-radius: 0.375rem;
  border: 1px solid var(--bs-border-color, #e9ecef);
}

.form-label {
  font-weight: 500;
  color: var(--bs-body-color, #495057);
  margin-bottom: 0.5rem;
}

.form-control {
  transition: border-color 0.15s ease-in-out, box-shadow 0.15s ease-in-out;
}

.form-control:focus {
  border-color: var(--care-primary);
  box-shadow: 0 0 0 0.25rem color-mix(in srgb, var(--care-primary) 25%, transparent);
}

.form-check {
  padding: 0.5rem 0;
}

.form-check-input:checked {
  background-color: var(--care-primary);
  border-color: var(--care-primary);
}

.form-text {
  font-size: 0.875rem;
  margin-top: 0.25rem;
}

.no-content {
  display: flex;
  justify-content: center;
  align-items: center;
  min-height: 200px;
}

.alert {
  border: none;
  border-radius: 0.5rem;
}
</style>
