<template>
  <div class="info-panel-header">
    <h6 class="mb-0">{{ translateMaybeKey(selectedItem.name) }}</h6>
    <span class="d-flex align-items-center gap-1">
      <LoadIcon
          v-if="isPinned"
          icon-name="pin-angle-fill"
          :size="14"
          aria-hidden="true"
      />
      <BasicButton
          class="info-panel-close"
          text=""
          icon="x-lg"
          :title="$t('common.close')"
          @click="$emit('dismiss')"
      />
    </span>
  </div>
  <div class="info-panel-content">
    <div v-if="selectedItem.description" class="mb-3">
      <strong>{{ $t('infoPanel.description')}}</strong>
      <p class="mb-0 mt-1">{{ translateMaybeKey(selectedItem.description) }}</p>
    </div>
    
    <!-- Show maximum points for rubric groups only (groups have maxScore) -->
    <div v-if="selectedItem.maxScore !== undefined" class="mb-3">
      <strong>{{ $t('infoPanel.maxPoints')}}</strong>
      <span class="badge bg-secondary ms-2">{{ selectedItem.maxScore }} {{ $t('infoPanel.pointsAbbreviation')}}</span>
    </div>
    
    <div v-if="selectedItem.scoring && selectedItem.scoring.length > 0">
      <strong>{{ $t('infoPanel.scoringCriteria')}}</strong>
      <div class="scoring-list mt-2">
        <div 
          v-for="(option, index) in selectedItem.scoring" 
          :key="index"
          class="scoring-item p-2 border rounded mb-2 border-secondary"
        >
          <div class="d-flex justify-content-between align-items-start">
            <span class="badge bg-secondary me-2">{{ option.score ?? option.points }} {{ $t('infoPanel.pointsAbbreviation')}}</span>
            <span class="flex-grow-1">{{ translateMaybeKey(option.description) }}</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import { translateMaybeKey } from "@/assets/utils";
import LoadIcon from "@/basic/Icon.vue";
import BasicButton from "@/basic/Button.vue";

/**
 * Content of FloatingInfoPanel: name, description and scoring of a criterion or group.
 */
export default {
  name: "FloatingInfoContent",
  components: { LoadIcon, BasicButton },
  props: {
    selectedItem: {type: Object, required: true},
    isPinned: {type: Boolean, default: false},
  },
  emits: ["dismiss"],
  methods: { translateMaybeKey },
};
</script>

<style scoped>
.info-panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: .5rem;
  background: transparent;
  padding: 12px 16px;
  border-bottom: 1px solid var(--bs-border-color);
}

.info-panel-header h6 {
  margin: 0;
  color: var(--bs-body-color);
  font-weight: 600;
}

.info-panel-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: var(--care-radius-md);
  background: transparent;
  color: var(--bs-secondary-color);
}

.info-panel-close:hover,
.info-panel-close:focus-visible {
  color: var(--care-primary);
  background: color-mix(in srgb, var(--care-primary) 12%, transparent);
}

.info-panel-content {
  padding: 16px;
}

.info-panel-content p {
  color: var(--bs-secondary-color);
  line-height: 1.4;
}

.scoring-list {
  max-height: 300px;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: rgba(var(--bs-secondary-rgb), .35) transparent;
}

.scoring-item {
  background-color: var(--bs-tertiary-bg);
  transition: background-color 0.2s;
}

.scoring-item:hover {
  background-color: var(--bs-secondary-bg);
}

.badge {
  font-size: 0.75rem;
  font-weight: 600;
}
</style>
