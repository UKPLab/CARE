<template>
  <span
    v-if="people.length"
    ref="icon"
    class="session-presence"
    tabindex="0"
    :aria-label="ariaLabel"
    @mouseenter="open"
    @mouseleave="closeSoon"
    @focus="open"
    @blur="closeSoon"
  >
    <LoadIcon
      icon-name="people"
      :size="12"
    />
    <span class="session-presence-count">{{ countText }}</span>

    <!-- Outside the table (it clips its overflow), but inside the modal: the modal keeps the focus within
         itself, so the search field would not take a click in <body>. Hoverable, to scroll and search. -->
    <Teleport :to="popoverHost">
      <Transition name="session-presence-pop">
        <div
          v-if="isOpen"
          ref="popover"
          class="session-presence-popover care-menu"
          :class="{ 'has-search': people.length > SEARCH_FROM }"
          :style="popoverStyle"
          @mouseenter="cancelClose"
          @mouseleave="closeSoon"
          @focusin="cancelClose"
          @focusout="closeSoon"
        >
          <div class="session-presence-title">
            {{ label }} · {{ $t('common.presence.workingNow') }} · {{ people.length }}
          </div>
          <input
            v-if="people.length > SEARCH_FROM"
            v-model.trim="query"
            type="search"
            class="form-control form-control-sm session-presence-search"
            :placeholder="$t('common.presence.search')"
            :aria-label="$t('common.presence.search')"
          />
          <div class="session-presence-scroll">
            <PresenceList
              v-if="filtered.length"
              :people="filtered"
              compact
              all
            />
            <p
              v-else
              class="session-presence-empty"
            >
              {{ $t('common.presence.noMatches') }}
            </p>
          </div>
        </div>
      </Transition>
    </Teleport>
  </span>
  <!-- Nobody in the session: a dash, like the other empty cells of the table -->
  <span
    v-else
    class="session-presence-none"
  >-</span>
</template>

<script>
import LoadIcon from "@/basic/Icon.vue";
import PresenceList from "@/components/common/PresenceList.vue";
import { placePopup } from "@/basic/form/listbox";

/** With more people than this the popover gets a search field */
const SEARCH_FROM = 12;
/** Time to move the pointer from the icon to the popover */
const CLOSE_DELAY_MS = 150;

/**
 * Who works in one session right now, in a row of the Inspect Sessions table (owner and admins,
 * collaborative studies): a small count; hovering or focusing it lists everyone in the session.
 * Unlike the card popover (first five) it lists all of them; the list scrolls and can be searched.
 * A dash while the session is empty.
 *
 * @author Andrii Nikitin
 */
export default {
  name: "SessionPresenceIcon",
  components: { LoadIcon, PresenceList },
  props: {
    /** Popover title, e.g. "Session 12" */
    label: { type: String, required: true },
    /** People from presencePeople() */
    people: { type: Array, default: () => [] },
  },
  data() {
    return { isOpen: false, popoverStyle: {}, query: "", popoverHost: "body", SEARCH_FROM };
  },
  computed: {
    countText() {
      return this.people.length > 99 ? "99+" : String(this.people.length);
    },
    ariaLabel() {
      return `${this.label}, ${this.$t('common.presence.workingNow')}: ${this.people.length}`;
    },
    filtered() {
      const query = this.query.toLocaleLowerCase();
      if (!query) return this.people;
      return this.people.filter((person) => person.label.toLocaleLowerCase().includes(query));
    },
  },
  watch: {
    people(list) {
      if (!list.length) this.close();
    },
  },
  beforeUnmount() {
    this.close();
  },
  methods: {
    open() {
      this.cancelClose();
      if (this.isOpen || !this.people.length) return;
      // Inside the modal the icon is in (Bootstrap's focus trap), else the page body
      this.popoverHost = this.$refs.icon?.closest(".modal") || "body";
      // Rendered hidden first, measured, then placed inside the viewport like the dropdowns
      this.popoverStyle = { visibility: "hidden" };
      this.isOpen = true;
      this.$nextTick(this.place);
      window.addEventListener("scroll", this.onScroll, true);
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
    /** The popover is fixed: close it when the page or table scrolls, not when its own list does */
    onScroll(event) {
      if (this.$refs.popover?.contains(event.target)) return;
      this.close();
    },
    closeSoon() {
      this.cancelClose();
      this.closeTimer = setTimeout(() => {
        // Stays open while someone types in its search, even with the pointer elsewhere
        if (this.$refs.popover?.contains(document.activeElement)) return;
        this.close();
      }, CLOSE_DELAY_MS);
    },
    cancelClose() {
      clearTimeout(this.closeTimer);
    },
    close() {
      this.cancelClose();
      this.isOpen = false;
      this.query = "";
      window.removeEventListener("scroll", this.onScroll, true);
    },
  },
};
</script>

<style scoped>
/* Same small box as the card feature icons, lit in the theme colour */
.session-presence {
  display: inline-flex;
  align-items: center;
  gap: .3rem;
  height: 22px;
  padding: 0 .45rem;
  border: 1px solid color-mix(in srgb, var(--care-primary) 40%, transparent);
  border-radius: var(--care-radius-pill);
  background: color-mix(in srgb, var(--care-primary) 12%, transparent);
  color: var(--care-primary);
  font-size: .75rem;
  font-weight: 600;
  line-height: 1;
  cursor: default;
  outline: none;
}

.session-presence:focus-visible {
  box-shadow: var(--care-focus-ring);
}


/* .care-menu (global.css) places it: fixed, above modals */
/* As wide as the names need, like the card popover */
.session-presence-popover {
  display: flex;
  flex-direction: column;
  width: max-content;
  min-width: 180px;
  max-width: min(300px, calc(100vw - 16px));
  padding: .35rem;
}

/* With a search field: a fixed width, so it does not jump while the list is filtered */
.session-presence-popover.has-search {
  width: min(280px, calc(100vw - 16px));
}

.session-presence-title {
  padding: .2rem .35rem .35rem;
  color: var(--bs-secondary-color);
  font-size: .625rem;
  font-weight: 600;
  letter-spacing: .04em;
  text-transform: uppercase;
}

.session-presence-search {
  margin: 0 .2rem .35rem;
  width: auto;
}

/* About ten rows, then it scrolls */
.session-presence-scroll {
  max-height: 260px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}

.session-presence-empty {
  margin: 0;
  padding: .3rem .35rem;
  color: var(--bs-secondary-color);
  font-size: .75rem;
}

.session-presence-pop-enter-active,
.session-presence-pop-leave-active {
  transition: opacity var(--care-dur-fast) var(--care-ease), transform var(--care-dur-fast) var(--care-ease);
}

.session-presence-pop-enter-from,
.session-presence-pop-leave-to {
  opacity: 0;
  transform: translateY(-3px);
}

@media (prefers-reduced-motion: reduce) {
  .session-presence-pop-enter-active,
  .session-presence-pop-leave-active {
    transition: none;
  }
}
</style>
