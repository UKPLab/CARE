<template>
  <AssessmentFormField
    :field-id="fieldId"
    :label="languageLabel"
    :required="required"
    :error="error"
  >
    <template #label-actions>
      <span class="small text-muted multilingual-translate">{{ $t("assessmentManagement.language.translate") }}</span>
      <ContentLanguageSelect
        :field-id="`${fieldId}-language`"
        :label="$t('assessmentManagement.language.fieldLabel', { field: label })"
        :model-value="language"
        :translated="translated"
        @update:model-value="$emit('update:language', $event)"
      />
      <span class="multilingual-help">
        <FormHelp
          :help="$t('assessmentManagement.language.help')"
          button-class="p-0"
          tabindex="0"
          :aria-label="$t('assessmentManagement.language.help')"
          data-bs-container="body"
        />
      </span>
    </template>
    <textarea
      v-if="multiline"
      :id="fieldId"
      class="form-control"
      :class="{ 'is-invalid': error }"
      rows="2"
      :lang="language"
      :value="modelValue[language] ?? ''"
      :placeholder="placeholder"
      :disabled="readonly"
      @input="update($event.target.value)"
      @blur="$emit('touch')"
    />
    <input
      v-else
      :id="fieldId"
      type="text"
      class="form-control"
      :class="{ 'is-invalid': error }"
      :lang="language"
      :value="modelValue[language] ?? ''"
      :placeholder="placeholder"
      :disabled="readonly"
      @input="update($event.target.value)"
      @blur="$emit('touch')"
    />
  </AssessmentFormField>
</template>

<script>
/**
 * One multilingual text field (name or description) of the assessment modals, with its own content language: the
 * label row has "Translate", the flag dropdown and a hint on its right, above the full-width input. The label names the selected language ("Name (English)")
 * and the placeholder says what to enter ("Name in English"). The input shows the translation of that language and
 * only changes that one, so switching the language never loses text; text of another language is never shown or
 * copied. A required name needs text in at least one language. The modal keeps the chosen language per field, so it
 * stays when the user moves between steps. The language can be switched in read-only modals too.
 *
 * @author Eyad Mohamed
 */
import AssessmentFormField from "@/components/dashboard/assessments/AssessmentFormField.vue";
import ContentLanguageSelect from "@/components/dashboard/assessments/ContentLanguageSelect.vue";
import FormHelp from "@/basic/form/Help.vue";
import { translatedLanguages } from "@/components/dashboard/assessments/multilingual.js";

export default {
  name: "MultilingualInput",
  components: { AssessmentFormField, ContentLanguageSelect, FormHelp },
  props: {
    /** One string per language, see multilingual.js `formText` */
    modelValue: { type: Object, required: true },
    /** Content language of this field */
    language: { type: String, required: true },
    fieldId: { type: String, required: true },
    /** Field name without the language */
    label: { type: String, required: true },
    required: { type: Boolean, default: false },
    multiline: { type: Boolean, default: false },
    readonly: { type: Boolean, default: false },
    /** Translated error message */
    error: { type: String, default: "" },
  },
  emits: ["update:modelValue", "update:language", "touch"],
  computed: {
    /** Name of the selected language in the interface language */
    languageName() {
      return this.$t(`assessmentManagement.language.names.${this.language}`);
    },
    languageLabel() {
      return `${this.label} (${this.languageName})`;
    },
    placeholder() {
      return this.$t("assessmentManagement.language.placeholder", { field: this.label, language: this.languageName });
    },
    /** Languages of this field that have text, marked in the dropdown */
    translated() {
      return translatedLanguages(this.modelValue);
    },
  },
  methods: {
    update(text) {
      this.$emit("update:modelValue", { ...this.modelValue, [this.language]: text });
    },
  },
};
</script>

<style scoped>
.multilingual-help {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
}
</style>
