<template>
  <div class="mb-3">
    <div class="d-flex flex-wrap align-items-end justify-content-between gap-2 mb-1">
      <label
        :for="fieldId"
        class="form-label mb-0"
      >
        {{ label }}<span v-if="required"> *</span>
      </label>
      <div
        v-if="$slots['label-actions']"
        class="d-flex align-items-center gap-2 ms-auto field-label-actions"
      >
        <slot name="label-actions" />
      </div>
    </div>
    <slot />
    <div
      v-if="error"
      class="invalid-feedback d-block"
    >
      {{ error }}
    </div>
  </div>
</template>

<script>
/**
 * Label, input slot and inline error message for one form field of the
 * assessment management modals.
 *
 * Plain inputs are used instead of BasicForm because the rules here are cross-field
 * (min/max, unique codes, scoring range) and BasicForm only supports a static message.
 *
 * @author Eyad Mohamed
 */
export default {
  name: "AssessmentFormField",
  props: {
    label: { type: String, required: true },
    fieldId: { type: String, required: true },
    required: { type: Boolean, required: false, default: false },
    error: { type: String, required: false, default: "" },
  },
};
</script>
