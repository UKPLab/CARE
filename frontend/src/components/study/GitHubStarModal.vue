<template>
  <BasicModal
    ref="modal"
    name="githubStarPrompt"
    @hide="onHide"
  >
    <template #title>
      <span class="d-inline-flex align-items-center gap-2">
        <LoadIcon
          icon-name="star-fill"
          :size="18"
          class="github-star-icon"
          aria-hidden="true"
        />
        <span>{{ $t('studies.githubStarModal.title') }}</span>
      </span>
    </template>
    <template #body>
      <p class="mb-0">
        {{ $t('studies.githubStarModal.message') }}
      </p>
      <div class="form-check mt-3">
        <input
          id="githubStarDoNotShowAgain"
          v-model="doNotShowAgain"
          class="form-check-input"
          type="checkbox"
        >
        <label
          class="form-check-label"
          for="githubStarDoNotShowAgain"
        >
          {{ $t('studies.githubStarModal.doNotShowAgain') }}
        </label>
      </div>
    </template>
    <template #footer>
      <div class="btn-group">
        <BasicButton
          class="btn btn-secondary"
          :text="$t('studies.githubStarModal.maybeLater')"
          @click="close"
        />
        <a
          class="btn btn-primary d-inline-flex align-items-center gap-2 care-focus-ring"
          :href="githubRepoUrl"
          target="_blank"
          rel="noopener noreferrer"
          @click="onStarClick"
        >
          <LoadIcon
            icon-name="star-fill"
            :size="16"
            aria-hidden="true"
          />
          <span>{{ $t('studies.githubStarModal.starOnGitHub') }}</span>
          <span class="visually-hidden">{{ $t('studies.githubStarModal.opensInNewTab') }}</span>
        </a>
      </div>
    </template>
  </BasicModal>
</template>

<script>
import BasicModal from "@/basic/Modal.vue";
import BasicButton from "@/basic/Button.vue";
import LoadIcon from "@/basic/Icon.vue";

export const GITHUB_REPO_URL = "https://github.com/UKPLab/CARE";
export const GITHUB_STAR_PROMPT_DISMISSED_KEY = "github.starPrompt.dismissed";
export const GITHUB_STAR_PROMPT_ENABLED_KEY = "app.study.githubStarPrompt.enabled";

/**
 * Modal shown after finishing a study to invite users to star CARE on GitHub.
 */
export default {
  name: "GitHubStarModal",
  components: { BasicModal, BasicButton, LoadIcon },
  emits: ["hide"],
  data() {
    return {
      githubRepoUrl: GITHUB_REPO_URL,
      doNotShowAgain: false,
      saveOnClose: false,
      openingSocketId: null,
    };
  },
  methods: {
    /**
     * Opens the prompt with a reset "Do not show again" checkbox and remembers
     * the current socket id, so a dismissal is only saved for this connection.
     */
    open() {
      this.doNotShowAgain = false;
      this.saveOnClose = false;
      this.openingSocketId = this.$socket.id;
      this.$refs.modal?.open();
    },
    /**
     * Closes the prompt; the dismissal is handled in onHide.
     */
    close() {
      this.$refs.modal?.close();
    },
    /**
     * The user opened the GitHub link: save the dismissal when the prompt hides and close it.
     */
    onStarClick() {
      this.saveOnClose = true;
      this.close();
    },
    /**
     * Called when the modal has hidden. Saves the dismissal if the user clicked
     * "Star on GitHub" or checked "Do not show again", then emits `hide`.
     */
    onHide() {
      if (this.saveOnClose || this.doNotShowAgain) {
        this.saveDismissal();
      }
      this.$emit("hide");
    },
    /**
     * Stores the dismissal as user setting (appSettingSet) and updates the store on success.
     * Shows an error toast if the socket is disconnected or changed since the prompt opened,
     * or if the save fails or times out. A late acknowledgement for an old socket is ignored.
     */
    saveDismissal() {
      const socket = this.$socket;
      const {eventBus, $store} = this;
      const failure = {
        title: this.$t("common.error"),
        message: this.$t("studies.githubStarModal.saveFailed"),
        variant: "danger",
      };
      if (!socket.connected || socket.id !== this.openingSocketId) {
        eventBus.emit("toast", failure);
        return;
      }
      const id = socket.id;
      const setting = {
        key: GITHUB_STAR_PROMPT_DISMISSED_KEY,
        value: "true",
      };
      socket.timeout(10000).emit("appSettingSet", setting, (error, result) => {
        if (socket.id !== id) return;
        if (error || !result?.success) {
          eventBus.emit("toast", failure);
        } else {
          $store.commit("settings/set", setting);
        }
      });
    },
  },
};
</script>

<style scoped>
.form-check-label {
  cursor: pointer;
}

.github-star-icon {
  color: color-mix(in srgb, var(--bs-warning) 40%, var(--bs-warning-text-emphasis));
}

[data-bs-theme="dark"] .github-star-icon {
  color: var(--bs-warning);
}
</style>
