/**
 * Dragging of the cards of the ordering step with pointer events (mouse, pen, touch on the handle).
 *
 * The browser's own drag and drop only shows a half-transparent snapshot at the cursor, so the card is moved here: the
 * component draws the dragged card at `floatingStyle` and its slot in the list as a placeholder. While dragging, the
 * list shows the new order (`previewIds`); releasing over the list keeps it, releasing elsewhere or pressing Escape
 * restores the old one. Near the top or bottom edge of the scrolling area (the modal body) the area scrolls.
 *
 * The component provides the props `modelValue` (ordered ids) and `readonly`, a `list` ref (the list element or a
 * component whose `$el` is it, with one child per card carrying `data-row`), and `emitOrder(ids)`.
 *
 * @author Eyad Mohamed
 */
import { dropIndex, moveItem } from "@/components/dashboard/assessments/orderList.js";

/** Pointer movement (px) before a press becomes a drag */
const DRAG_THRESHOLD = 4;
/** Distance from an edge of the scrolling area (px) at which it scrolls, and the step per tick */
const SCROLL_EDGE = 48;
const SCROLL_STEP = 12;
const TICK_MS = 30;
/** How far outside the list (px) a card may be released and still keep its new place */
const DROP_MARGIN = 48;
const GRABBING_CLASS = "version-order-grabbing";

export default {
  data() {
    return {
      /** Id of the card being dragged, null when no drag is running */
      dragId: null,
      /** Order shown during a drag (the model changes only on drop) */
      previewIds: null,
      /** Position and size of the dragged card in the viewport */
      dragBox: null,
    };
  },
  computed: {
    floatingStyle() {
      if (!this.dragBox) return {};
      const { x, y, width, height } = this.dragBox;
      return { width: `${width}px`, height: `${height}px`, transform: `translate(${x}px, ${y}px)` };
    },
  },
  beforeUnmount() {
    this.endDrag();
  },
  methods: {
    onPointerDown(id, event) {
      const primary = event.button === undefined || event.button === 0;
      // touch drags start on the handle only, so the list can still be scrolled by swiping over a card
      const allowed = event.pointerType !== "touch" || Boolean(event.target?.closest?.(".version-order-handle"));
      if (this.readonly || !primary || !allowed || this.press) return;
      const rect = event.currentTarget.getBoundingClientRect();
      // not reactive: only the running gesture needs it
      this.press = {
        id, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY,
        offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top, width: rect.width, height: rect.height,
      };
      window.addEventListener("pointermove", this.onPointerMove);
      window.addEventListener("pointerup", this.onPointerUp);
      window.addEventListener("pointercancel", this.endDrag);
      window.addEventListener("keydown", this.onDragKey, true);
    },
    onPointerMove(event) {
      const press = this.press;
      if (!press) return;
      press.x = event.clientX;
      press.y = event.clientY;
      if (this.dragId === null) {
        if (Math.hypot(press.x - press.startX, press.y - press.startY) < DRAG_THRESHOLD) return;
        this.dragId = press.id;
        this.previewIds = [...this.modelValue];
        document.body.classList.add(GRABBING_CLASS);
        this.timer = setInterval(this.tick, TICK_MS);
      }
      event.preventDefault();
      this.moveCard();
    },
    /** Puts the dragged card under the pointer and the placeholder where the card would be dropped. */
    moveCard() {
      const { x, y, offsetX, offsetY, width, height } = this.press;
      this.dragBox = { x: x - offsetX, y: y - offsetY, width, height };
      const list = this.listElement();
      if (!list) return;
      // layout positions inside the list, so cards that are still sliding do not count at their animated place
      const centre = y - offsetY + height / 2 - list.getBoundingClientRect().top;
      const middles = [...list.children]
        .filter((child) => child.getAttribute("data-row") !== String(this.dragId))
        .map((child) => child.offsetTop + child.offsetHeight / 2);
      const from = this.previewIds.indexOf(this.dragId);
      const to = dropIndex(middles, centre);
      if (from !== to) {
        this.previewIds = moveItem(this.previewIds, from, to);
      }
    },
    tick() {
      if (this.dragId !== null && this.autoScroll(this.press.y)) {
        this.moveCard();
      }
    },
    /** The nearest scrolling ancestor of the list (the modal body), null when nothing scrolls. */
    scrollArea() {
      let area = this.listElement()?.parentElement ?? null;
      while (area && !(area.scrollHeight > area.clientHeight && /(auto|scroll)/.test(getComputedStyle(area).overflowY))) {
        area = area.parentElement;
      }
      return area;
    },
    /** Scrolls the list's area while the pointer is close to its top or bottom edge. */
    autoScroll(clientY) {
      const area = this.scrollArea();
      if (!area) return false;
      const rect = area.getBoundingClientRect();
      const before = area.scrollTop;
      if (clientY < rect.top + SCROLL_EDGE) {
        area.scrollTop -= SCROLL_STEP;
      } else if (clientY > rect.bottom - SCROLL_EDGE) {
        area.scrollTop += SCROLL_STEP;
      }
      return area.scrollTop !== before;
    },
    onPointerUp(event) {
      const ids = this.dragId !== null && this.isOverList(event.clientX, event.clientY) ? this.previewIds : null;
      this.endDrag();
      if (ids && ids.some((id, index) => id !== this.modelValue[index])) {
        this.emitOrder(ids);
      }
    },
    isOverList(x, y) {
      const rect = this.listElement()?.getBoundingClientRect();
      if (!rect || (!rect.width && !rect.height)) return true;
      return x >= rect.left - DROP_MARGIN && x <= rect.right + DROP_MARGIN
        && y >= rect.top - DROP_MARGIN && y <= rect.bottom + DROP_MARGIN;
    },
    /** Escape cancels the drag (and does not close the modal). */
    onDragKey(event) {
      if (event.key === "Escape" && this.dragId !== null) {
        event.preventDefault();
        event.stopPropagation();
        this.endDrag();
      }
    },
    /** Ends the gesture and removes the highlight; the order stays as the model has it. */
    endDrag() {
      window.removeEventListener("pointermove", this.onPointerMove);
      window.removeEventListener("pointerup", this.onPointerUp);
      window.removeEventListener("pointercancel", this.endDrag);
      window.removeEventListener("keydown", this.onDragKey, true);
      clearInterval(this.timer);
      document.body.classList.remove(GRABBING_CLASS);
      this.press = null;
      this.dragId = null;
      this.previewIds = null;
      this.dragBox = null;
    },
    listElement() {
      const list = this.$refs.list;
      return list?.$el ?? list ?? null;
    },
  },
};
