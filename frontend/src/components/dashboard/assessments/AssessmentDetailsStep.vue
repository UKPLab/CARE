<template>
  <h6 class="mb-3">
    {{ $t("assessmentManagement.assessment.detailsTitle") }}
  </h6>
  <MultilingualInput
    field-id="assessment-name"
    :label="$t('assessmentManagement.fields.assessmentName')"
    :model-value="modelValue.name"
    :language="languages.name ?? 'en'"
    required
    :readonly="readonly"
    :error="errors.name"
    @update:language="setLanguage('name', $event)"
    @update:model-value="update({ name: $event })"
    @touch="$emit('touch', 'name')"
  />
  <MultilingualInput
    field-id="assessment-description"
    :label="$t('assessmentManagement.fields.description')"
    :model-value="modelValue.description"
    :language="languages.description ?? 'en'"
    multiline
    :readonly="readonly"
    @update:language="setLanguage('description', $event)"
    @update:model-value="update({ description: $event })"
  />
</template>

<script>
/**
 * Step 1 of the assessment modal: name and description (each in its own content language). There is no version field (the backend numbers the
 * versions). With `readonly` the inputs are disabled.
 *
 * @author Eyad Mohamed
 */
import MultilingualInput from "@/components/dashboard/assessments/MultilingualInput.vue";

export default {
  name: "AssessmentDetailsStep",
  components: { MultilingualInput },
  props: {
    modelValue: { type: Object, required: true },
    errors: { type: Object, required: true },
    readonly: { type: Boolean, default: false },
    /** Content language of each multilingual field (field → code; English when not set) */
    languages: { type: Object, default: () => ({}) },
  },
  emits: ["update:modelValue", "update:languages", "touch"],
  methods: {
    setLanguage(field, code) {
      this.$emit("update:languages", { ...this.languages, [field]: code });
    },
    update(changes) {
      this.$emit("update:modelValue", { ...this.modelValue, ...changes });
    },
  },
};
</script>
