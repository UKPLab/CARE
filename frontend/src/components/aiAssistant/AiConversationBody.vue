<template>
  <div ref="messageList" class="conversation-body flex-grow-1 p-3" @scroll="onScroll">
    <div
        v-if="loading"
        class="conversation-state text-center text-muted"
    >
      <BasicLoading :text="loadingText" :size="2" text-class="text-muted" />
    </div>

    <div
        v-else-if="empty"
        class="conversation-state text-center text-muted"
    >
      <div class="empty-icon rounded-circle mx-auto mb-3">
        <BasicIcon icon-name="chat-dots" :size="28" />
      </div>
      <div class="fw-semibold text-body">{{ emptyTitle }}</div>
      <div v-if="emptySubtitle" class="small mt-1">{{ emptySubtitle }}</div>
    </div>

    <template v-else>
      <slot />
      <!-- Round arrow button floating at the bottom right (dev: icon instead of text), in CARE's icon button style -->
      <BasicButton
          v-if="followLatest && !followingLatest"
          class="btn-icon btn-sm jump-to-latest"
          text=""
          icon="arrow-down-short"
          :tooltip="$t('ai.chat.jumpToLatest')"
          :aria-label="$t('ai.chat.jumpToLatest')"
          @click="scrollToBottom({force: true})"
      />
    </template>
  </div>
</template>

<script>
import BasicIcon from "@/basic/Icon.vue";
import BasicButton from "@/basic/Button.vue";
import BasicLoading from "@/basic/Loading.vue";

/**
 * Scrollable message body shell shared by AI conversation surfaces.
 *
 * Owns the loading state, empty state, scroll container, and scrolling; the
 * host body supplies the message rendering through the default slot.
 *
 * @author Mohammed Rawhani
 */
export default {
  name: "AiConversationBody",
  components: {BasicIcon, BasicButton, BasicLoading},
  props: {
    followLatest: {
      type: Boolean,
      required: false,
      default: false,
    },
    loading: {
      type: Boolean,
      required: false,
      default: false,
    },
    empty: {
      type: Boolean,
      required: false,
      default: false,
    },
    loadingText: {
      type: String,
      required: false,
      default: "",
    },
    emptyTitle: {
      type: String,
      required: false,
      default: "",
    },
    emptySubtitle: {
      type: String,
      required: false,
      default: "",
    },
  },
  data() {
    return {followingLatest: true};
  },
  methods: {
    /**
     * Scrolls to the newest visible message.
     *
     * @returns {void}
     */
    scrollToBottom({force = false} = {}) {
      if (this.followLatest && !force && !this.followingLatest) {
        return;
      }
      if (force) {
        this.followingLatest = true;
      }
      this.$nextTick(() => {
        const list = this.$refs.messageList;
        if (list) {
          list.scrollTop = list.scrollHeight;
        }
      });
    },
    /** Remembers the reader's position before the next streamed update. */
    onScroll() {
      const list = this.$refs.messageList;
      if (list) {
        this.followingLatest = list.scrollHeight - list.clientHeight - list.scrollTop <= 48;
      }
    },
  },
};
</script>

<style scoped>
/* Floats over the messages, so it needs a solid background. */
/* Floats over the messages: a round icon button with its own surface, so it stays visible */
.jump-to-latest.btn-icon {
  --bs-btn-bg: var(--bs-body-bg);
  --bs-btn-hover-bg: var(--bs-secondary-bg);
  --bs-btn-active-bg: var(--bs-secondary-bg);
  position: sticky;
  bottom: .5rem;
  display: flex;
  width: 2rem;
  height: 2rem;
  margin-left: auto;
  margin-right: .5rem;
  border: 1px solid var(--bs-border-color);
  border-radius: 50%;
  box-shadow: var(--care-shadow-1);
}

[data-bs-theme="dark"] .jump-to-latest.btn-icon {
  --bs-btn-bg: color-mix(in srgb, var(--bs-body-bg) 88%, #ffffff 12%);
  --bs-btn-hover-bg: color-mix(in srgb, var(--bs-body-bg) 80%, #ffffff 20%);
  --bs-btn-active-bg: color-mix(in srgb, var(--bs-body-bg) 80%, #ffffff 20%);
}

.conversation-body {
  min-height: 0;
  overflow-y: auto;
  background: var(--bs-body-bg);
}

.conversation-state {
  display: flex;
  min-height: 260px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}

.empty-icon {
  display: flex;
  width: 56px;
  height: 56px;
  align-items: center;
  justify-content: center;
  background: var(--bs-secondary-bg);
}
</style>
