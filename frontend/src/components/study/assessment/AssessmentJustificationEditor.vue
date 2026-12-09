<template>
  <div class="assessment-edit-form">
    <textarea
        ref="textarea"
        v-model="draft"
        class="form-control"
        :placeholder="$t('assessment.criteria.editPlaceholder')"
        :rows="getTextareaRows(modelValue)"
        :disabled="readOnly"
        aria-keyshortcuts="Meta+Enter Control+Enter"
        @input="resize"
        @keydown.ctrl.enter.exact.prevent="$emit('save')"
        @keydown.meta.enter.exact.prevent="$emit('save')"
        @keydown.esc.exact.prevent="$emit('cancel')"
    ></textarea>
  </div>
</template>

<script>
/**
 * Text field for the justification of a criterion. Ctrl/Cmd+Enter emits `save`, Esc emits `cancel`.
 *
 * @author Akash Gundapuneni, Dennis Zyska
 */
export default {
  name: "AssessmentJustificationEditor",
  props: {
    modelValue: {type: String, default: ""},
    readOnly: {type: Boolean, default: false},
  },
  emits: ["update:modelValue", "save", "cancel"],
  computed: {
    draft: {
      get() {
        return this.modelValue;
      },
      set(value) {
        this.$emit("update:modelValue", value);
      },
    },
  },
  methods: {
    focus() {
      this.$refs.textarea?.focus();
    },
    getTextareaRows(text) {
      if (!text) return 3;
      const lines = text.split("\n").length;
      return Math.min(Math.max(lines, 3), 10);
    },
    resize() {
      const textarea = this.$refs.textarea;
      if (textarea) {
        textarea.style.height = 'auto';
        textarea.style.height = textarea.scrollHeight + 'px';
      }
    },
  },
};
</script>

<style scoped>
.assessment-edit-form {
  margin-top: .5rem;
}
</style>
