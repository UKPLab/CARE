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
  data() {
    return {
      githubRepoUrl: GITHUB_REPO_URL,
      doNotShowAgain: false,
      isOpen: false,
      hasPersistedDismissal: false,
    };
  },
  beforeUnmount() {
    if (this.isOpen && this.doNotShowAgain) {
      this.persistDismissal();
    }
  },
  methods: {
    open() {
      this.doNotShowAgain = false;
      this.hasPersistedDismissal = false;
      this.isOpen = true;
      this.$refs.modal?.open();
    },
    close() {
      this.$refs.modal?.close();
    },
    persistDismissal() {
      if (this.hasPersistedDismissal) {
        return;
      }
      this.hasPersistedDismissal = true;
      this.$store.commit("settings/set", {
        key: GITHUB_STAR_PROMPT_DISMISSED_KEY,
        value: "true",
      });
      this.$socket.emit("appSettingSet", {
        key: GITHUB_STAR_PROMPT_DISMISSED_KEY,
        value: "true",
      });
    },
    onStarClick() {
      this.persistDismissal();
      this.close();
    },
    onHide() {
      this.isOpen = false;
      if (this.doNotShowAgain) {
        this.persistDismissal();
      }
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
