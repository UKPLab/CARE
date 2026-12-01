<template>
  <div class="result-container">
    <div
      v-if="updatedUserCount"
      class="result-status"
    >
      <i18n-t keypath="dashboard.users.resultSummary" tag="p" class="result-summary">
        <template #newCount><strong>{{ updatedUserCount.new }}</strong></template>
        <template #updatedCount><strong>{{ updatedUserCount.updated }}</strong></template>
      </i18n-t>
      <div
        v-if="createdErrors.length > 0"
        class="error-container"
      >
        {{ $t('dashboard.users.failedListTitle') }}
        <ul
          v-for="(error, index) in createdErrors"
          :key="index"
        >
          <li>{{ $t('dashboard.users.userCannotBeAdded', { extId: error.extId, message: resolveApiMessage(error) }) }}</li>
        </ul>
      </div>
    </div>
    <div class="link-container">
      <BasicButton
        v-if="importType === 'moodle'"
        class="btn btn-outline-info"
        :title="$t('users.shareLogin.button')"
        @click="$emit('share-login')"
      />
      <BasicButton
        class="btn btn-outline-primary"
        :title="$t('dashboard.users.downloadResultCsv')"
        @click="$emit('download-csv')"
      />
    </div>
  </div>
</template>

<script>
import { resolveApiMessage } from "@/assets/utils.js";
import BasicButton from "@/basic/Button.vue";

/**
 * Show bulk import results and the available credential actions:
 * for Moodle imports, open Share Login for the new users; for all imports, download the result as CSV.
 */
export default {
  name: "ImportResultStep",
  components: { BasicButton },
  props: {
    importType: {
      type: String,
      required: true,
    },
    updatedUserCount: {
      type: Object,
      default: null,
    },
    createdErrors: {
      type: Array,
      required: true,
    },
  },
  methods: { resolveApiMessage },
  emits: ["share-login", "download-csv"],
};
</script>

<style scoped>
.result-container {
  height: 100%;
  display: flex;
  justify-content: center;
  align-items: center;
  flex-direction: column;
}

.link-container {
  margin-top: 15px;

  button:first-child {
    margin-right: 0.5rem;
  }
}

.result-status {
  width: 100%;
  text-align: center;
}

.result-summary {
  margin-bottom: 0;
  font-size: 1.05rem;
  font-weight: 600;
}


.error-container {
  margin: 0.25rem auto 0.5rem;
  color: firebrick;

  ul {
    margin-bottom: 0.25rem;
  }
}
</style>
