<template>
  <div class="d-flex justify-content-between align-items-center p-1 card-header">
    <span class="d-flex align-items-center gap-1">
      <!-- Always visible: inspect and copy -->
      <BasicButton
        class="btn-icon"
        icon="info-circle"
        :tooltip="$t('basic.graph.inspectNode')"
        :disabled="!activateEditNode"
        @click="$emit('inspect')"
      />
      <BasicButton
        class="btn-icon"
        icon="copy"
        :tooltip="$t('basic.graph.copyNode')"
        :disabled="!activateEditNode"
        @click="$emit('copy')"
      />
      <!-- Edit mode buttons -->
      <template v-if="editable">
        <BasicButton
          class="btn-icon"
          :rotate-icon="180"
          icon="node-plus"
          :tooltip="$t('basic.graph.addNodeBefore')"
          :disabled="!activateAddNode"
          @click="$emit('add-before')"
        />
        <BasicButton
          class="btn-icon"
          :disabled="!activateAddNode"
          icon="node-plus"
          :tooltip="$t('basic.graph.addNodeAfter')"
          @click="$emit('add-after')"
        />
        <BasicButton
          class="btn-icon"
          icon="dash-circle"
          :tooltip="$t('basic.graph.removeNode')"
          :disabled="!activateRemoveNode"
          @click="$emit('remove')"
        />
        <BasicButton
          class="btn-icon"
          icon="pencil"
          :tooltip="$t('basic.graph.editNode')"
          :disabled="!activateEditNode"
          @click="$emit('edit')"
        />
        <BasicPopupMenu v-if="activatePasteNode" align="start">
          <template #trigger="{ open, toggle }">
            <BasicButton
              class="btn-icon"
              icon="clipboard"
              :tooltip="$t('basic.graph.pasteCopiedNode')"
              aria-haspopup="menu"
              :aria-expanded="open"
              @click="toggle"
            />
          </template>
          <BasicButton
            class="popup-menu-item"
            role="menuitem"
            :rotate-icon="180"
            icon="node-plus"
            :text="$t('basic.graph.pasteBeforeSelectedNode')"
            @click="$emit('paste-before')"
          />
          <BasicButton
            class="popup-menu-item"
            role="menuitem"
            icon="node-plus"
            :text="$t('basic.graph.pasteAfterSelectedNode')"
            @click="$emit('paste-after')"
          />
        </BasicPopupMenu>
      </template>
      <!-- Readonly indicator -->
      <span v-else class="badge bg-secondary ms-1 align-middle d-inline-flex align-items-center gap-1">
        <BasicIcon icon-name="lock-fill" :size="12" />
        {{ $t("basic.graph.readOnly") }}
      </span>
    </span>
  </div>
</template>

<script>
import BasicButton from "@/basic/Button.vue";
import BasicIcon from "@/basic/Icon.vue";
import BasicPopupMenu from "@/basic/PopupMenu.vue";

/**
 * Buttons above the workflow graph (Graph.vue). It only emits what was clicked; the graph knows the selected node.
 */
export default {
  name: "GraphToolbar",
  components: {BasicButton, BasicIcon, BasicPopupMenu},
  props: {
    editable: {type: Boolean, default: true},
    activateEditNode: {type: Boolean, default: false},
    activateAddNode: {type: Boolean, default: false},
    activateRemoveNode: {type: Boolean, default: false},
    // Shows the paste menu
    activatePasteNode: {type: Boolean, default: false},
  },
  emits: ["inspect", "copy", "add-before", "add-after", "remove", "edit", "paste-before", "paste-after"],
};
</script>
