<template>
  <div class="conversation-header d-flex align-items-center justify-content-between border-bottom bg-body px-3 py-2">
    <div class="d-flex flex-column">
      <span class="fw-semibold small text-body">{{ $t('ai.chat.title') }}</span>
      <span class="small text-muted">{{ includeContext ? $t('ai.chat.withContext') : $t('ai.chat.freshConversation') }}</span>
    </div>

    <div class="d-flex align-items-center gap-1">
      <BasicPopupMenu>
        <template #trigger="{ open, toggle }">
          <BasicButton
              class="btn-icon btn-sm"
              icon="plus-lg"
              :tooltip="$t('ai.chat.newConversation')"
              :aria-label="$t('ai.chat.newConversation')"
              aria-haspopup="menu"
              :aria-expanded="open"
              :disabled="isBusy || readOnly"
              @click="toggle"
          />
        </template>
        <div class="care-native-menu__group">{{ $t('ai.chat.newConversation') }}</div>
        <BasicButton
            class="popup-menu-item text-wrap"
            role="menuitem"
            :disabled="isBusy || readOnly"
            @click="$emit('new', true)"
        >
          <span class="conversation-item">
            <span class="d-block">{{ $t('ai.chat.withContext') }}</span>
            <span class="d-block small text-muted">{{ contextDescription || $t('ai.chat.contextDescription') }}</span>
          </span>
        </BasicButton>
        <BasicButton
            class="popup-menu-item text-wrap"
            role="menuitem"
            :disabled="isBusy || readOnly"
            @click="$emit('new', false)"
        >
          <span class="conversation-item">
            <span class="d-block">{{ $t('ai.chat.freshConversation') }}</span>
            <span class="d-block small text-muted">{{ $t('ai.chat.freshDescription') }}</span>
          </span>
        </BasicButton>
      </BasicPopupMenu>

      <BasicPopupMenu>
        <template #trigger="{ open, toggle }">
          <BasicButton
              class="btn-icon btn-sm"
              icon="clock-history"
              :tooltip="$t('ai.chat.history')"
              :aria-label="$t('ai.chat.history')"
              aria-haspopup="menu"
              :aria-expanded="open"
              :disabled="isBusy"
              @click="toggle"
          />
        </template>
        <div class="care-native-menu__group">{{ $t('ai.chat.recentChats') }}</div>
        <div class="conversation-history-list">
          <BasicButton
              v-for="conversation in conversations"
              :key="conversation.id"
              class="popup-menu-item"
              role="menuitemradio"
              :aria-checked="Number(conversation.id) === activeConversationId"
              :title="title(conversation)"
              @click="$emit('select', Number(conversation.id))"
          >
            <span class="conversation-item flex-grow-1">
              <span class="d-block text-truncate">{{ title(conversation) }}</span>
              <span class="d-block text-truncate small text-muted">
                <template v-if="conversation.includeContext === false">{{ $t('ai.chat.fresh') }} · </template>{{ dateLabel(conversation) }}
              </span>
            </span>
            <BasicIcon
                v-if="Number(conversation.id) === activeConversationId"
                icon-name="check2"
                :size="16"
            />
          </BasicButton>
          <BasicButton v-if="conversations.length === 0" class="popup-menu-item" disabled>
            {{ $t('ai.chat.noChats') }}
          </BasicButton>
        </div>
      </BasicPopupMenu>
    </div>
  </div>
</template>

<script>
import BasicButton from "@/basic/Button.vue";
import BasicIcon from "@/basic/Icon.vue";
import BasicPopupMenu from "@/basic/PopupMenu.vue";
import {formatLocalizedDateTime} from "@/assets/utils";

/**
 * AI conversation header: start a new chat and switch between past ones.
 *
 * @author Mohammed Rawhani
 */
export default {
  name: "AiConversationHeader",
  components: {BasicButton, BasicIcon, BasicPopupMenu},
  props: {
    contextDescription: {
      type: String,
      required: false,
      default: "",
    },
    includeContext: {
      type: Boolean,
      required: false,
      default: true,
    },
    conversations: {
      type: Array,
      required: false,
      default: () => [],
    },
    activeConversationId: {
      type: Number,
      required: false,
      default: null,
    },
    isBusy: {
      type: Boolean,
      required: false,
      default: false,
    },
    readOnly: {
      type: Boolean,
      required: false,
      default: false,
    },
  },
  emits: ["new", "select"],
  methods: {
    /**
     * Title line: the conversation's first message.
     *
     * @param {Object} conversation - Conversation summary from the backend.
     * @returns {string} Title text.
     */
    title(conversation) {
      return conversation.title || this.$t("ai.chat.newChat");
    },
    /**
     * Subtitle line: the conversation's last-updated date and time.
     *
     * @param {Object} conversation - Conversation summary from the backend.
     * @returns {string} Localised date-time, or empty when unavailable.
     */
    dateLabel(conversation) {
      return formatLocalizedDateTime(conversation.updatedAt || conversation.createdAt);
    },
  },
};
</script>

<style scoped>
.conversation-header {
  flex-shrink: 0;
}

/* Two lines per entry; long titles and descriptions stay within this width. */
.conversation-item {
  max-width: 19rem;
  line-height: 1.3;
}

/* Many past chats: the list scrolls within half the screen height (dev #604) */
.conversation-history-list {
  max-height: 50vh;
  overflow-y: auto;
  scrollbar-width: thin;
}
</style>
