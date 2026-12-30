<template>
  <FormElement ref="formElement" :options="options">
    <template #element>
      <Editor
        ref="editor"
        v-model="currentData"
        class="form-control p-0 editor-wrapper"
        :max-length="options.maxLength"
        @blur="validate"
      />
    </template>
  </FormElement>
</template>

<script>
import FormElement from "@/basic/form/Element.vue"
import Editor from "@/basic/editor/Editor.vue"

export default {
  name: "FormEditor",
  components: {FormElement, Editor},
  props: {
    options: {
      type: Object,
      required: true,
    },
    modelValue: {
      type: [String, Object],
      required: false,
      default: "",
    },
  },
  emits: ["update:modelValue"],
  data() {
    return {
      currentData: this.modelValue,
    };
  },
  watch: {
    modelValue(newVal) {
      if (newVal !== this.currentData) {
        this.currentData = newVal;
      }
    },
    currentData(newVal) {
      this.$emit("update:modelValue", newVal);
    }
  },
  methods: {
    validate() {
      // The editor emits a JSON string; FormElement checks the delta's actual text.
      const delta = this.$refs.editor.normalizeDelta(this.currentData);
      return this.$refs.formElement.validate(Array.isArray(delta?.ops) ? delta : null);
    }
  }
}
</script>

<style scoped>
.editor-wrapper {
  min-height: 150px;
  max-height: 300px;
  overflow-y: auto;
  border: 1px solid var(--bs-border-color, #ced4da);
  border-radius: 0.375rem;
}
</style>