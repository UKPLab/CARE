<template>
  <div class="link-validity-input">
    <h5 class="fw-bold mb-2">{{ $t('users.shareLogin.linkValidity') }}</h5>
    <div class="d-flex flex-wrap gap-2 mb-2">
      <BasicButton
        v-for="preset in presets"
        :key="preset.hours"
        :class="['btn', 'btn-sm', preset.hours === modelValue.hours ? 'btn-primary' : 'btn-outline-primary']"
        :title="preset.label"
        @click="$emit('update:modelValue', { hours: preset.hours, expiresAt: null })"
      />
    </div>
    <!-- Through BasicForm: a picker with disablePast needs the form's date check -->
    <BasicForm
      :model-value="{ expiresAt: pickerValue }"
      :fields="pickerFields"
      @update:model-value="onDatePicked($event.expiresAt)"
    />
    <p
      v-if="!isValid"
      class="text-danger small mb-0"
    >
      {{ $t('errors.users.invalidLinkValidity') }}
    </p>
  </div>
</template>

<script>
import BasicButton from "@/basic/Button.vue";
import BasicForm from "@/basic/Form.vue";
import { LINK_VALIDITY_PRESETS, isValidLinkExpiry, linkValidityLabel, presetExpiryDate } from "./linkValidity.js";

/**
 * When a password setup link expires: a preset duration, or an exact date and time from the picker.
 * Choosing one clears the other. v-model is {hours, expiresAt}, with only one of them set.
 * The picker also shows when a chosen preset ends if shared now; the preset itself still counts from sending.
 *
 * @author: Mélissa Loew
 */
export default {
  name: "LinkValidityInput",
  components: { BasicButton, BasicForm },
  props: {
    modelValue: {
      type: Object,
      required: true,
    },
  },
  emits: ["update:modelValue"],
  data() {
    return {
      // Date shown in the picker: the picked date, or when the chosen preset ends
      pickerValue: null,
    };
  },
  computed: {
    presets() {
      return LINK_VALIDITY_PRESETS.map((hours) => ({
        hours,
        label: linkValidityLabel(hours, (...args) => this.$t(...args)),
      }));
    },
    pickerFields() {
      return [{
        key: "expiresAt",
        type: "datetime",
        label: this.$t('users.shareLogin.exactExpiry'),
        default: null,
        disablePast: true,
        invalidText: "errors.element.pastDate",
      }];
    },
    isValid() {
      return isValidLinkExpiry(this.modelValue);
    },
  },
  watch: {
    modelValue: {
      handler({ hours, expiresAt }) {
        this.pickerValue = expiresAt || (hours ? presetExpiryDate(hours) : null);
      },
      immediate: true,
      deep: true,
    },
  },
  methods: {
    /**
     * @param {?string} value ISO date from the picker, or null when it is cleared
     */
    onDatePicked(value) {
      // The picker echoes back what it was given (e.g. a preset's end date): nothing changed
      if (value === this.pickerValue) {
        return;
      }
      // A new date picks that date; Reset clears the choice until a preset or a new date is chosen
      this.$emit("update:modelValue", { hours: null, expiresAt: value || null });
    },
  },
};
</script>
