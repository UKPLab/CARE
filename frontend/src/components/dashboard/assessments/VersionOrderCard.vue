<template>
  <div class="d-flex align-items-center gap-3 version-order-card">
    <span
      class="version-order-position"
      aria-hidden="true"
    >{{ position }}</span>
    <div class="flex-grow-1 min-w-0">
      <div class="fw-semibold text-truncate">
        {{ row.name }}
      </div>
    </div>
    <span class="badge rounded-pill bg-body-secondary text-body-secondary border version-order-version">{{ row.detail }}</span>
    <slot />
  </div>
</template>

<script>
/**
 * Content of one card of the ordering step (position, name, version, and the handle given by the slot), used for the
 * cards in the list and for the card that follows the pointer while it is dragged.
 *
 * @author Eyad Mohamed
 */
export default {
  name: "VersionOrderCard",
  props: {
    /** `{id, name, detail}` */
    row: { type: Object, required: true },
    position: { type: Number, required: true },
  },
};
</script>

<style scoped>
.version-order-card {
  padding: 0.5rem 0.5rem 0.5rem 0.75rem;
}
.min-w-0 {
  min-width: 0;
}
.version-order-position {
  flex-shrink: 0;
  min-width: 1.75rem;
  height: 1.75rem;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 0.8rem;
  font-weight: 600;
  background: var(--bs-secondary-bg);
  color: var(--bs-secondary-color);
}
.version-order-version {
  flex-shrink: 0;
  font-weight: 500;
}
</style>
