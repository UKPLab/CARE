<template>
  <div class="template-example-preview-panel">
    <div class="ql-snow template-preview-scroll">
      <p class="template-preview-note">
        {{ $t("templates.editor.viewMode.previewHelp") }}
      </p>
      <TemplatePreviewHtml
        class="ql-editor template-example-preview-inner"
        :html="html"
      />
    </div>
  </div>
</template>

<script>
import TemplatePreviewHtml from "@/components/editor/template/TemplatePreviewHtml.vue";

/**
 * Read-only preview of a template with its placeholders replaced by examples
 */
export default {
  name: "TemplateExamplePreview",
  components: {TemplatePreviewHtml},
  props: {
    html: {type: String, default: ""},
  },
};
</script>

<style scoped>
.template-example-preview-panel {
  display: flex;
  flex-direction: column;
  width: 100%;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--bs-border-color);
  border-top: 0;
  border-radius: 0 0 var(--care-radius-lg) var(--care-radius-lg);
  background: var(--bs-body-bg);
  color: var(--bs-body-color);
}

.template-viewport--preview .template-example-preview-panel {
  flex: 1 1 auto;
}

.template-preview-note {
  margin: 0;
  padding: 12px 15px 0;
  color: var(--bs-secondary-color);
  font-size: .875rem;
}

.template-preview-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
}

.template-example-preview-inner {
  white-space: pre-wrap;
  min-height: 0;
}
</style>
