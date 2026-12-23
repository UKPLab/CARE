<template>
  <div class="status-card-skeleton status-card-skeleton--pill" />
  <div class="status-card-skeleton status-card-skeleton--title" />
  <div class="status-card-skeleton status-card-skeleton--meta" />
  <div class="status-card-skeleton status-card-skeleton--block" />
  <div class="status-card-skeleton status-card-skeleton--footer" />
</template>

<script>
/**
 * Grey placeholder shapes inside a StatusCard while the first page loads.
 *
 * @author Andrii Nikitin
 */
export default {
  name: "StatusCardSkeleton",
};
</script>

<style scoped>
.status-card-skeleton {
  border-radius: var(--care-radius-sm);
  background: linear-gradient(
    90deg,
    rgba(var(--bs-secondary-rgb), 0.1) 0%,
    rgba(var(--bs-secondary-rgb), 0.2) 40%,
    rgba(var(--bs-secondary-rgb), 0.1) 80%
  );
  background-size: 300% 100%;
  animation: status-card-shimmer 1.6s ease-in-out infinite;
  animation-play-state: var(--care-decor-state, running);
}

.status-card-skeleton--pill { width: 34%; height: 1.15rem; border-radius: var(--care-radius-pill); }
.status-card-skeleton--title { width: 78%; height: 1.25rem; }
.status-card-skeleton--meta { width: 45%; height: 0.8rem; }
.status-card-skeleton--block { width: 100%; height: 3.6rem; border-radius: var(--care-radius-md); }
.status-card-skeleton--footer { width: 100%; height: 2rem; margin-top: 0.4rem; }

@keyframes status-card-shimmer {
  0% { background-position: 100% 0; }
  100% { background-position: 0 0; }
}

@media (prefers-reduced-motion: reduce) {
  .status-card-skeleton {
    animation: none !important;
  }
}
</style>
