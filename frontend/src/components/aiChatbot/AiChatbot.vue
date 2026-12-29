<template>
  <Transition name="ai-chatbot" appear>
    <aside
      v-show="open"
      class="ai-chatbot border-start bg-body"
      :class="{docked: dockWidth > 0, dragging}"
      :style="{'--ai-chatbot-width': `${panelWidth}px`}"
      :aria-label="$t('aiChatbot.title')"
      @keydown.esc="$emit('close')"
    >
      <SidebarResizeHandle
        id="aiChatbotResize"
        class="resize-handle"
        role="separator"
        tabindex="0"
        aria-orientation="vertical"
        :aria-label="$t('aiChatbot.resize')"
        :aria-valuenow="panelWidth"
        :aria-valuemin="minWidth"
        :aria-valuemax="maxWidth"
        :width="panelWidth"
        :min="minWidth"
        :max="maxWidth"
        @drag-start="dragging = true"
        @update:width="resize"
        @drag-end="dragging = false"
        @keydown="onResizeKey"
      />
      <AiChatbotHeader
        :empty="messages.length === 0"
        :expanded="expanded"
        :expandable="maxWidth > defaultWidth"
        @new-conversation="startNewConversation"
        @toggle-expanded="expanded = !expanded"
        @close="$emit('close')"
      />

      <AiConversationBody ref="body" role="log" :aria-busy="!!activeRequest" :follow-latest="true">
        <AiChatbotWelcome v-if="messages.length === 0" @ask="send" />
        <AiConversationMessage
          v-for="message in messages"
          :key="message.id"
          :message="message"
          :retryable="message.id === retryableMessageId"
          :is-busy="!!activeRequest"
          @retry="retry"
        >
          <template #actions>
            <AiChatbotMessageActions :message="message" @navigate="onNavigate" />
          </template>
        </AiConversationMessage>
      </AiConversationBody>

      <AiChatbotComposer ref="composer" :pending="!!activeRequest" @send="send" @stop="stop" />
    </aside>
  </Transition>
</template>

<script>
import { markRaw } from "vue";
import SidebarResizeHandle from "@/basic/sidebar/SidebarResizeHandle.vue";
import AiConversationBody from "@/components/aiAssistant/AiConversationBody.vue";
import AiConversationMessage from "@/components/aiAssistant/AiConversationMessage.vue";
import AiChatbotComposer from "./AiChatbotComposer.vue";
import AiChatbotHeader from "./AiChatbotHeader.vue";
import AiChatbotMessageActions from "./AiChatbotMessageActions.vue";
import AiChatbotWelcome from "./AiChatbotWelcome.vue";
import { AI_MESSAGE_ROLES, AI_MESSAGE_STATUSES } from "@/assets/aiMessageTypes";
import { requestChatbotReply } from "@/assets/aiChatbotMock.js";

const DEFAULT_WIDTH = 400;
const MIN_WIDTH = 320;
// Largest share of the window the panel may take.
const MAX_WINDOW_SHARE = 0.5;
// Width in px one press of an arrow key adds or removes.
const RESIZE_STEP = 20;
// From this window width the dashboard makes room for the panel; below it the panel covers the page.
const DOCK_WINDOW_WIDTH = 1200;
// Below this window width the panel fills the screen (see the media query in the styles).
const FULL_SCREEN_WIDTH = 768;

/**
 * AI Chatbot panel on the right side of the dashboard.
 *
 * Owns the conversation, which exists only in this component: hiding the panel keeps it, unmounting
 * (logout) removes it. At most one reply is pending; text that arrives after it was stopped or
 * replaced is ignored. The user can change the width; expanding shows the largest width on top of
 * the page. Emits the width the page has to leave free, or 0.
 *
 * @author Eyad Mohamed
 */
export default {
  name: "AiChatbot",
  components: {
    SidebarResizeHandle,
    AiConversationBody,
    AiConversationMessage,
    AiChatbotComposer,
    AiChatbotHeader,
    AiChatbotMessageActions,
    AiChatbotWelcome,
  },
  props: {
    open: {
      type: Boolean,
      required: true,
    },
  },
  emits: ["close", "dock"],
  data() {
    return {
      messages: [],
      lastMessageId: 0,
      // Pending reply: {messageId, controller}
      activeRequest: null,
      expanded: false,
      dragging: false,
      // Width chosen by the user; smaller windows may limit it
      width: DEFAULT_WIDTH,
      defaultWidth: DEFAULT_WIDTH,
      minWidth: MIN_WIDTH,
      windowWidth: window.innerWidth,
    };
  },
  computed: {
    /** Whether the page has enough room beside the panel. */
    wide() {
      return this.windowWidth >= DOCK_WINDOW_WIDTH;
    },
    maxWidth() {
      return Math.max(DEFAULT_WIDTH, Math.round(this.windowWidth * MAX_WINDOW_SHARE));
    },
    panelWidth() {
      return this.expanded ? this.maxWidth : Math.min(this.width, this.maxWidth);
    },
    dockWidth() {
      return this.open && this.wide && !this.expanded ? this.panelWidth : 0;
    },
    retryableMessageId() {
      const last = this.messages.at(-1);
      return [AI_MESSAGE_STATUSES.FAILED, AI_MESSAGE_STATUSES.ABORTED].includes(last?.status) ? last.id : null;
    },
  },
  watch: {
    dockWidth: {
      handler(width) {
        this.$emit("dock", width);
      },
      immediate: true,
    },
    open() {
      this.onOpenChange();
    },
  },
  mounted() {
    window.addEventListener("resize", this.updateWindowWidth);
    this.onOpenChange();
  },
  beforeUnmount() {
    window.removeEventListener("resize", this.updateWindowWidth);
    this.cancelRequest();
    this.$emit("dock", 0);
  },
  methods: {
    /** Reads the window width, which limits the panel and decides whether it docks. */
    updateWindowWidth() {
      this.windowWidth = window.innerWidth;
    },
    /**
     * Sets the width of the panel; an expanded panel returns beside the page.
     * @param {number} width Width in px
     * @returns {void}
     */
    resize(width) {
      this.width = Math.min(Math.max(width, MIN_WIDTH), this.maxWidth);
      this.expanded = false;
    },
    /**
     * Resizes with the arrow keys while the handle is focused.
     * @param {KeyboardEvent} event Keydown event
     * @returns {void}
     */
    onResizeKey(event) {
      const step = {ArrowLeft: RESIZE_STEP, ArrowRight: -RESIZE_STEP}[event.key];
      if (step) {
        event.preventDefault();
        this.resize(this.panelWidth + step);
      }
    },
    /** Shows the newest message and focuses the input when the panel opens. */
    onOpenChange() {
      if (this.open) {
        this.scrollToBottom({force: true});
        this.$refs.composer.focus();
      }
    },
    /**
     * Scrolls to the newest message.
     * @param {Object} [options] Options of AiConversationBody.scrollToBottom
     * @returns {void}
     */
    scrollToBottom(options) {
      this.$refs.body?.scrollToBottom(options);
    },
    /**
     * Adds one message to the conversation.
     * @param {number} role AI_MESSAGE_ROLES value
     * @param {number} status AI_MESSAGE_STATUSES value
     * @param {string} [content] Message text
     * @returns {number} Message id
     */
    addMessage(role, status, content = "") {
      const id = ++this.lastMessageId;
      this.messages.push({id, role, status, content, actions: []});
      return id;
    },
    /**
     * Sends a typed or suggested question.
     * @param {string} question Question text
     * @returns {Promise<void>|undefined} Resolves when the reply has ended
     */
    send(question) {
      const content = question.trim();
      if (!content || this.activeRequest) {
        return;
      }
      this.addMessage(AI_MESSAGE_ROLES.USER, AI_MESSAGE_STATUSES.COMPLETED, content);
      this.$refs.composer.focus();
      return this.requestReply();
    },
    /**
     * Requests a reply to the conversation and shows it while it is written.
     * @returns {Promise<void>} Resolves when the reply has completed, failed or been stopped
     */
    async requestReply() {
      const messages = this.messages
        .filter((message) => message.status === AI_MESSAGE_STATUSES.COMPLETED)
        .map(({role, content}) => ({role, content}));
      const messageId = this.addMessage(AI_MESSAGE_ROLES.ASSISTANT, AI_MESSAGE_STATUSES.PENDING);
      const controller = new AbortController();
      // markRaw: a reactive proxy cannot call the native abort()
      this.activeRequest = {messageId, controller: markRaw(controller)};
      this.scrollToBottom({force: true});
      try {
        const {content, actions} = await requestChatbotReply({
          messages,
          signal: controller.signal,
          onDelta: (text) => this.appendText(messageId, text),
        }, {t: this.$t, getters: this.$store.getters});
        this.finishReply(messageId, {status: AI_MESSAGE_STATUSES.COMPLETED, content, actions});
      } catch (_error) {
        this.finishReply(messageId, {status: AI_MESSAGE_STATUSES.FAILED});
      }
    },
    /**
     * Adds partial text to the pending reply.
     * @param {number} messageId Reply the text belongs to
     * @param {string} text Partial text
     * @returns {void}
     */
    appendText(messageId, text) {
      if (this.activeRequest?.messageId === messageId) {
        this.messages.at(-1).content += text;
        this.scrollToBottom();
      }
    },
    /**
     * Ends the pending reply. Results of a reply that is no longer pending are ignored.
     * @param {number} messageId Reply to end
     * @param {Object} changes Final message fields
     * @returns {void}
     */
    finishReply(messageId, changes) {
      if (this.activeRequest?.messageId === messageId) {
        Object.assign(this.messages.at(-1), changes);
        this.activeRequest = null;
        this.scrollToBottom();
      }
    },
    /** Cancels the pending reply, if any, without changing its message. */
    cancelRequest() {
      const request = this.activeRequest;
      this.activeRequest = null;
      request?.controller.abort();
    },
    /** Stops the pending reply on the user's request. */
    stop() {
      if (this.activeRequest) {
        this.messages.at(-1).status = AI_MESSAGE_STATUSES.ABORTED;
        this.cancelRequest();
        this.$refs.composer.focus();
      }
    },
    /**
     * Replaces a failed or stopped reply with a new one.
     * @returns {Promise<void>|undefined} Resolves when the reply has ended
     */
    retry() {
      if (this.retryableMessageId === null) {
        return;
      }
      this.messages.pop();
      return this.requestReply();
    },
    /** Discards the conversation and shows the welcome screen. */
    startNewConversation() {
      this.cancelRequest();
      this.messages = [];
      this.$refs.composer.focus();
    },
    /** Reveals the opened page where the panel fills the screen. */
    onNavigate() {
      if (this.windowWidth < FULL_SCREEN_WIDTH) {
        this.$emit("close");
      }
    },
  },
};
</script>

<style scoped>
/* Below the top bar (z-index 1030), so its menus stay usable, and below all modals. */
.ai-chatbot {
  position: fixed;
  top: 52.5px;
  right: 0;
  bottom: 0;
  z-index: 1025;
  display: flex;
  width: var(--ai-chatbot-width);
  flex-direction: column;
  overflow: hidden;
  box-shadow: -4px 0 16px rgba(0, 0, 0, 0.12);
  transition: width 0.15s ease-in-out;
}

.ai-chatbot.docked {
  box-shadow: none;
}

/* The panel follows the pointer without delay. */
.ai-chatbot.dragging {
  z-index: 1035;
  transition: none;
}

/* Covers the window, including the top bar, while dragging, so the resize cursor stays when the pointer leaves the edge. */
.dragging .resize-handle::before {
  position: fixed;
  inset: 0;
  cursor: col-resize;
  content: "";
}

/* The shared handle only marks itself with the cursor; the thin line leaves its grab area as it is. */
.resize-handle:hover,
.resize-handle:focus-visible,
.dragging .resize-handle {
  outline: none;
  box-shadow: inset 3px 0 0 var(--care-primary);
}

.ai-chatbot-enter-active,
.ai-chatbot-leave-active {
  transition: opacity 0.15s ease-in-out, transform 0.15s ease-in-out;
}

.ai-chatbot-enter-from,
.ai-chatbot-leave-to {
  opacity: 0;
  transform: translateX(24px);
}

/* Here the top bar can wrap to two rows and would hide the panel header, so the panel covers it. */
@media (max-width: 991.98px) {
  .ai-chatbot {
    top: 0;
    z-index: 1035;
  }
}

@media (max-width: 767.98px) {
  .ai-chatbot {
    width: 100%;
  }

  .resize-handle {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .ai-chatbot,
  .ai-chatbot-enter-active,
  .ai-chatbot-leave-active {
    transition: none;
  }
}

@media print {
  .ai-chatbot {
    display: none;
  }
}
</style>
