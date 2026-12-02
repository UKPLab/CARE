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
          :title="$t('studies.githubStarModal.starOnGitHubAria')"
          :aria-label="$t('studies.githubStarModal.starOnGitHubAria')"
          @click="onStarClick"
        >
          <LoadIcon
            icon-name="star-fill"
            :size="16"
            aria-hidden="true"
          />
          <span>{{ $t('studies.githubStarModal.starOnGitHub') }}</span>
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
    open() {
      this.doNotShowAgain = false;
      this.saveOnClose = false;
      this.openingSocketId = this.$socket.id;
      this.$refs.modal?.open();
    },
    close() {
      this.$refs.modal?.close();
    },
    onStarClick() {
      this.saveOnClose = true;
      this.close();
    },
    onHide() {
      if (this.saveOnClose || this.doNotShowAgain) {
        this.saveDismissal();
      }
      this.$emit("hide");
    },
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
      socket.volatile.timeout(10000).emit("appSettingSet", setting, (error, result) => {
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
