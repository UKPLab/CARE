<template>
  <FormElement :options="options">
    <template #element>
    <FormRangeSlider
      v-if="isRange"
      :options="options"
      :model-value="Array.isArray(modelValue) ? modelValue : [null, null]"
      @update:model-value="$emit('update:modelValue', $event)"
    />
    <template v-else>
    <span
      class="flex-grow-1 text-end"
    >
      {{ displayText }}
      <span v-if="'unit' in options"> {{ translateMaybeKey(options.unit) }}</span>
    </span>
    <input
      :id="options.key"
      v-model="currentData"
      :class="options.class"
      :max="options.max"
      :min="options.min"
      :step="options.step"
      class="form-range"
      type="range"
    >
    </template>
    </template>
  </FormElement>
</template>

<script>
import FormElement from "@/basic/form/Element.vue"
import FormRangeSlider from "@/basic/form/RangeSlider.vue"
import { translateMaybeKey } from "@/assets/utils"

/**
 * Range slider of the forms.
 *
 * Single mode (default, unchanged): `modelValue` is a number.
 *
 * Range mode (`options.range: true`): `modelValue` is `[low, high]`, drawn by FormRangeSlider (RangeSlider.vue); a
 * `null` end is not active and has no thumb, so one slider shows a range (both ends), a lower bound, an upper bound
 * or nothing. See RangeSlider.vue for its options.
 */
export default {
  name: "FormSlider",
  components: {FormElement, FormRangeSlider},
  props: {
    options: {
      type: Object,
      required: true,
    },
    modelValue: {
      type: [Number, Array],
      required: false,
      default: 0,
    },
  },
  emits: ["update:modelValue"],
  data() {
    return {
      currentData: false,
    }
  },
  computed: {
    isRange() {
      return Boolean(this.options.range);
    },
    unlimitedStoredValue() {
      return Number(this.options.unlimitedStoredValue ?? 0);
    },
    hasUnlimitedAtMax() {
      return Boolean(this.options.unlimitedAtMax);
    },
    isAtUnlimitedPosition() {
      return this.hasUnlimitedAtMax && Number(this.currentData) === Number(this.options.max);
    },
    emittedValue() {
      if (this.isAtUnlimitedPosition) {
        return this.unlimitedStoredValue;
      }
      return Number(this.currentData);
    },
    displayValue() {
      if (this.isAtUnlimitedPosition) {
        const label = this.options.unlimitedLabel || "unlimited";
        return translateMaybeKey(label);
      }
      return Number(this.currentData);
    },
    normalizedModelValue() {
      if (this.hasUnlimitedAtMax && Number(this.modelValue) === this.unlimitedStoredValue) {
        return Number(this.options.max);
      }
      return Number(this.modelValue);
    },
    displayText() {
      if (this.options.textMapping && Array.isArray(this.options.textMapping)) {
        const mapping = this.options.textMapping.find(
          (item) => item.from === this.displayValue
        );
        if (mapping) {
          return translateMaybeKey(mapping.to);
        }
      }
      return this.displayValue;
    },
  },
  watch: {
    currentData() {
      if (!this.isRange) {
        this.$emit("update:modelValue", this.emittedValue);
      }
    },
    modelValue() {
      if (!this.isRange) {
        this.currentData = this.normalizedModelValue;
      }
    },
  },
  beforeMount() {
    if (!this.isRange) {
      this.currentData = this.normalizedModelValue;
    }
  },
  methods: {
    translateMaybeKey,
  },
}
</script>

<style scoped>

</style>