<template>
  <div class="status-card-progress">
    <div class="status-card-progress-head">
      <span class="status-card-progress-label">{{ progress.label }}</span>
      <span class="status-card-progress-count">
        <strong>{{ progress.value }}</strong>
        <span
          v-if="progress.suffix"
          class="status-card-progress-suffix"
        >{{ progress.suffix }}</span>
      </span>
    </div>
    <div
      class="status-card-bar"
      :class="{ 'status-card-bar--unbounded': progress.unbounded }"
    >
      <span
        class="status-card-bar-fill"
        :style="{ width: (progress.percent || 0) + '%' }"
      />
    </div>
    <slot />
  </div>
</template>

<script>
/**
 * Counter with a bar on a StatusCard ("Sessions 3 / 10"). The bar fill takes the card's
 * status colour (--care-card-accent) and comes in after the card (--i).
 *
 * @slot default line under the bar (use .status-card-hint)
 * @author Andrii Nikitin
 */
export default {
  name: "StatusCardProgress",
  props: {
    /** { label, value, suffix?, percent?, unbounded? } */
    progress: {
      type: Object,
      required: true,
    },
  },
};
</script>

<style scoped>
.status-card-progress {
  padding: 0.5rem 0.7rem 0.55rem;
  background: var(--care-card-surface-raised);
  border: 1px solid var(--care-card-border);
  border-radius: var(--care-radius-md);
}

.status-card-progress-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.5rem;
  margin-bottom: 0.3rem;
}

.status-card-progress-label {
  font-size: 0.72rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--care-card-muted);
}

.status-card-progress-count {
  font-variant-numeric: tabular-nums;
  color: var(--care-card-text);
}

.status-card-progress-count strong {
  font-size: 1.05rem;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.status-card-progress-suffix {
  margin-left: 0.3rem;
  font-size: 0.8rem;
  color: var(--care-card-muted);
}

.status-card-bar {
  position: relative;
  height: 5px;
  overflow: hidden;
  background: rgba(var(--bs-secondary-rgb), 0.15);
  border-radius: var(--care-radius-pill);
}

.status-card-bar-fill {
  position: absolute;
  inset: 0 auto 0 0;
  background: linear-gradient(90deg, color-mix(in srgb, var(--care-card-accent) 65%, transparent), var(--care-card-accent));
  border-radius: inherit;
  transition: width 0.8s var(--care-ease);
  animation: status-card-bar-in 0.9s var(--care-ease) backwards;
  animation-delay: calc(min(var(--i, 0), 12) * 35ms + 150ms);
}

/* No upper limit: a calm striped track instead of a fake percentage. */
.status-card-bar--unbounded .status-card-bar-fill {
  opacity: 0.45;
  background: repeating-linear-gradient(
    -45deg,
    color-mix(in srgb, var(--care-card-accent) 55%, transparent) 0 6px,
    color-mix(in srgb, var(--care-card-accent) 25%, transparent) 6px 12px
  );
}

:slotted(.status-card-hint) {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  margin-top: 0.35rem;
  font-size: 0.72rem;
  color: var(--care-card-muted);
  cursor: help;
}

@keyframes status-card-bar-in {
  from { transform: scaleX(0); transform-origin: left; }
  to { transform: scaleX(1); transform-origin: left; }
}

@media (prefers-reduced-motion: reduce) {
  .status-card-bar-fill {
    animation: none !important;
  }
}
</style>
