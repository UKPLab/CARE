<template>
  <div
    v-if="part === 'check'"
    class="form-check"
  >
    <input
      :id="groupInputId"
      class="form-check-input"
      type="checkbox"
      :checked="on"
      :indeterminate="partial && !on"
      @change="$emit('toggle', null, $event.target.checked)"
    >
  </div>
  <div v-else-if="part === 'feature'">
    <label
      class="fw-semibold"
      :for="groupInputId"
    >
      {{ $t(group.label) }}
    </label>
    <div class="small">
      {{ $t(group.description) }}
    </div>
    <div
      v-if="group.note"
      class="small text-muted"
    >
      <LoadIcon
        icon-name="info-circle"
        :size="12"
      />
      {{ $t(group.note) }}
    </div>
    <div class="right-names">
      {{ shortNames(group.rights) }}
    </div>
  </div>
  <div v-else>
    <div
      v-for="extra in extras"
      :key="extra.key"
      class="extra"
      :data-extra="extra.key"
    >
      <input
        :id="groupInputId + '-' + extra.key"
        class="form-check-input"
        type="checkbox"
        :checked="extra.on"
        @change="$emit('toggle', extra.key, $event.target.checked)"
      >
      <div>
        <label :for="groupInputId + '-' + extra.key">
          {{ $t(extra.label) }}
        </label>
        <div
          v-if="extra.shared"
          class="right-names"
        >
          <LoadIcon
            icon-name="link-45deg"
            :size="12"
          />
          {{ $t('dashboard.apiTokens.alsoIn', {features: extra.shared}) }}
        </div>
        <div class="right-names">
          {{ shortNames(extra.rights) }}
        </div>
      </div>
    </div>
    <span
      v-if="extras.length === 0"
      class="text-muted small"
    >–</span>
  </div>
</template>

<script>
import LoadIcon from "@/basic/Icon.vue";

/**
 * One cell of a feature row in the "Create API key" dialog (ApiTokenCreateModal), shown through a
 * BasicTable component column: the feature's checkbox, its name and what it allows, or its extras.
 * The feature's checkbox shows a dash while it is unticked but one of its extras is ticked.
 *
 * @emits toggle (extraKey, checked): extraKey is null for the feature's own checkbox
 */
export default {
  name: "ApiTokenRightGroupCell",
  components: {LoadIcon},
  props: {
    /** "check", "feature" or "extras" */
    part: {
      type: String,
      required: true,
    },
    /** {key, label, description, note, rights} from GET /auth/api-tokens/rights (i18n keys) */
    group: {
      type: Object,
      required: true,
    },
    /** The feature's checkbox is ticked */
    on: {
      type: Boolean,
      required: false,
      default: false,
    },
    /** Some of its extras are ticked: an unticked feature box then shows a dash (indeterminate) */
    partial: {
      type: Boolean,
      required: false,
      default: false,
    },
    /** [{key, label, rights, on, shared}]: shared names the other features with the same right */
    extras: {
      type: Array,
      required: false,
      default: () => [],
    },
  },
  emits: ["toggle"],
  computed: {
    groupInputId() {
      return "apiTokenGroup-" + this.group.key;
    },
  },
  methods: {
    /**
     * Right names without the common prefixes, for the small grey line under a feature or extra.
     *
     * @param {string[]} names full right names, e.g. "frontend.dashboard.documents.view"
     * @returns {string} the short names joined with ", ", e.g. "documents.view"
     */
    shortNames(names) {
      return names.map((name) => name.replace(/^frontend\.dashboard\./, "").replace(/^backend\.socket\.user\./, "")).join(", ");
    },
  },
};
</script>

<!-- Same checkbox look as BasicTable's own selection column (the table parts include it the same way). -->
<style scoped src="@/basic/table/table.css"></style>

<style scoped>
.extra {
  display: flex;
  gap: 0.4rem;
  align-items: flex-start;
  margin-bottom: 0.25rem;
}

.extra .form-check-input {
  flex: none;
  margin-top: 0.1rem;
}

.right-names {
  font-family: var(--bs-font-monospace);
  font-size: 0.72rem;
  color: var(--bs-secondary-color);
}
</style>
