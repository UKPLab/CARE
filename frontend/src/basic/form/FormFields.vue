<template>
  <div
    v-for="field in fields"
    :key="field.key"
    :class="[
      'size' in field ? 'col-md-' + field.size : 'col-12',
      field.wrapperClass,
    ]"
  >
    <BasicButton
      v-if="field.type === 'button'"
      :icon="field.icon"
      :title="field.title"
      :text="field.text"
      :tooltip="field.tooltip"
      :disabled="field.disabled || false"
      :class="field.class"
      @click="$emit('button-click', { key: field.key, action: field.action, field })"
    />
    <FormSwitch
      v-else-if="field.type === 'switch'"
      :ref="'ref_' + field.key"
      :model-value="modelValue[field.key]"
      :options="field"
      @update:model-value="onFieldUpdate(field.key, $event)"
    />
    <span v-else>
      <FormSlider
        v-if="field.type === 'slider'"
        :ref="'ref_' + field.key"
        :model-value="modelValue[field.key]"
        :options="field"
        @update:model-value="onFieldUpdate(field.key, $event)"
      />
      <DatetimePicker
        v-else-if="field.type === 'datetime'"
        :ref="'ref_' + field.key"
        :model-value="modelValue[field.key]"
        :options="field"
        @update:model-value="onFieldUpdate(field.key, $event)"
      />
      <!-- A plain date ("YYYY-MM-DD") uses the same calendar, not the browser's own date input -->
      <DatetimePicker
        v-else-if="field.type === 'date'"
        :ref="'ref_' + field.key"
        :model-value="dayToPicker(modelValue[field.key])"
        :options="field"
        date-only
        @update:model-value="onFieldUpdate(field.key, pickerToDay($event))"
      />
      <FormSelect
        v-else-if="field.type === 'select'"
        :ref="'ref_' + field.key"
        :model-value="modelValue[field.key]"
        :options="field"
        @update:model-value="onFieldUpdate(field.key, $event)"
      />
      <FormCheckbox
        v-else-if="field.type === 'checkbox'"
        :ref="'ref_' + field.key"
        :model-value="modelValue[field.key]"
        :options="field"
        @update:model-value="onFieldUpdate(field.key, $event)"
      />
      <FormRadio
        v-else-if="field.type === 'radio'"
        :ref="'ref_' + field.key"
        :model-value="modelValue[field.key]"
        :options="field"
        @update:model-value="onFieldUpdate(field.key, $event)"
      />
      <FormEditor
        v-else-if="field.type === 'editor' || field.type === 'html'"
        :ref="'ref_' + field.key"
        :model-value="modelValue[field.key]"
        :options="field"
        @update:model-value="onFieldUpdate(field.key, $event)"
      />
      <FormTextarea
        v-else-if="field.type === 'textarea'"
        :ref="'ref_' + field.key"
        :model-value="modelValue[field.key]"
        :options="field"
        @update:model-value="onFieldUpdate(field.key, $event)"
      />
      <FormJsonTextarea
        v-else-if="field.type === 'json'"
        :ref="'ref_' + field.key"
        :model-value="modelValue[field.key]"
        :options="field"
        @update:model-value="onFieldUpdate(field.key, $event)"
      />
      <FormTable
        v-else-if="field.type === 'table'"
        :ref="'ref_' + field.key"
        :model-value="modelValue[field.key]"
        :options="field"
        @update:model-value="onFieldUpdate(field.key, $event)"
      />
      <FormChoice
        v-else-if="field.type === 'choice'"
        :ref="'ref_' + field.key"
        :model-value="modelValue[field.key]"
        :options="field"
        @update:model-value="onFieldUpdate(field.key, $event)"
        @update:config-status="$emit('update:configStatus', $event)"
      />
      <FormPassword
        v-else-if="field.type === 'password'"
        :ref="'ref_' + field.key"
        :model-value="modelValue[field.key]"
        :options="field"
        @update:model-value="onFieldUpdate(field.key, $event)"
      />
      <FormFile
        v-else-if="field.type === 'file'"
        :ref="'ref_' + field.key"
        :model-value="modelValue[field.key]"
        :options="field"
        @update:model-value="onFieldUpdate(field.key, $event)"
        @file-change="(file) => $emit('file-change', file)"
      />
      <FormDefault
        v-else
        :ref="'ref_' + field.key"
        :model-value="modelValue[field.key]"
        :options="field"
        @update:model-value="onFieldUpdate(field.key, $event)"
      />
    </span>
  </div>
</template>

<script>
import DatetimePicker from "@/basic/form/DatetimePicker.vue";
import FormSwitch from "@/basic/form/Switch.vue";
import FormSlider from "@/basic/form/Slider.vue";
import FormSelect from "@/basic/form/Select.vue";
import FormCheckbox from "@/basic/form/Checkbox.vue";
import FormRadio from "@/basic/form/Radio.vue";
import FormDefault from "@/basic/form/Default.vue";
import FormPassword from "@/basic/form/Password.vue";
import FormTextarea from "@/basic/form/Textarea.vue";
import FormJsonTextarea from "@/basic/form/JsonTextarea.vue";
import FormEditor from "@/basic/form/Editor.vue";
import FormTable from "@/basic/form/DataTable.vue";
import FormChoice from "@/basic/form/Choice.vue";
import FormFile from "@/basic/form/File.vue";
import BasicButton from "@/basic/Button.vue";

/**
 * Renders schema-driven form controls for a list of field definitions.
 * Used by BasicForm for the main block and for the advanced (collapsible) block.
 *
 * @author Dennis Zyska
 */
export default {
  name: "FormFields",
  components: {
    BasicButton,
    FormFile,
    DatetimePicker,
    FormSwitch,
    FormSlider,
    FormSelect,
    FormCheckbox,
    FormRadio,
    FormDefault,
    FormPassword,
    FormTextarea,
    FormJsonTextarea,
    FormEditor,
    FormTable,
    FormChoice,
  },
  props: {
    modelValue: {
      type: Object,
      required: true,
    },
    fields: {
      type: Array,
      required: true,
    },
  },
  emits: ["update:modelValue", "update:configStatus", "file-change", "button-click"],
  methods: {
    /**
     * "YYYY-MM-DD" as the picker's value: local midnight of that day.
     * @param {string|null} day
     * @returns {string|null}
     */
    dayToPicker(day) {
      if (!day) return null;
      const date = new Date(`${String(day).slice(0, 10)}T00:00:00`);
      return Number.isNaN(date.getTime()) ? null : date.toISOString();
    },
    /**
     * The picker's value (ISO) back to the "YYYY-MM-DD" a date field holds, in local time.
     * @param {string|null} iso
     * @returns {string}
     */
    pickerToDay(iso) {
      const date = iso ? new Date(iso) : null;
      if (!date || Number.isNaN(date.getTime())) return "";
      const pad = (number) => String(number).padStart(2, "0");
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    },
    onFieldUpdate(key, value) {
      this.$emit('update:modelValue', { ...this.modelValue, [key]: value });
    },
    validate() {
      return Object.keys(this.$refs)
        .filter((child) => this.$refs[child][0] && typeof this.$refs[child][0].validate === "function")
        .map((child) => this.$refs[child][0].validate())
        .every(Boolean);
    },
  },
};
</script>

<style scoped></style>
