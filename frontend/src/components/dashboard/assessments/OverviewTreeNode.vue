<template>
  <li
    role="treeitem"
    class="overview-node"
    :class="{ 'overview-card': node.type === 'option' }"
    :data-key="node.key"
    :data-type="node.type"
    :tabindex="node.key === focusedKey ? 0 : -1"
    :aria-level="level"
    :aria-posinset="position"
    :aria-setsize="size"
    :aria-expanded="expandable ? String(open) : undefined"
    :aria-labelledby="labelId"
  >
    <div
      class="overview-row d-flex align-items-center gap-2 rounded-3"
      :class="{ 'overview-row-expandable': expandable, 'overview-row-open': isEntity && open }"
      @click="$emit('toggle', node)"
    >
      <span
        class="overview-icon text-body-secondary"
        aria-hidden="true"
      >
        <BasicIcon
          v-if="expandable"
          :icon-name="open ? 'chevron-down' : 'chevron-right'"
          :size="12"
        />
      </span>
      <span
        class="overview-icon text-body-secondary"
        aria-hidden="true"
      >
        <BasicIcon
          :icon-name="icon"
          :size="16"
        />
      </span>
      <span
        :id="labelId"
        class="overview-label d-flex flex-grow-1 align-items-center gap-2"
      >
        <span class="overview-text flex-grow-1">
          <span
            class="overview-name d-block"
            :class="{ 'fw-semibold': isEntity || node.type === 'folder' }"
          >{{ node.label }}<template v-if="node.count !== null"> ({{ node.count }})</template></span>
          <span
            v-if="node.subtitle"
            class="overview-subtitle d-block small text-body-secondary"
          >{{ node.subtitle }}</span>
        </span>
        <span
          v-if="node.version"
          class="overview-version badge rounded-pill fw-semibold text-body"
        >{{ node.version }}</span>
      </span>
    </div>

    <div
      v-if="open && node.details"
      role="group"
      class="small"
      :class="node.type === 'option' ? 'overview-description' : 'overview-panel rounded-3'"
    >
      <OverviewProperties :rows="node.details" />
    </div>
    <ul
      v-else-if="open"
      role="group"
      class="overview-group list-unstyled mb-0"
    >
      <li
        v-if="node.children.length === 0 && node.emptyText"
        role="none"
        class="overview-content small text-body-secondary fst-italic"
      >
        {{ node.emptyText }}
      </li>
      <OverviewTreeNode
        v-for="(child, index) in node.children"
        :key="child.key"
        :node="child"
        :expanded="expanded"
        :focused-key="focusedKey"
        :id-prefix="idPrefix"
        :level="level + 1"
        :position="index + 1"
        :size="node.children.length"
        @toggle="$emit('toggle', $event)"
      />
    </ul>
  </li>
</template>

<script>
/**
 * One node of the overview tree with its open content. Which nodes are open and which one has the
 * keyboard focus is owned by OverviewTree; a click anywhere on the row asks it to toggle. Closed content is not
 * rendered, so a large assessment costs only what is on screen.
 *
 * @author Eyad Mohamed
 */
import BasicIcon from "@/basic/Icon.vue";
import OverviewProperties from "@/components/dashboard/assessments/OverviewProperties.vue";
import { isExpandable } from "@/components/dashboard/assessments/overviewTree.js";

const ICONS = { assessment: "clipboard-check", rubric: "layers", criterion: "list-check", option: "hash", details: "info-circle" };

export default {
  name: "OverviewTreeNode",
  components: { BasicIcon, OverviewProperties },
  props: {
    node: { type: Object, required: true },
    /** Open keys */
    expanded: { type: Object, required: true },
    focusedKey: { type: String, required: true },
    /** Makes the element ids unique when the overview exists twice on a page */
    idPrefix: { type: String, required: true },
    level: { type: Number, default: 1 },
    position: { type: Number, default: 1 },
    size: { type: Number, default: 1 },
  },
  emits: ["toggle"],
  computed: {
    expandable() {
      return isExpandable(this.node);
    },
    open() {
      return this.expandable && this.expanded[this.node.key] === true;
    },
    isEntity() {
      return ["assessment", "rubric", "criterion"].includes(this.node.type);
    },
    icon() {
      if (this.node.type === "folder") {
        return this.open ? "folder2-open" : "folder";
      }
      return ICONS[this.node.type];
    },
    labelId() {
      return `${this.idPrefix}-${this.node.key}`;
    },
  },
};
</script>

<style scoped>
.overview-node {
  margin-top: 0.25rem;
  outline: none;
}

.overview-row {
  padding: 0.5rem 0.75rem;
}

.overview-row-expandable {
  cursor: pointer;
}

.overview-row-expandable:hover {
  background-color: var(--bs-tertiary-bg);
}

/* open assessment, rubric and criterion rows stay marked */
.overview-row-open,
.overview-row-open:hover {
  background-color: var(--bs-secondary-bg);
}

/* a scoring option and its description share one box */
.overview-card {
  background-color: var(--bs-tertiary-bg);
  border-radius: var(--bs-border-radius-lg);
}

.overview-card > .overview-row:hover {
  background-color: var(--bs-secondary-bg);
}

.overview-node:focus-visible > .overview-row {
  outline: 2px solid var(--bs-primary);
  outline-offset: -2px;
}

/* both icon columns keep their width, with or without an arrow */
.overview-icon {
  display: inline-flex;
  flex: 0 0 1rem;
  justify-content: center;
}

.overview-label,
.overview-text {
  min-width: 0;
  overflow-wrap: anywhere;
}

/* mixed from the text colour, so it stands out on plain and grey rows in light and dark mode */
.overview-version {
  background-color: color-mix(in srgb, var(--bs-body-color) 8%, transparent);
}

/* every level is indented by 1rem, with the connector line in the middle of that step */
.overview-group {
  margin-left: 0.5rem;
  padding-left: calc(0.5rem - 1px);
  border-left: 1px solid var(--bs-border-color-translucent);
}

.overview-panel {
  margin: 0.25rem 0 0.25rem 1rem;
  padding: 0.75rem 1rem;
  background-color: var(--bs-tertiary-bg);
}

/* lines up with the name of the option: row padding, two icon columns and their gaps */
.overview-description {
  padding: 0 0.75rem 0.625rem 3.75rem;
}

li.overview-content {
  padding: 0.5rem 0.75rem 0.5rem 2.75rem;
}

/* phones: less indentation and padding, so deeply nested texts keep a readable width */
@media (max-width: 575.98px) {
  .overview-row {
    padding: 0.375rem 0.375rem;
  }

  .overview-group {
    margin-left: 0.3rem;
    padding-left: 0.2rem;
  }

  .overview-panel {
    margin-left: 0.5rem;
    padding: 0.5rem 0.625rem;
  }

  .overview-description {
    padding: 0 0.5rem 0.5rem 1.875rem;
  }

  li.overview-content {
    padding-left: 1.875rem;
  }
}
</style>
