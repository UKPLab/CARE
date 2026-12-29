<template>
  <header class="chatbot-header border-bottom px-3 py-2">
    <BasicIcon class="chatbot-logo" icon-name="robot" :size="20" />
    <span class="fw-semibold text-truncate">{{ $t('aiChatbot.title') }}</span>
    <span class="badge rounded-pill bg-secondary-subtle text-secondary-emphasis">{{ $t('aiChatbot.preview.badge') }}</span>
    <BasicButton
      class="btn btn-sm header-button care-focus-ring ms-auto"
      :title="$t('aiChatbot.newConversation')"
      :aria-label="$t('aiChatbot.newConversation')"
      :disabled="empty"
      @click="$emit('new-conversation')"
    >
      <BasicIcon icon-name="plus-lg" />
    </BasicButton>
    <BasicButton
      v-if="expandable"
      class="btn btn-sm header-button care-focus-ring"
      :title="expandLabel"
      :aria-label="expandLabel"
      @click="$emit('toggle-expanded')"
    >
      <BasicIcon :icon-name="expanded ? 'arrows-angle-contract' : 'arrows-angle-expand'" />
    </BasicButton>
    <BasicButton
      class="btn btn-sm header-button care-focus-ring"
      :title="$t('common.close')"
      :aria-label="$t('common.close')"
      @click="$emit('close')"
    >
      <BasicIcon icon-name="x-lg" />
    </BasicButton>
  </header>
</template>

<script>
import BasicButton from "@/basic/Button.vue";
import BasicIcon from "@/basic/Icon.vue";

/**
 * Title bar of the AI Chatbot with the preview badge and the panel actions.
 *
 * @author Eyad Mohamed
 */
export default {
  name: "AiChatbotHeader",
  components: {BasicButton, BasicIcon},
  props: {
    /** Whether there is no conversation to discard. */
    empty: {
      type: Boolean,
      required: true,
    },
    expanded: {
      type: Boolean,
      required: true,
    },
    /** Whether the window has room for a larger panel. */
    expandable: {
      type: Boolean,
      required: true,
    },
  },
  emits: ["new-conversation", "toggle-expanded", "close"],
  computed: {
    expandLabel() {
      return this.expanded ? this.$t("aiChatbot.restore") : this.$t("aiChatbot.expand");
    },
  },
};
</script>

<style scoped>
.chatbot-header {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 0.5rem;
}

.chatbot-logo {
  flex-shrink: 0;
  color: var(--bs-body-color);
}

.header-button {
  flex-shrink: 0;
  border: none;
  color: var(--bs-secondary-color);
}

.header-button:hover:not(:disabled),
.header-button:focus-visible {
  color: var(--bs-body-color);
  background: var(--bs-secondary-bg);
  box-shadow: none;
}
</style>
