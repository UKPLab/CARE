<template>
  <div>
    <Card :title="$t('dashboard.adminTools.title')">
      <template #body>
        <p class="text-muted mb-3">
          {{ $t('dashboard.adminTools.description') }}
        </p>

        <div class="d-flex flex-column gap-2 align-items-start">
          <BasicButton
              class="btn btn-outline-secondary"
              :text="$t('dashboard.adminTools.replaceDocumentFile.button')"
              :title="$t('dashboard.adminTools.replaceDocumentFile.buttonTitle')"
              icon="arrow-repeat"
              @click="openReplaceDocumentFileModal"
          />
          <BasicButton
              class="btn btn-outline-secondary"
              :text="$t('socketProfiler.title')"
              :title="$t('socketProfiler.title')"
              icon="record-circle"
              @click="$router.push('/dashboard/socket_profiler')"
          />
        </div>
      </template>
    </Card>

    <ReplaceDocumentFileModal
        v-if="modals.replaceDocumentFile"
        ref="replaceDocumentFileModal"
        @hide="modals.replaceDocumentFile = false"
    />
  </div>
</template>

<script>
import Card from "@/basic/dashboard/card/Card.vue";
import BasicButton from "@/basic/Button.vue";
import ReplaceDocumentFileModal from "@/components/dashboard/admin_tools/ReplaceDocumentFileModal.vue";

/**
 * Admin Tools dashboard page.
 *
 * Extensible list of admin utilities; each tool opens its own modal or page.
 * Tool modals mount only while open so their table subscriptions stay idle.
 *
 * @author Mohammad Elwan
 */
export default {
  name: "AdminTools",
  components: {
    Card,
    BasicButton,
    ReplaceDocumentFileModal,
  },
  data() {
    return {
      modals: {
        replaceDocumentFile: false,
      },
    };
  },
  methods: {
    /**
     * Mount and open the document file replace modal.
     */
    openReplaceDocumentFileModal() {
      this.modals.replaceDocumentFile = true;
      this.$nextTick(() => this.$refs.replaceDocumentFileModal?.open());
    },
  },
};
</script>

<style scoped>
</style>
