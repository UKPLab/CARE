<template>
  <BasicCoordinator
    ref="coordinator"
    table="tag_set"
    :title="$t('tags.tagSet')"
    @hide="dropFormData"
  />
</template>

<script>
import BasicCoordinator from "@/basic/dashboard/Coordinator.vue";
import { resolveApiMessage } from "@/assets/utils";

/**
 * TagSetModal - modal component for adding and editing tags sets
 *
 * The Tags dashboard pages tag sets with queryTable, so neither the tag set nor its tags are
 * in Vuex. The caller passes the row; the tags of that set are subscribed while the modal is
 * open (the form edits them as a nested table) and dropped again when it closes.
 *
 * @author Dennis Zyska
 */
export default {
  name: "CoordinatorTagSet",
  components: {BasicCoordinator},
  data() {
    return {
      tagSetId: 0,
      formSubscriptionIds: [],
    }
  },
  beforeUnmount() {
    this.dropFormData();
  },
  methods: {
    /**
     * @param {number} tagSetId 0 for a new tag set
     * @param {Object} [defaultValues]
     * @param {Object|null} [tagSetRow] row from the dashboard table (the store has no tag sets)
     */
    async open(tagSetId, defaultValues = {}, tagSetRow = null) {
      await this.openCoordinator(tagSetId, defaultValues, false, tagSetRow);
    },
    /**
     * @param {number} tagSetId tag set to copy
     * @param {Object} [defaultValues]
     * @param {Object|null} [tagSetRow] row from the dashboard table
     */
    async copy(tagSetId, defaultValues = {}, tagSetRow = null) {
      await this.openCoordinator(tagSetId, defaultValues, true, tagSetRow);
    },
    async openCoordinator(tagSetId, defaultValues, copy, tagSetRow) {
      this.dropFormData();
      this.tagSetId = tagSetId;
      if (tagSetId) {
        try {
          await this.subscribeTags(tagSetId);
        } catch (err) {
          this.eventBus.emit("toast", {
            title: this.$t("common.error"),
            message: err.message,
            variant: "danger",
          });
          return;
        }
      }
      this.$refs.coordinator.open(tagSetId, defaultValues, copy, {}, tagSetRow);
    },
    /**
     * Tags of one set, the same rows (read rights) the full subscription delivered.
     * Resolves once they are in the store: the server sends them before it answers.
     * @param {number} tagSetId
     * @returns {Promise<string>} subscription id
     */
    subscribeTags(tagSetId) {
      return new Promise((resolve, reject) => {
        this.$socket.emit("subscribeAppData", {
          table: "tag",
          filter: [{key: "tagSetId", value: Number(tagSetId)}],
        }, (result) => {
          if (result?.success) {
            this.formSubscriptionIds.push(result.data);
            resolve(result.data);
          } else {
            reject(new Error(resolveApiMessage(result)));
          }
        });
      });
    },
    /**
     * Leave the subscription and remove the set's tags from the store, so a tag deleted
     * meanwhile does not come back into the form on the next open.
     */
    dropFormData() {
      const ids = [...this.formSubscriptionIds];
      this.formSubscriptionIds = [];
      ids.forEach((id) => this.$socket.emit("unsubscribeAppData", id));
      if (!this.tagSetId) {
        return;
      }
      const tags = this.$store.getters["table/tag/getFiltered"](
        (tag) => Number(tag.tagSetId) === Number(this.tagSetId)
      ) || [];
      if (tags.length) {
        this.$store.commit(
          "table/tag/SOCKET_tagRefresh",
          tags.map((tag) => ({id: tag.id, deleted: true}))
        );
      }
      this.tagSetId = 0;
    },
    close() {
      this.$refs.coordinator.close();
    },
    async copyURL() {
      try {
        await navigator.clipboard.writeText(this.link);
        this.eventBus.emit('toast', {
          title: this.$t('studies.messages.linkCopied'),
          message: this.$t('documents.messages.linkCopiedMessage'),
          variant: "success"
        });
      } catch (_error) {
        this.eventBus.emit('toast', {
          title: this.$t('errors.clipboard.linkNotCopied'),
          message: this.$t('errors.clipboard.copyFailed'),
          variant: "danger"
        });
      }
    }
  }
}
</script>

<style scoped>

</style>
