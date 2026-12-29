<template>
  <form class="chatbot-composer border-top p-2" @submit.prevent="submit">
    <div class="composer-box border">
      <textarea
        ref="textarea"
        v-model="draft"
        class="form-control composer-textarea border-0 shadow-none bg-transparent"
        rows="1"
        :placeholder="$t('aiChatbot.placeholder')"
        :aria-label="$t('aiChatbot.placeholder')"
        @keydown.enter.exact="onEnter"
      />
      <BasicButton
        v-if="pending"
        class="btn btn-outline-danger btn-sm rounded-circle composer-button"
        :title="$t('aiChatbot.stop')"
        :aria-label="$t('aiChatbot.stop')"
        @click="$emit('stop')"
      >
        <BasicIcon icon-name="stop-circle" />
      </BasicButton>
      <BasicButton
        v-else
        class="btn btn-primary btn-sm rounded-circle composer-button"
        :title="$t('common.send')"
        :aria-label="$t('common.send')"
        :disabled="!canSend"
        @click="submit"
      >
        <BasicIcon icon-name="send" />
      </BasicButton>
    </div>
    <p class="disclaimer text-muted text-center mt-2 mb-0">
      {{ $t('aiChatbot.preview.disclaimer') }} {{ $t('aiChatbot.disclaimer') }}
    </p>
  </form>
</template>

<script>
import BasicButton from "@/basic/Button.vue";
import BasicIcon from "@/basic/Icon.vue";

// Upper bound for the auto-growing textarea, as in the study chat.
const MAX_TEXTAREA_HEIGHT = 100;

/**
 * Message input of the AI Chatbot. Owns the draft, which stays editable while a reply is pending.
 *
 * @author Eyad Mohamed
 */
export default {
  name: "AiChatbotComposer",
  components: {BasicButton, BasicIcon},
  props: {
    /** Whether a reply is pending; offers stopping it instead of sending. */
    pending: {
      type: Boolean,
      required: true,
    },
  },
  emits: ["send", "stop"],
  data() {
    return {
      draft: "",
    };
  },
  computed: {
    canSend() {
      return !this.pending && this.draft.trim().length > 0;
    },
  },
  watch: {
    draft() {
      this.$nextTick(this.autoGrow);
    },
  },
  methods: {
    /** Sends the draft and clears the input. */
    submit() {
      if (this.canSend) {
        this.$emit("send", this.draft);
        this.draft = "";
      }
    },
    /**
     * Sends on Enter, except while an input method (e.g. Japanese) uses Enter to confirm a word.
     * @param {KeyboardEvent} event Keydown event
     * @returns {void}
     */
    onEnter(event) {
      if (!event.isComposing) {
        event.preventDefault();
        this.submit();
      }
    },
    /** Focuses the input once it is visible. */
    focus() {
      this.$nextTick(() => this.$refs.textarea?.focus());
    },
    /** Grows the textarea with its content up to the maximum height. */
    autoGrow() {
      const textarea = this.$refs.textarea;
      if (textarea) {
        textarea.style.height = "auto";
        textarea.style.height = `${Math.min(textarea.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`;
      }
    },
  },
};
</script>

<style scoped>
.chatbot-composer {
  flex-shrink: 0;
}

.composer-box {
  display: flex;
  align-items: flex-end;
  padding-right: 0.25rem;
  border-radius: 1rem;
  transition: border-color 0.15s ease-in-out, box-shadow 0.15s ease-in-out;
}

.composer-box:focus-within {
  border-color: var(--care-primary) !important;
  box-shadow: 0 0 0 0.2rem color-mix(in srgb, var(--care-primary) 20%, transparent);
}

.composer-textarea {
  min-height: 40px;
  max-height: 100px;
  overflow-y: auto;
  resize: none;
}

.composer-button {
  display: inline-flex;
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  margin-bottom: 3px;
  padding: 0;
}

.disclaimer {
  font-size: 0.75rem;
}
</style>
