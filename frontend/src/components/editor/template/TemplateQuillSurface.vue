<template>
  <div class="template-editor-surface">
    <div
      v-show="!previewMode"
      :id="`editor-container-template-${templateId}`"
      class="template-editor-container"
      @paste="$emit('paste', $event)"
      @copy="$emit('copy', $event)"
    >
    </div>
  </div>
</template>

<script>
/**
 * Host of the Quill editor of a template, with the styles of its toolbar. TemplateEditor creates the editor in it.
 */
export default {
  name: "TemplateQuillSurface",
  props: {
    templateId: {type: Number, required: true},
    previewMode: {type: Boolean, default: false},
  },
  emits: ["paste", "copy"],
};
</script>

<style scoped>
.template-editor-surface {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

.template-viewport:not(.template-viewport--preview) .template-editor-surface {
  flex: 1 1 auto;
}

.template-viewport--preview .template-editor-surface {
  flex: 0 0 auto;
  width: 100%;
  /* The language and preview menus drop over the document. The surface
     has to sit above it, and must not clip those menus. */
  position: relative;
  z-index: 5;
  overflow: visible;
}

.template-editor-container {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.template-editor-surface .ql-container {
  flex: 1;
  min-height: 0;
}
</style>

<!-- Not scoped: Quill builds the toolbar. -->
<style>
.template-viewport--preview .ql-toolbar.ql-snow {
  width: 100%;
  box-sizing: border-box;
  border-radius: var(--care-radius-lg) var(--care-radius-lg) 0 0;
}

.ql-toolbar .ql-languageSelector {
  min-width: 100px;
  background-color: var(--bs-tertiary-bg);
  margin-left: 10px;
}
.ql-toolbar .ql-languageSelector .ql-picker-label {
  padding: 2px 8px;
}
.ql-toolbar .ql-languageSelector .ql-picker-label svg {
  width: 14px;
  height: 14px;
}

.ql-toolbar .ql-templateViewMode {
  min-width: 90px;
  background-color: var(--bs-tertiary-bg);
  margin-left: 6px;
}
.ql-toolbar .ql-templateViewMode .ql-picker-label {
  padding: 2px 8px;
}
.ql-toolbar .ql-templateViewMode .ql-picker-label svg {
  width: 14px;
  height: 14px;
}

.template-viewport--preview .ql-toolbar .ql-picker.ql-expanded {
  z-index: 7;
}

.template-viewport--preview .ql-toolbar .ql-picker-options {
  z-index: 8;
  background: var(--bs-body-bg);
  border: 1px solid var(--bs-border-color);
  border-radius: var(--care-radius-md);
  box-shadow: var(--care-shadow-2);
}

.ql-toolbar .ql-languageSelector.ql-expanded,
.ql-toolbar .ql-templateViewMode.ql-expanded {
  z-index: 10;
}

.ql-toolbar .ql-languageSelector .ql-picker-options,
.ql-toolbar .ql-templateViewMode .ql-picker-options {
  z-index: 11;
}
</style>
