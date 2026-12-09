<template>
  <div class="sidebar-header">
    <h2
        v-if="single"
        class="sidebar-section-title"
        :class="{ 'current-step': activeTab.current }"
        :aria-label="activeTab.current ? $t('navigation.sidebar.currentStepTab', {title: activeTab.title}) : undefined"
    >
      <span v-if="activeTab.number" class="fw-semibold">{{ activeTab.number }}</span>
      <LoadIcon
          v-if="activeTab.icon"
          :icon-name="activeTab.icon"
          :size="16"
          color="var(--bs-secondary-color)"
      />
      {{ activeTab.title }}
    </h2>
    <ul v-else class="nav nav-tabs">
      <li
          v-for="(config, slotName) in tabs"
          :key="slotName"
          class="nav-item"
      >
        <TopBarButton
            class="nav-link align-items-center"
            :class="{
            'active': activeSlot === slotName,
            'current-step': config.current,
          }"
            :aria-current="activeSlot === slotName ? 'page' : null"
            :title="config.title || ''"
            :aria-label="config.current ? $t('navigation.sidebar.currentStepTab', {title: config.title}) : (config.title || $t('navigation.sidebar.sidebarSection'))"
            @click="$emit('select', slotName)"
        >
          <span v-if="config.number" class="fw-semibold me-1">{{ config.number }}</span>
          <LoadIcon
              v-if="config.icon"
              :icon-name="config.icon"
              :size="20"
              cursor="pointer"
          />
        </TopBarButton>
      </li>
    </ul>

    <!-- Right side - action buttons (general + active slot) -->
    <div class="sidebar-buttons ms-auto">
      <TopBarButton
          v-for="button in visibleButtons"
          :key="button.action"
          :title="button.title"
          class="btn-icon btn-sm sidebar-action-button"
          :aria-pressed="button.id === 'toggle-nlp' ? button.nlpOn : undefined"
          :disabled="button.disabled"
          @click="$emit('action', button.action, button)"
      >
        <LoadIcon
            v-if="button.icon"
            :icon-name="button.icon"
            :size="18"
            :color="button.color"
        />
      </TopBarButton>

      <!-- Menu for additional buttons when more than limit -->
      <BasicPopupMenu v-if="hiddenButtons.length > 0">
        <template #trigger="{ open, toggle }">
          <TopBarButton
              class="btn-icon btn-sm sidebar-action-button"
              aria-haspopup="menu"
              :aria-expanded="open"
              :title="$t('common.moreActions')"
              @click="toggle"
          >
            <LoadIcon icon-name="three-dots-vertical" :size="18"/>
          </TopBarButton>
        </template>
        <TopBarButton
            v-for="button in hiddenButtons"
            :key="button.action"
            class="popup-menu-item"
            role="menuitem"
            :title="button.title"
            :disabled="button.disabled"
            @click="$emit('action', button.action, button)"
        >
          <LoadIcon
              v-if="button.icon"
              :icon-name="button.icon"
              :size="16"
              :color="button.disabled ? null : button.color"
              class="me-2"
          />
          {{ button.title }}
        </TopBarButton>
      </BasicPopupMenu>
    </div>
  </div>
</template>

<script>
import LoadIcon from "@/basic/Icon.vue";
import BasicPopupMenu from "@/basic/PopupMenu.vue";
import TopBarButton from "@/basic/navigation/TopBarButton.vue";

/** How many action buttons are shown before the rest collapses into a menu */
const VISIBLE_BUTTONS = 4;

/**
 * Header of BasicSidebar: one tab per sidebar slot (a plain title if there is only one), and the action
 * buttons of the sidebar and of the active tab (the ones past the limit go into a menu).
 */
export default {
  name: "SidebarHeader",
  components: {LoadIcon, BasicPopupMenu, TopBarButton},
  props: {
    /** Shown tabs by slot name: `{title, icon, number, current, buttons}` */
    tabs: {
      type: Object,
      required: true,
    },
    activeSlot: {
      type: String,
      required: false,
      default: null,
    },
    /** Buttons of the whole sidebar, shown before the active tab's own buttons */
    generalButtons: {
      type: Array,
      required: false,
      default: () => [],
    },
  },
  emits: ["select", "action"],
  computed: {
    activeTab() {
      return this.tabs[this.activeSlot] || {};
    },
    buttons() {
      return [...this.generalButtons, ...(this.activeTab.buttons || [])];
    },
    single() {
      return Object.keys(this.tabs).length === 1;
    },
    visibleButtons() {
      return this.buttons.length <= VISIBLE_BUTTONS ? this.buttons : this.buttons.slice(0, VISIBLE_BUTTONS - 1);
    },
    hiddenButtons() {
      return this.buttons.slice(this.visibleButtons.length);
    },
  },
};
</script>

<style scoped>
.sidebar-header {
  display: flex;
  align-items: stretch;
  padding: 10px;
  border-bottom: 1px solid var(--bs-border-color);
  background-color: var(--bs-body-bg);
  flex-shrink: 0;
}

.sidebar-section-title {
  display: flex;
  align-items: center;
  gap: .5rem;
  margin: 0;
  font-size: 1rem;
  font-weight: 600;
  letter-spacing: -0.01em;
  line-height: 1.25;
  color: var(--bs-emphasis-color);
}

.sidebar-header .nav-tabs {
  flex: 0 0 auto;
  border-bottom: none;
  margin-bottom: 0;
  background: var(--bs-tertiary-bg);
  border-radius: var(--care-radius-md);
  padding: 3px;
  gap: 2px;
}

.sidebar-header .nav-tabs .nav-link {
  border: 0;
  border-radius: var(--care-radius-sm);
  padding: 6px 10px;
  color: var(--bs-body-color);
  transition: background-color var(--care-dur-fast) var(--care-ease), color var(--care-dur-fast) var(--care-ease);
}

.sidebar-header .nav-tabs .nav-link:hover {
  background-color: var(--bs-secondary-bg);
}

.sidebar-header .nav-tabs .nav-link.active {
  color: var(--care-primary);
  background-color: var(--bs-body-bg);
  box-shadow: var(--care-card-shadow-flat);
}

/* The tab of the study step the user is on keeps a ring, like that step on the workflow bar */
.sidebar-header .nav-tabs .nav-link.current-step,
.sidebar-section-title.current-step {
  outline: 2px solid var(--care-primary);
  outline-offset: -2px;
}

.sidebar-buttons {
  display: flex;
  align-items: center;
  gap: 6px;
}

@media (max-width: 768px) {
  .sidebar-header .nav-tabs .nav-link {
    padding: 8px;
  }
}
</style>
