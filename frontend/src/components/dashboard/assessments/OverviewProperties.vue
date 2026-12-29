<template>
  <dl class="mb-0">
    <div
      v-for="(row, index) in rows"
      :key="index"
      class="overview-property"
    >
      <dt class="d-inline me-1">
        {{ $t("assessmentManagement.overview.label", { label: row.label }) }}
      </dt>
      <dd
        class="mb-0"
        :class="[row.entries ? 'ms-3' : 'd-inline', { 'text-body-secondary fst-italic': row.muted }]"
      >
        <OverviewProperties
          v-if="row.entries"
          :rows="row.entries"
        />
        <template v-else>
          {{ row.value }}
        </template>
      </dd>
    </div>
  </dl>
</template>

<script>
/**
 * Read-only "label: value" list of the overview. A row with `entries` (advanced settings, nested
 * setting values) shows them as an indented list of the same kind.
 *
 * @author Eyad Mohamed
 */
export default {
  name: "OverviewProperties",
  props: {
    /** `{label, value, muted?}` or `{label, entries}` */
    rows: { type: Array, required: true },
  },
};
</script>

<style scoped>
/* long names, descriptions and values without spaces wrap instead of widening the modal; line breaks are kept */
.overview-property {
  overflow-wrap: anywhere;
}

dd {
  white-space: pre-line;
}
</style>
