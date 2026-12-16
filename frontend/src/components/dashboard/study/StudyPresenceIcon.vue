<template>
  <span
    ref="icon"
    class="study-feature study-presence"
    :class="{ 'is-live': people.length > 0 }"
    :title="people.length ? null : label"
    :aria-label="ariaLabel"
    :tabindex="people.length ? 0 : null"
    @mouseenter="open"
    @mouseleave="close"
    @focus="open"
    @blur="close"
  >
    <LoadIcon
      icon-name="people"
      :size="12"
    />
    <span
      v-if="people.length"
      class="study-presence-count"
      aria-hidden="true"
    >{{ countText }}</span>

    <!-- Outside the card (it clips its overflow). Inside the icon in the template, so the component has
         one root element and gets the card's .study-feature look like the other feature icons. -->
    <Teleport to="body">
      <Transition name="study-presence-pop">
        <div
          v-if="isOpen && people.length"
          ref="popover"
          class="study-presence-popover care-menu"
          :style="popoverStyle"
          aria-hidden="true"
        >
          <div class="study-presence-title">{{ label }} · {{ $t('common.presence.workingNow') }}</div>
          <PresenceList
            :people="people"
            compact
          />
        </div>
      </Transition>
    </Teleport>
  </span>
</template>

<script>
import LoadIcon from "@/basic/Icon.vue";
import PresenceList from "@/components/common/PresenceList.vue";
import { placePopup } from "@/basic/form/listbox";

/**
 * "Collaborative" feature icon of a study card. For the study owner (and admins), while someone works in
 * the study it glows and shows a count; hovering or focusing it lists who works there now (anonymous people
 * as pseudonyms). Everyone else sees the plain icon.
 * Same size as the other feature icons, so the card grid does not move.
 *
 * @author Andrii Nikitin
 */
export default {
  name: "StudyPresenceIcon",
  components: { LoadIcon, PresenceList },
  props: {
    /** "Collaborative" */
    label: { type: String, required: true },
    /** People from presencePeople() */
    people: { type: Array, default: () => [] },
  },
  data() {
    return { isOpen: false, popoverStyle: {} };
  },
  computed: {
    /** The badge stays small: more than 99 people show as "99+" (the popover says how many exactly) */
    countText() {
      return this.people.length > 99 ? "99+" : String(this.people.length);
    },
    ariaLabel() {
      if (!this.people.length) return this.label;
      return `${this.label}: ${this.people.map((p) => p.label).join(", ")}`;
    },
  },
  watch: {
    people(list) {
      if (!list.length) this.isOpen = false;
    },
  },
  beforeUnmount() {
    window.removeEventListener("scroll", this.close, true);
  },
  methods: {
    open() {
      if (!this.people.length) return;
      // Rendered hidden first: its width (as wide as the names need) and height are measured,
      // then the shared placement keeps it inside the viewport like the dropdowns do
      this.popoverStyle = { visibility: "hidden" };
      this.isOpen = true;
      this.$nextTick(this.place);
      // The popover is fixed: close it instead of leaving it behind when the page scrolls
      window.addEventListener("scroll", this.close, true);
    },
    place() {
      const popover = this.$refs.popover;
      if (!popover || !this.$refs.icon) return;
      const { style } = placePopup(this.$refs.icon.getBoundingClientRect(), popover, {
        width: popover.offsetWidth,
        gap: 6,
        margin: 8,
      });
      this.popoverStyle = style;
    },
    close() {
      this.isOpen = false;
      window.removeEventListener("scroll", this.close, true);
    },
  },
};
</script>

<style scoped>
/* Base look comes from .study-feature in StudyCardGrid.vue; these rules only add the live state */
.study-presence {
  position: relative;
}

/* Someone is working here: the same box as the other feature icons, lit in the theme colour
   with a soft steady glow (no animation) */
.study-presence.is-live {
  color: var(--care-primary);
  background: color-mix(in srgb, var(--care-primary) 12%, transparent);
  border-color: color-mix(in srgb, var(--care-primary) 40%, transparent);
  box-shadow: 0 0 6px color-mix(in srgb, var(--care-primary) 35%, transparent);
  cursor: default;
}

.study-presence.is-live:focus-visible {
  outline: none;
  box-shadow: var(--care-focus-ring);
}

.study-presence-count {
  position: absolute;
  top: -6px;
  right: -6px;
  min-width: 14px;
  height: 14px;
  padding: 0 3px;
  border-radius: var(--care-radius-pill);
  background: var(--care-primary);
  color: var(--care-on-primary);
  font-size: .5625rem;
  font-weight: 700;
  line-height: 14px;
  text-align: center;
}

/* .care-menu (global.css) places it: fixed, above modals */
.study-presence-popover {
  width: max-content;
  min-width: 180px;
  max-width: min(300px, calc(100vw - 16px));
  padding: .35rem;
  pointer-events: none;
}

.study-presence-title {
  padding: .2rem .35rem .3rem;
  color: var(--bs-secondary-color);
  font-size: .625rem;
  font-weight: 600;
  letter-spacing: .04em;
  text-transform: uppercase;
}

.study-presence-pop-enter-active,
.study-presence-pop-leave-active {
  transition: opacity var(--care-dur-fast) var(--care-ease), transform var(--care-dur-fast) var(--care-ease);
}

.study-presence-pop-enter-from,
.study-presence-pop-leave-to {
  opacity: 0;
  transform: translateY(-3px);
}

@media (prefers-reduced-motion: reduce) {
  .study-presence-pop-enter-active,
  .study-presence-pop-leave-active {
    transition: none;
  }
}
</style>
