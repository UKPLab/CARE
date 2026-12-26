/**
 * Manages content synchronization and persistence for TemplateEditor.vue.
 *
 * Buffers Quill content changes, handles debounced saving, and flushes
 * pending edits before closing or discarding a template.
 * Also warns users about unsaved changes when leaving the page.
 *
 * Exports data, computed properties, and methods for spread
 * composition into TemplateEditor.vue.
 *
 * @author Mohammad Elwan
 */

import Quill from "quill";
import {deltaToDb} from "editor-delta-conversion";
import { resolveApiMessage } from "@/assets/utils";

const Delta = Quill.import('delta');

// Fresh data factory so content-sync state is never shared across component instances
export function templateContentSyncData() {
  return {
    deltaBuffer: [],
    pendingEdit: null,
    saving: false,
    saveStatus: "",
    firstVersion: null,
    beforeUnloadHandler: null,
  };
}

export const templateContentSyncComputed = {
  debounceTimeForEdits() {
    return parseInt(this.$store.getters["settings/getValue"]("editor.edits.debounceTime"), 10);
  },
};

export const templateContentSyncMethods = {
  /**
   * Whether the editor content differs from what was last loaded for this language.
   * @returns {boolean}
   */
  hasUnsavedChanges() {
    if (this.firstVersion === null || !this.editor) {
      return false;
    }
    return this.editor.getEditor().root.innerHTML !== this.firstVersion;
  },
  /**
   * Warn on full-page unload (forced URL navigation / tab close) when there are unsaved edits.
   * @param {BeforeUnloadEvent} event
   */
  handleBeforeUnload(event) {
    if (this.hasUnsavedChanges()) {
      event.preventDefault();
    }
  },
  /**
   * Request close/save of the current language.
   * Used by the route guard so navigation can be blocked when save fails (e.g. missing required placeholders).
   *
   * @returns {Promise<Object>}
   */
  requestClose() {
    return new Promise((resolve) => {
      this.$socket.emit(
        "templateClose",
        { templateId: this.templateId, language: this.selectedLanguage },
        (res) => resolve(res || { success: false })
      );
    });
  },
  /**
   * Discard draft edits without merging into template_content.
   * Used when leaving after invalid content.
   *
   * @returns {Promise<Object>}
   */
  requestDiscard() {
    return new Promise((resolve) => {
      this.$socket.emit(
        "templateDiscardDrafts",
        { templateId: this.templateId, language: this.selectedLanguage },
        (res) => resolve(res || { success: false })
      );
    });
  },
  async saveCurrentLanguage(leaving = false) {
    if (this.saving) return null;
    this.saving = true;
    try {
      if (!await this.flushPendingEdits()) return null;
      const version = this.editor.getEditor().root.innerHTML;
      const res = await this.requestClose();
      if (res.success) {
        this.firstVersion = version;
        this.$emit("update:data", { firstVersion: version, currentVersion: this.editor.getEditor().root.innerHTML });
        this.saveStatus = this.deltaBuffer.length ? "templates.editor.unsaved" : "templates.editor.saved";
      } else {
        this.saveStatus = "templates.editor.toasts.templateSaveFailed";
        if (!leaving) {
          this.eventBus.emit("toast", {
            title: this.$t(this.saveStatus),
            message: resolveApiMessage(res),
            variant: "danger",
          });
        }
      }
      // Keep the editor open if the user typed during validation.
      return this.deltaBuffer.length ? null : res;
    } finally {
      this.saving = false;
      if (this.deltaBuffer.length && this.saveStatus === "templates.editor.unsaved") this.debouncedProcessDelta();
    }
  },

  async flushPendingEdits() {
    this.debouncedProcessDelta?.cancel();
    while (this.pendingEdit || this.deltaBuffer.length) {
      if (this.pendingEdit) {
        if (!await this.pendingEdit) return false;
        continue;
      }
      const batch = this.deltaBuffer.splice(0);
      const combined = batch.reduce((acc, delta) => acc.compose(delta), new Delta());
      const ops = deltaToDb(combined.ops);
      if (!ops.length) continue;
      this.pendingEdit = new Promise((resolve) => {
        this.$socket.emit("templateEditContent", {
          templateId: this.templateId,
          language: this.selectedLanguage,
          ops,
        }, resolve);
      }).then((res) => {
        this.pendingEdit = null;
        if (!res?.success) {
          this.deltaBuffer.unshift(...batch);
          this.saveStatus = "templates.editor.toasts.templateSaveFailed";
          this.eventBus.emit("toast", {
            title: this.$t("templates.editor.toasts.previousEditFailed"),
            message: resolveApiMessage(res),
            variant: "danger",
          });
          return false;
        }
        this.$emit("update:data", {
          firstVersion: this.firstVersion,
          currentVersion: this.editor.getEditor().root.innerHTML,
        });
        return true;
      });
      if (!await this.pendingEdit) return false;
    }
    return true;
  },

  handleTextChange(delta, oldContents, source) {
    if (source === "user") {
      this.saveStatus = "templates.editor.unsaved";
      this.deltaBuffer.push(delta);
      if (!this.saving) this.debouncedProcessDelta();
      this.emitContentForPlaceholders();
    }
  },
};
