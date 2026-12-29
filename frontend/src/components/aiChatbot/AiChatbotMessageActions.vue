<template>
  <div class="d-flex flex-wrap align-items-center gap-2 mt-2">
    <router-link
      v-for="page in pages"
      :key="page.id"
      class="btn btn-sm btn-outline-primary"
      :to="`/dashboard/${page.path}`"
      @click="$emit('navigate')"
    >
      {{ $t('aiChatbot.goTo', {page: pageLabel(page)}) }}
    </router-link>
    <BasicButton
      class="btn btn-sm copy-button care-focus-ring"
      :title="copyLabel"
      :aria-label="copyLabel"
      @click="copy"
    >
      <BasicIcon :icon-name="copied ? 'check2' : 'clipboard'" />
    </BasicButton>
    <span class="visually-hidden" role="status">{{ copied ? $t('aiChatbot.copied') : '' }}</span>
  </div>
</template>

<script>
import BasicButton from "@/basic/Button.vue";
import BasicIcon from "@/basic/Icon.vue";
import { navElementLabel } from "@/components/dashboard/navigation/helpers/navLabels.js";
import { findAccessiblePage } from "@/assets/aiChatbot.js";

const COPIED_MS = 2000;

/**
 * Actions below a completed chatbot reply: links to dashboard pages and copying the text.
 *
 * A reply only names a page. The link comes from the navigation table and is left out if the
 * user has no access, so a reply can never link to an arbitrary address.
 *
 * @author Eyad Mohamed
 */
export default {
  name: "AiChatbotMessageActions",
  components: {BasicButton, BasicIcon},
  props: {
    message: {
      type: Object,
      required: true,
    },
  },
  emits: ["navigate"],
  data() {
    return {
      copied: false,
      copiedTimer: null,
    };
  },
  computed: {
    pages() {
      return this.message.actions
        .filter((action) => action.type === "navigate")
        .map((action) => findAccessiblePage(this.$store.getters, {path: action.path}))
        .filter(Boolean);
    },
    copyLabel() {
      return this.copied ? this.$t("aiChatbot.copied") : this.$t("aiChatbot.copy");
    },
  },
  beforeUnmount() {
    clearTimeout(this.copiedTimer);
  },
  methods: {
    /**
     * @param {Object} page `nav_element` row
     * @returns {string} Page name as shown in the sidebar
     */
    pageLabel(page) {
      return navElementLabel(this.$t, this.$te, page);
    },
    /**
     * Copies the reply as Markdown and confirms it on the button.
     * @returns {Promise<void>}
     */
    async copy() {
      try {
        await navigator.clipboard.writeText(this.message.content);
        this.copied = true;
        clearTimeout(this.copiedTimer);
        this.copiedTimer = setTimeout(() => {
          this.copied = false;
        }, COPIED_MS);
      } catch (_error) {
        this.eventBus.emit("toast", {
          title: this.$t("aiChatbot.title"),
          message: this.$t("aiChatbot.copyFailed"),
          variant: "danger",
        });
      }
    },
  },
};
</script>

<style scoped>
.copy-button {
  border: none;
  color: var(--bs-secondary-color);
}

.copy-button:hover:not(:disabled) {
  color: var(--bs-body-color);
  background: var(--bs-secondary-bg);
  box-shadow: none;
}
</style>
