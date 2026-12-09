<template>
  <div
    class="status-card-timeline"
    :class="'status-card-timeline--' + (timeline.tone || 'muted')"
    :title="timeline.exact || null"
  >
    <LoadIcon
      :icon-name="timeline.icon"
      :size="13"
    />
    <span class="status-card-timeline-label">{{ timeline.label }}</span>
    <span
      v-if="timeline.relative"
      class="status-card-timeline-relative"
    >{{ timeline.relative }}</span>
  </div>
</template>

<script>
/**
 * Date line on a StatusCard ("Closes in 2 days"). The tone colours the icon and the
 * relative part; `soon` breathes softly.
 *
 * @author Andrii Nikitin
 */
import LoadIcon from "@/basic/Icon.vue";

export default {
  name: "StatusCardTimeline",
  components: { LoadIcon },
  props: {
    /** { icon, label, relative?, exact?, tone?: running | pending | muted | soon } */
    timeline: {
      type: Object,
      required: true,
    },
  },
};
</script>

<style scoped>
.status-card-timeline {
  --status-card-tl: var(--bs-secondary);
  display: flex;
  align-items: center;
  gap: 0.4rem;
  min-width: 0;
  padding: 0.3rem 0.55rem;
  font-size: 0.76rem;
  font-weight: 500;
  color: var(--care-card-muted);
  background: color-mix(in srgb, var(--status-card-tl) 7%, transparent);
  border: 1px solid color-mix(in srgb, var(--status-card-tl) 14%, transparent);
  border-radius: var(--care-radius-md);
  cursor: default;
}

.status-card-timeline :deep(svg) {
  flex: 0 0 auto;
  color: var(--status-card-tl);
}

.status-card-timeline-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.status-card-timeline-relative {
  flex: 0 0 auto;
  margin-left: auto;
  padding-left: 0.4rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--status-card-tl);
}

.status-card-timeline--running { --status-card-tl: var(--bs-success); color: var(--care-card-text); }
.status-card-timeline--pending { --status-card-tl: var(--bs-info); color: var(--care-card-text); }
.status-card-timeline--muted { --status-card-tl: var(--bs-secondary); }

/* Closing within three days: amber, with a slow breathing glow. */
.status-card-timeline--soon {
  --status-card-tl: var(--bs-warning);
  color: var(--care-card-text);
  animation: status-card-soon 2.8s ease-in-out infinite;
  animation-play-state: var(--care-decor-state, running);
}

.status-card-timeline--soon .status-card-timeline-relative {
  color: color-mix(in srgb, var(--bs-warning) 70%, var(--care-card-text) 30%);
}

@keyframes status-card-soon {
  0%, 100% { box-shadow: 0 0 0 0 rgba(var(--bs-warning-rgb), 0); }
  50% { box-shadow: 0 0 0 3px rgba(var(--bs-warning-rgb), 0.16); }
}

@media (prefers-reduced-motion: reduce) {
  .status-card-timeline--soon {
    animation: none !important;
  }
}
</style>
