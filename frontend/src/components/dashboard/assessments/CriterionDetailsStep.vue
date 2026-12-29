<template>
  <h6 class="mb-3">
    {{ $t("assessmentManagement.criterion.detailsTitle") }}
  </h6>
  <MultilingualInput
    field-id="criterion-name"
    :label="$t('assessmentManagement.fields.name')"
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
    field-id="criterion-description"
    :label="$t('assessmentManagement.fields.description')"
    :model-value="modelValue.description"
    :language="languages.description ?? 'en'"
    multiline
    :readonly="readonly"
    @update:language="setLanguage('description', $event)"
    @update:model-value="update({ description: $event })"
  />
  <PointBoundField
    field-id="criterion"
    :min-active="modelValue.minActive"
    :min-points="modelValue.minPoints"
    :max-active="modelValue.maxActive"
    :max-points="modelValue.maxPoints"
    :readonly="readonly"
    :min-error="errors.minPoints"
    :max-error="errors.maxPoints"
    @update="update($event)"
    @touch="$emit('touch', $event)"
  />
  <SettingsEditor
    :model-value="modelValue.settingsRows"
    :readonly="readonly"
    :show-all="showAllSettingsErrors"
    @update:model-value="update({ settingsRows: $event })"
  />
  <div
    v-if="errors.settings"
    class="invalid-feedback d-block"
  >
    {{ errors.settings }}
  </div>
</template>

<script>
/**
 * Step 1 of the criterion modal: name and description (each in its own content language), the optional point bounds
 * (one shared slider) and the Advanced Settings.
 * There is no version number (the backend numbers the versions) and no field with a special meaning: everything
 * else a criterion needs is a free key/value pair in the Advanced Settings. With `readonly` every input is
 * disabled and rows cannot be added or removed.
 *
 * @author Eyad Mohamed
 */
import MultilingualInput from "@/components/dashboard/assessments/MultilingualInput.vue";
import PointBoundField from "@/components/dashboard/assessments/PointBoundField.vue";
import SettingsEditor from "@/components/dashboard/assessments/SettingsEditor.vue";

export default {
  name: "CriterionDetailsStep",
  components: { MultilingualInput, PointBoundField, SettingsEditor },
  props: {
    modelValue: { type: Object, required: true },
    /** Field → translated message */
    errors: { type: Object, required: true },
    readonly: { type: Boolean, default: false },
    /** Content language of each multilingual field (field → code; English when not set) */
    languages: { type: Object, default: () => ({}) },
    /** True after a submit attempt: the settings editor shows every problem */
    showAllSettingsErrors: { type: Boolean, default: false },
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
