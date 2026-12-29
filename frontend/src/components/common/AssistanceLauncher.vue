<template>
  <div ref="launcher">
    <template v-if="!chatOpen">
      <BasicButton
        v-if="problemReportEnabled && !chatbotAvailable"
        id="problemReportButton"
        class="btn floating-button"
        icon="bug"
        text=""
        :title="$t('problemReport.button')"
        :aria-label="$t('problemReport.button')"
        aria-haspopup="dialog"
        @click="openReport"
      >
        <LoadIcon :size="22" icon-name="bug" />
      </BasicButton>

      <BasicButton
        v-else-if="chatbotAvailable && !problemReportEnabled"
        ref="opener"
        class="btn floating-button floating-button-visible"
        :title="$t('aiChatbot.launcher.chatbot')"
        :aria-label="$t('aiChatbot.launcher.chatbot')"
        @click="openChatbot"
      >
        <LoadIcon :size="24" icon-name="robot" />
      </BasicButton>

      <!-- The DOM order is the tab order; column-reverse stacks the actions above the button. -->
      <div v-else-if="chatbotAvailable" class="assistance-menu">
        <BasicButton
          ref="opener"
          class="btn floating-button"
          :class="{'menu-open': menuOpen}"
          :title="menuLabel"
          :aria-label="menuLabel"
          :aria-expanded="menuOpen"
          aria-controls="assistanceActions"
          @click="menuOpen = !menuOpen"
        >
          <span class="icon-closed"><LoadIcon :size="26" icon-name="question-lg" /></span>
          <span class="icon-open"><LoadIcon :size="22" icon-name="x-lg" /></span>
        </BasicButton>
        <Transition name="assistance">
          <div
            v-show="menuOpen"
            id="assistanceActions"
            class="assistance-actions"
            role="group"
            :aria-label="$t('aiChatbot.launcher.open')"
          >
            <BasicButton class="btn assistance-action" :title="$t('aiChatbot.launcher.chatbot')" @click="openChatbot">
              <span class="assistance-label">{{ $t('aiChatbot.launcher.chatbot') }}</span>
              <span class="assistance-icon"><LoadIcon :size="20" icon-name="robot" /></span>
            </BasicButton>
            <BasicButton
              class="btn assistance-action"
              :title="$t('problemReport.button')"
              aria-haspopup="dialog"
              @click="openReport"
            >
              <span class="assistance-label">{{ $t('problemReport.button') }}</span>
              <span class="assistance-icon"><LoadIcon :size="20" icon-name="bug" /></span>
            </BasicButton>
          </div>
        </Transition>
      </div>
    </template>

    <!-- Mounted on every page, so an unsent report draft survives navigation. -->
    <ProblemReportModal v-if="problemReportEnabled" ref="problemReportModal" />
    <!-- Created on first use and then only hidden, so the conversation survives closing and navigation. -->
    <AiChatbot v-if="chatbotUsed" :open="chatOpen" @close="closeChatbot" @dock="$emit('dock', $event)" />
  </div>
</template>

<script>
/**
 * Floating bottom-right entry point to the AI Chatbot and the problem report form.
 *
 * Shows a menu when both are available, a direct button when only one is, and nothing otherwise.
 * The chatbot is limited to routes with `meta.aiChatbot`, so it never appears in study sessions.
 * The launcher lives outside the routed page and is destroyed on logout, together with the conversation.
 *
 * @author Akash Gundapuneni, Eyad Mohamed
 */
import LoadIcon from "@/basic/Icon.vue";
import BasicButton from "@/basic/Button.vue";
import ProblemReportModal from "@/components/problem_report/ProblemReportModal.vue";
import AiChatbot from "@/components/aiChatbot/AiChatbot.vue";
import { readReportSettings } from "@/assets/problemReport.js";

export default {
  name: "AssistanceLauncher",
  components: {LoadIcon, BasicButton, ProblemReportModal, AiChatbot},
  emits: ["dock"],
  data() {
    return {
      menuOpen: false,
      chatOpen: false,
      chatbotUsed: false,
    };
  },
  computed: {
    problemReportEnabled() {
      return readReportSettings(this.$store.getters["settings/getValue"]).enabled;
    },
    chatbotAvailable() {
      return this.$route.meta.aiChatbot === true;
    },
    menuLabel() {
      return this.menuOpen ? this.$t("aiChatbot.launcher.close") : this.$t("aiChatbot.launcher.open");
    },
  },
  watch: {
    menuOpen(open) {
      if (open) {
        // pointerdown: the click that opened the menu cannot close it again
        document.addEventListener("pointerdown", this.onPointerDown);
        document.addEventListener("keydown", this.onKeydown);
      } else {
        this.removeMenuListeners();
      }
    },
    "$route.path"() {
      this.menuOpen = false;
    },
    chatbotAvailable(available) {
      if (!available) {
        this.menuOpen = false;
        this.chatOpen = false;
      }
    },
  },
  beforeUnmount() {
    this.removeMenuListeners();
  },
  methods: {
    /** Opens the existing problem report form. */
    openReport() {
      this.menuOpen = false;
      this.$refs.problemReportModal.open();
    },
    /** Opens the chatbot panel, creating it on first use. */
    openChatbot() {
      this.menuOpen = false;
      this.chatbotUsed = true;
      this.chatOpen = true;
    },
    /** Hides the chatbot panel and returns the focus to the button that opens it. */
    closeChatbot() {
      this.chatOpen = false;
      this.focusOpener();
    },
    /** Focuses the visible launcher button once it is rendered. */
    focusOpener() {
      this.$nextTick(() => this.$refs.opener?.$el.focus());
    },
    /**
     * Collapses the menu when the user presses outside of it.
     * @param {PointerEvent} event Pointer event on the document
     * @returns {void}
     */
    onPointerDown(event) {
      if (!this.$refs.launcher.contains(event.target)) {
        this.menuOpen = false;
      }
    },
    /**
     * Collapses the menu on Escape.
     * @param {KeyboardEvent} event Keyboard event on the document
     * @returns {void}
     */
    onKeydown(event) {
      if (event.key === "Escape") {
        this.menuOpen = false;
        this.focusOpener();
      }
    },
    /** Removes the document listeners of the open menu. */
    removeMenuListeners() {
      document.removeEventListener("pointerdown", this.onPointerDown);
      document.removeEventListener("keydown", this.onKeydown);
    },
  },
}
</script>

<style scoped>
/* Floats above page content but below Bootstrap modals (z-index 1050+).
   The doubled class outranks Bootstrap's .btn radius, border and padding.
   Dark on white in both themes, hence the fixed colours. --bs-dark is the tone of the sidebar icons. */
.btn.floating-button {
  z-index: 1040;
  width: 52px;
  height: 52px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--bs-border-color);
  border-radius: 50%;
  color: var(--bs-dark);
  background: var(--bs-white);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.25);
  transition: transform 0.15s ease-in-out, box-shadow 0.15s ease-in-out, filter 0.15s ease-in-out;
}

.btn.floating-button:hover,
.btn.floating-button:focus-visible {
  color: var(--bs-dark);
  background: var(--bs-white);
  filter: brightness(0.92);
}

/* :not(:disabled) outranks the hover shadow of BasicButton. */
.btn.floating-button:hover:not(:disabled),
.btn.floating-button:focus-visible {
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.3);
}

.btn.floating-button:active {
  filter: brightness(0.85);
}

.btn.floating-button:focus-visible,
.btn.assistance-action:focus-visible {
  outline: 2px solid var(--care-primary);
  outline-offset: 3px;
}

/* Problem report only: tucked into the corner until it is hovered or focused. */
#problemReportButton {
  position: fixed;
  right: 0;
  bottom: 0;
  border: none;
  color: var(--care-on-primary);
  background: var(--care-primary);
  transform: translate(50%, 50%);
}

#problemReportButton:hover,
#problemReportButton:focus-visible {
  transform: translate(-8px, -8px);
}

.floating-button-visible,
.assistance-menu {
  position: fixed;
  right: 16px;
  bottom: 16px;
}

.assistance-menu {
  z-index: 1040;
  display: flex;
  flex-direction: column-reverse;
  align-items: flex-end;
  gap: 12px;
  /* Only the buttons take clicks, not the space around them. */
  pointer-events: none;
}

.assistance-menu .btn {
  pointer-events: auto;
}

.icon-closed,
.icon-open {
  position: absolute;
  display: inline-flex;
  transition: opacity 0.15s ease-in-out, transform 0.15s ease-in-out;
}

.icon-open,
.menu-open .icon-closed {
  opacity: 0;
  transform: rotate(-90deg);
}

.menu-open .icon-open {
  opacity: 1;
  transform: none;
}

.assistance-actions {
  display: flex;
  flex-direction: column-reverse;
  align-items: flex-end;
  gap: 12px;
}

.btn.assistance-action {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  /* Centres the smaller round icons above the launcher. */
  padding: 0 4px 0 0;
  border: none;
  border-radius: 22px;
}

.btn.assistance-action:hover:not(:disabled) {
  box-shadow: none;
}

.assistance-label {
  padding: 4px 12px;
  border: 1px solid var(--bs-border-color);
  border-radius: 1rem;
  color: var(--bs-black);
  background: var(--bs-white);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15);
  font-size: 0.875rem;
}

.assistance-icon {
  display: inline-flex;
  width: 44px;
  height: 44px;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--bs-border-color);
  border-radius: 50%;
  color: var(--bs-black);
  background: var(--bs-white);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
}

.assistance-action:hover .assistance-label,
.assistance-action:hover .assistance-icon {
  filter: brightness(0.92);
}

.assistance-enter-active,
.assistance-leave-active {
  transition: opacity 0.15s ease-in-out, transform 0.15s ease-in-out;
}

.assistance-enter-from,
.assistance-leave-to {
  opacity: 0;
  transform: translateY(8px);
}

@media (hover: none) {
  #problemReportButton {
    transform: translate(-8px, -8px);
  }
}

@media (prefers-reduced-motion: reduce) {
  .btn.floating-button,
  .icon-closed,
  .icon-open,
  .assistance-enter-active,
  .assistance-leave-active {
    transition: none;
  }
}

@media print {
  .btn.floating-button,
  .assistance-menu {
    display: none;
  }
}
</style>
