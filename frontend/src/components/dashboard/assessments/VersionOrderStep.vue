<template>
  <h6 class="mb-1">
    {{ title }}
  </h6>
  <p
    v-if="!readonly"
    class="text-muted small"
  >
    {{ description }}
  </p>
  <p
    v-if="orderedRows.length === 0"
    class="text-muted small"
  >
    {{ emptyText }}
  </p>
  <TransitionGroup
    ref="list"
    tag="ol"
    name="version-order"
    class="list-unstyled mb-0 version-order"
    @focusout="onFocusOut"
  >
    <li
      v-for="(row, index) in orderedRows"
      :key="row.id"
      class="version-order-item"
      :class="{
        'version-order-item--placeholder': row.id === dragId,
        'version-order-item--movable': !readonly,
        'version-order-item--selected': !readonly && row.id === selectedId,
      }"
      :data-row="row.id"
      :tabindex="readonly ? undefined : -1"
      :aria-current="!readonly && row.id === selectedId ? 'true' : undefined"
      @pointerdown="onPointerDown(row.id, $event)"
      @click="select(row.id, $event)"
      @focusin="selectedId = row.id"
      @keydown.up="onArrow(-1, row.id, $event)"
      @keydown.down="onArrow(1, row.id, $event)"
    >
      <VersionOrderCard
        :row="row"
        :position="index + 1"
      >
        <BasicButton
          v-if="!readonly"
          :ref="`handle-${row.id}`"
          class="btn-sm btn-link text-secondary version-order-handle"
          icon="grip-vertical"
          text=""
          :title="$t('assessmentManagement.selection.dragHint')"
          :aria-label="$t('assessmentManagement.selection.dragLabel', { name: row.name, position: index + 1 })"
        />
      </VersionOrderCard>
    </li>
  </TransitionGroup>
  <!-- the dragged card itself, under the pointer and above the modal -->
  <Teleport to="body">
    <div
      v-if="draggedRow"
      class="version-order-floating"
      :style="floatingStyle"
      aria-hidden="true"
    >
      <VersionOrderCard
        :row="draggedRow.row"
        :position="draggedRow.position"
      >
        <span class="btn btn-sm btn-link text-secondary border-0">
          <BasicIcon icon-name="grip-vertical" />
        </span>
      </VersionOrderCard>
    </div>
  </Teleport>
</template>

<script>
/**
 * Ordering step of the assessment and rubric modals: only the selected versions, in their order, as separate cards
 * (position, name, version, grip handle). A card is moved by dragging it (pointerOrderMixin): the card itself follows
 * the pointer with a highlighted outline, a placeholder shows where it will be dropped and the other cards slide out
 * of the way. A click anywhere on a card selects it (outlined); the Up and Down arrow keys then move it one place,
 * also from its focused handle. The keys only act while the focus is on a card, so they are never taken from other
 * controls; focusing something else ends the selection. Which versions are in the list is decided in the selection
 * step, so there is no remove action. With `readonly` the list is only displayed.
 *
 * `modelValue` is the ordered id list (the positions stored as `criterionPositionInRubric` /
 * `rubricPositionInAssessment`).
 *
 * @author Eyad Mohamed
 */
import BasicButton from "@/basic/Button.vue";
import BasicIcon from "@/basic/Icon.vue";
import VersionOrderCard from "@/components/dashboard/assessments/VersionOrderCard.vue";
import pointerOrderMixin from "@/components/dashboard/assessments/pointerOrderMixin.js";
import { moveItem } from "@/components/dashboard/assessments/orderList.js";

export default {
  name: "VersionOrderStep",
  components: { BasicButton, BasicIcon, VersionOrderCard },
  mixins: [pointerOrderMixin],
  props: {
    modelValue: { type: Array, required: true },
    /** All rows (at least the selected ones), each `{id, name, detail}` */
    rows: { type: Array, required: true },
    title: { type: String, required: true },
    description: { type: String, required: true },
    emptyText: { type: String, required: true },
    readonly: { type: Boolean, default: false },
  },
  emits: ["update:modelValue"],
  data() {
    return { selectedId: null };
  },
  computed: {
    orderedRows() {
      return (this.previewIds ?? this.modelValue).map((id) => this.rows.find((row) => row.id === id)).filter(Boolean);
    },
    /** The row being dragged and the position it would get */
    draggedRow() {
      const index = this.orderedRows.findIndex((row) => row.id === this.dragId);
      return index < 0 ? null : { row: this.orderedRows[index], position: index + 1 };
    },
  },
  watch: {
    /** A dragged card becomes the selected one */
    dragId(id) {
      if (id !== null) this.selectedId = id;
    },
  },
  methods: {
    select(id, event) {
      if (this.readonly) return;
      this.selectedId = id;
      // a click on the card itself puts the keyboard there; the handle keeps its own focus
      if (!event.currentTarget.contains(document.activeElement)) {
        event.currentTarget.focus({ preventScroll: true });
      }
    },
    /** Focus moving to something outside the list ends the selection (moving a card only blurs it briefly). */
    onFocusOut(event) {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
        this.selectedId = null;
      }
    },
    /** Moves the focused card one place; it stays selected, focused and in view. */
    onArrow(offset, id, event) {
      if (this.readonly || event.altKey || event.ctrlKey || event.metaKey || this.dragId !== null) {
        return;
      }
      event.preventDefault();
      this.selectedId = id;
      const ids = this.orderedRows.map((row) => row.id);
      const index = ids.indexOf(id);
      const target = index + offset;
      if (target < 0 || target >= ids.length) {
        return;
      }
      const focused = event.target;
      this.emitOrder(moveItem(ids, index, target));
      this.$nextTick(() => {
        focused.focus({ preventScroll: true });
        this.scrollToCard(id);
      });
    },
    /** Uses the layout position, so the slide animation does not count. */
    scrollToCard(id) {
      const list = this.listElement();
      const area = this.scrollArea();
      const card = list?.querySelector(`[data-row="${id}"]`);
      if (!area || !card) return;
      const areaRect = area.getBoundingClientRect();
      const top = list.getBoundingClientRect().top + card.offsetTop;
      const bottom = top + card.offsetHeight;
      if (top < areaRect.top) area.scrollTop -= areaRect.top - top;
      else if (bottom > areaRect.bottom) area.scrollTop += bottom - areaRect.bottom;
    },
    emitOrder(ids) {
      this.$emit("update:modelValue", ids);
    },
  },
};
</script>

<style scoped>
.version-order {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  /* room for the outer highlight of the selected card */
  padding: 0.25rem;
}
.version-order-item,
.version-order-floating {
  border: 1px solid var(--bs-border-color);
  border-radius: var(--bs-border-radius-lg);
  background: var(--bs-body-bg);
}
.version-order-item--movable {
  cursor: grab;
  user-select: none;
}
.version-order-item--movable:hover {
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.08);
}
.version-order-item--selected,
.version-order-item--selected:hover {
  border-color: var(--bs-primary);
  outline: 1px solid var(--bs-primary);
  box-shadow: 0 0 0 0.25rem rgba(var(--bs-primary-rgb), 0.25);
}
/* the slot of the dragged card: an empty outline where it will be dropped */
.version-order-item--placeholder {
  border: 1px dashed var(--bs-primary);
  background: rgba(var(--bs-primary-rgb), 0.06);
}
.version-order-item--placeholder > * {
  visibility: hidden;
}
.version-order-floating {
  position: fixed;
  top: 0;
  left: 0;
  z-index: 2000;
  pointer-events: none;
  border-color: var(--bs-primary);
  box-shadow: 0 0 0 1px var(--bs-primary), 0 0.5rem 1.25rem rgba(0, 0, 0, 0.18);
}
.version-order-handle {
  cursor: grab;
  touch-action: none;
}
/* other cards slide to their new places */
.version-order-move {
  transition: transform 180ms ease;
}
@media (prefers-reduced-motion: reduce) {
  .version-order-move {
    transition: none;
  }
}
</style>
<style>
/* while a card is dragged, the pointer is a closed hand everywhere */
body.version-order-grabbing,
body.version-order-grabbing * {
  cursor: grabbing !important;
}
</style>
