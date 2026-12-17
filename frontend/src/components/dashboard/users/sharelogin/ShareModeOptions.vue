<template>
  <div class="share-mode-options">
    <h5 class="fw-bold mb-2">{{ $t('users.shareLogin.whatToShare') }}</h5>
    <div class="row g-3 mb-3">
      <div
        v-for="option in options"
        :key="option.value"
        class="col-md-6"
      >
        <div
          class="mode-card h-100"
          :class="{ selected: mode === option.value }"
          @click="$emit('update:mode', option.value)"
        >
          <div class="d-flex align-items-start">
            <input
              :id="`share-mode-${option.value}`"
              :checked="mode === option.value"
              class="form-check-input me-3 mt-1"
              type="radio"
              name="shareMode"
              :value="option.value"
              @change="$emit('update:mode', option.value)"
            />
            <div class="flex-grow-1">
              <label
                class="form-check-label fw-bold"
                :for="`share-mode-${option.value}`"
              >
                {{ option.label }}
              </label>
              <p class="text-muted small mb-0">{{ option.description }}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
    <LinkValidityInput
      v-if="mode === 'link'"
      :model-value="expiry"
      @update:model-value="$emit('update:expiry', $event)"
    />
  </div>
</template>

<script>
import LinkValidityInput from "./LinkValidityInput.vue";

/**
 * What to share with users, for Moodle and email alike: the stored initial password in plain text,
 * or a link to set their own password (then also when the link expires).
 * Shown as selectable cards, like the method cards in TwoFactorSelect.vue.
 *
 * @author: Mélissa Loew
 */
export default {
  name: "ShareModeOptions",
  components: { LinkValidityInput },
  props: {
    mode: {
      type: String,
      required: true,
    },
    expiry: {
      type: Object,
      required: true,
    },
  },
  emits: ["update:mode", "update:expiry"],
  computed: {
    options() {
      return [
        {
          value: "password",
          label: this.$t('users.shareLogin.sharePassword'),
          description: this.$t('users.shareLogin.sharePasswordDescription'),
        },
        {
          value: "link",
          label: this.$t('users.shareLogin.shareLink'),
          description: this.$t('users.shareLogin.shareLinkDescription'),
        },
      ];
    },
  },
};
</script>

<style scoped>
/* Same look as .method-card in TwoFactorSelect.vue */
.mode-card {
  border: 2px solid var(--bs-border-color);
  border-radius: 8px;
  padding: 16px;
  cursor: pointer;
  transition: all 0.2s ease;
}

.mode-card:hover {
  background-color: var(--bs-tertiary-bg);
  border-color: var(--care-primary);
}

.mode-card.selected {
  border-color: var(--care-primary);
  background-color: var(--bs-primary-bg-subtle);
}
</style>
