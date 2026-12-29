<template>
  <ul
    role="tree"
    class="list-unstyled mb-0"
    :aria-label="label"
    @keydown="onKeydown"
    @focusin="onFocus"
  >
    <OverviewTreeNode
      :node="root"
      :expanded="expanded"
      :focused-key="focusedKey"
      :id-prefix="idPrefix"
      @toggle="onToggle"
    />
  </ul>
</template>

<script>
/**
 * Collapsible tree of the overview: owns which nodes are open and which one is in the tab order, and
 * handles the keyboard as in the ARIA tree pattern (Up/Down, Right opens or enters, Left closes or goes to the
 * parent, Home/End, Enter/Space toggle).
 *
 * @author Eyad Mohamed
 */
import OverviewTreeNode from "@/components/dashboard/assessments/OverviewTreeNode.vue";
import { expandableKeys, initiallyExpanded, isExpandable, ROOT_KEY, visibleNodes } from "@/components/dashboard/assessments/overviewTree.js";

const openKeys = (keys) => Object.fromEntries(keys.map((key) => [key, true]));

let instances = 0;

export default {
  name: "OverviewTree",
  components: { OverviewTreeNode },
  props: {
    /** Root node built by overviewTree.js */
    root: { type: Object, required: true },
    /** Accessible name of the tree */
    label: { type: String, required: true },
  },
  data() {
    instances += 1;
    return {
      expanded: openKeys(initiallyExpanded(this.root)),
      focusedKey: ROOT_KEY,
      idPrefix: `overview-tree-${instances}`,
    };
  },
  methods: {
    expandAll() {
      this.expanded = openKeys(expandableKeys(this.root));
    },
    collapseAll() {
      this.expanded = {};
      this.focusedKey = ROOT_KEY;
    },
    setOpen(node, open) {
      if (isExpandable(node)) {
        this.expanded = { ...this.expanded, [node.key]: open };
      }
    },
    onToggle(node) {
      this.setOpen(node, !this.expanded[node.key]);
      this.focus(node.key);
    },
    /** Keeps the tab stop on the node the user reached with the mouse (also by clicking its content). */
    onFocus(event) {
      const key = event.target.dataset?.key;
      if (key) {
        this.focusedKey = key;
      }
    },
    focus(key) {
      this.focusedKey = key;
      this.$el.querySelector(`[data-key="${key}"]`)?.focus();
    },
    onKeydown(event) {
      const key = event.target.dataset?.key;
      if (!key || event.altKey || event.ctrlKey || event.metaKey) {
        return;
      }
      const visible = visibleNodes(this.root, this.expanded);
      const index = visible.findIndex((entry) => entry.node.key === key);
      if (index < 0) {
        return;
      }
      const { node, parentKey } = visible[index];
      const open = this.expanded[node.key] === true;
      const actions = {
        ArrowDown: () => visible[index + 1] && this.focus(visible[index + 1].node.key),
        ArrowUp: () => visible[index - 1] && this.focus(visible[index - 1].node.key),
        Home: () => this.focus(visible[0].node.key),
        End: () => this.focus(visible[visible.length - 1].node.key),
        ArrowRight: () => {
          if (!open) {
            this.setOpen(node, true);
          } else if (node.children.length) {
            this.focus(node.children[0].key);
          }
        },
        ArrowLeft: () => {
          if (open) {
            this.setOpen(node, false);
          } else if (parentKey) {
            this.focus(parentKey);
          }
        },
        Enter: () => this.setOpen(node, !open),
        " ": () => this.setOpen(node, !open),
      };
      if (actions[event.key]) {
        event.preventDefault();
        actions[event.key]();
      }
    },
  },
};
</script>
