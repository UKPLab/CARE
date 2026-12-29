<template>
  <div class="text-center py-4">
    <div class="welcome-icon rounded-circle mx-auto mb-3">
      <BasicIcon icon-name="robot" :size="28" />
    </div>
    <h2 class="h5">{{ $t('aiChatbot.welcome.title') }}</h2>
    <p class="text-muted mb-4">{{ $t('aiChatbot.welcome.description') }}</p>
    <div class="d-grid gap-2">
      <BasicButton
        v-for="topic in topics"
        :key="topic.id"
        class="btn btn-outline-secondary text-start"
        :title="$t(`aiChatbot.questions.${topic.id}`)"
        @click="$emit('ask', $t(`aiChatbot.questions.${topic.id}`))"
      />
    </div>
    <p class="small text-muted mt-4 mb-0">{{ $t('aiChatbot.preview.notice') }}</p>
  </div>
</template>

<script>
import BasicButton from "@/basic/Button.vue";
import BasicIcon from "@/basic/Icon.vue";
import { accessibleTopics } from "@/assets/aiChatbot.js";

/**
 * Start screen of the AI Chatbot with questions the user has access to.
 *
 * @author Eyad Mohamed
 */
export default {
  name: "AiChatbotWelcome",
  components: {BasicButton, BasicIcon},
  emits: ["ask"],
  computed: {
    topics() {
      return accessibleTopics(this.$store.getters);
    },
  },
};
</script>

<style scoped>
.welcome-icon {
  display: flex;
  width: 56px;
  height: 56px;
  align-items: center;
  justify-content: center;
  color: var(--bs-body-color);
  background: var(--bs-secondary-bg);
}
</style>
