<template>
<ul
        v-if="menuOpen && suggestions.length > 0"
        :ref="el => controller.setSearchRef('suggestionList',el)"
        class="dropdown-menu show token-suggestions"
        :class="{'token-suggestions-up': openUp}"
        :style="{maxHeight: menuMaxHeight}"
        @mouseleave="controller.hoverIndex = -1"
      >
        <li
          v-for="(suggestion, index) in suggestions"
          :key="controller.stage + '_' + suggestion.value"
        >
          <button
            :class="{
              hovered: index === controller.hoverIndex,
              'keyboard-focus': index === controller.highlight,
            }"
            class="dropdown-item token-suggestion"
            type="button"
            @mousedown.prevent="pickSuggestion(suggestion)"
            @mouseenter="onSuggestionHover(index)"
          >
            <span :class="{'token-suggestion-symbol': !!suggestion.hint}">{{ suggestion.label }}</span>
            <span
              v-if="suggestion.hint"
              class="token-suggestion-hint"
            >{{ suggestion.hint }}</span>
          </button>
        </li>
      </ul>
<div
        v-else-if="menuOpen && showDatePicker"
        class="dropdown-menu show token-suggestions token-suggestions-form-date"
        :class="{'token-suggestions-up': openUp}"
        :style="{maxHeight: menuMaxHeight}"
        @focusout="onDateMenuFocusout"
      >
        <DatetimePicker
          :model-value="controller.formDateValue"
          :options="controller.formDatePickerOptions"
          date-only
          inline
          @update:model-value="onFormDatePicked"
        />
      </div>
</template>
<script>

import { OPERATOR_HINTS, DATE_OPERATOR_HINTS, keyLabel, operatorsFor, optionsFor, parseIsoDate } from "../searchTokens.js";
import DatetimePicker from "@/basic/form/DatetimePicker.vue";
import { bindPopupListeners, observePopupSize, placePopup } from "@/basic/form/listbox";

/** Highest suggestion list in px; the calendar may use all the room there is. */
const LIST_MAX_HEIGHT = 288;
function localIsoDate(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}
function pad2(value) {
  return String(value).padStart(2, "0");
}
export default {
name:"TableSearchSuggestionsMenu",
components:{DatetimePicker},
inject:{controller:{from:"tableSearchController"}},
data() {
      return {
        openUp: false,
        menuMaxHeight: "",
      };
    },
computed:{
suggestions() {
      if (!this.controller.hasSchema) return [];
      if (this.controller.stage === "operator" && this.controller.pending.key) {
        const typed = this.controller.draft.trim();
        const type = this.controller.schema[this.controller.pending.key]?.type;
        const hints = type === "date" ? DATE_OPERATOR_HINTS : OPERATOR_HINTS;
        return operatorsFor(this.controller.schema, this.controller.pending.key)
          .filter((operator) => !typed || operator.startsWith(typed))
          .map((operator) => ({
            type: "operator",
            value: operator,
            label: operator,
            hint: hints[operator] ? this.controller.$t(hints[operator]) : "",
          }));
      }
      if (this.controller.stage === "value" && this.controller.pending.key) {
        return optionsFor(this.controller.schema, this.controller.pending.key, this.controller.$t.bind(this.controller))
          .filter((option) => this.matchesDraft(option.label))
          .map((option) => ({type: "value", value: option.value, label: option.label}));
      }
      return Object.keys(this.controller.schema)
        .filter((key) => !this.controller.tokens.some((token) => token.key === key))
        .filter((key) => this.matchesDraft(keyLabel(this.controller.schema, key)) || this.matchesDraft(key))
        .map((key) => ({type: "key", value: key, label: keyLabel(this.controller.schema, key)}));
    },
showDatePicker() {
      return this.controller.stage === "value"
        && !!this.controller.pending.key
        && this.controller.schema[this.controller.pending.key]?.type === "date";
    },
menuOpen() {
      return this.controller.suggestionsOpen && (this.suggestions.length > 0 || this.showDatePicker);
    }},
watch:{"controller.suggestionsOpen": function(open) {
      if (open) this.syncMenuPosition();
    },
"controller.tokens": {
      handler() {
        if (this.controller.suggestionsOpen) this.syncMenuPosition();
      },
      deep: true,
    },
"controller.pending": {
      handler() {
        if (this.controller.suggestionsOpen) this.syncMenuPosition();
      },
      deep: true,
    },
/** Keep the menu in the viewport while it is open: on scroll, resize and when its content changes. */
menuOpen(open) {
      this.releaseMenu();
      if (!open) return;
      this.openUp = false;
      this.unbindMenu = bindPopupListeners({
        isInside: () => true, // closing is up to the input's blur
        onOutside: () => {},
        onReposition: this.syncMenuPosition,
      });
      this.syncMenuPosition();
    },
showDatePicker(open) {
      if (open) {
        this.syncMenuPosition();
        const day = parseIsoDate(this.controller.draft.trim());
        this.controller.formDateValue = day ? `${day}T00:00:00` : null;
      }
    }},
beforeUnmount() {
      this.releaseMenu();
    },
methods:{
/**
 * A field inside the calendar (time, time zone search) had focus and is gone, e.g. the zone list
 * closed after a pick: give focus back to the search input so the keyboard keeps working.
 */
onDateMenuFocusout() {
      this.controller.$nextTick(() => {
        const active = document.activeElement;
        if (this.menuOpen && (!active || active === document.body)) this.controller.focusDraft("end");
      });
    },
releaseMenu() {
      this.unbindMenu?.();
      this.unbindMenu = null;
      this.unobserveMenu?.();
      this.unobserveMenu = null;
      this.observedMenu = null;
    },
matchesDraft(label) {
      const needle = this.controller.draft.trim().toLowerCase();
      if (!needle) return true;
      return String(label).toLowerCase().includes(needle);
    },
onFormDatePicked(iso) {
      if (!iso) return;
      this.controller.commitPending(localIsoDate(new Date(iso)));
      this.controller.highlight = -1;
      this.controller.hoverIndex = -1;
      this.controller.suggestionsOpen = true;
      this.controller.focusDraft("end");
    },
/**
 * Put the menu under the input, or above the bar when it does not fit below and there is more
 * room above, and never let it leave the viewport. It must not cover the input, so a menu higher
 * than the room on its side scrolls.
 */
syncMenuPosition() {
      this.controller.$nextTick(() => {
        const field = this.controller.searchRefs.tokenField;
        const input = this.controller.searchRefs.input;
        if (!field || !input) return;
        const fieldRect = field.getBoundingClientRect();
        const inputRect = input.getBoundingClientRect();
        const inputLeft = Math.max(fieldRect.left, inputRect.left);
        // List and calendar are two elements: whichever is shown now
        const menu = field.querySelector(".token-suggestions");
        if (!menu) {
          this.controller.menuLeft = Math.round(inputLeft - fieldRect.left);
          return;
        }
        if (this.menuOpen && this.observedMenu !== menu) {
          this.unobserveMenu?.();
          this.observedMenu = menu;
          this.unobserveMenu = observePopupSize(menu, this.syncMenuPosition);
        }
        const anchor = {
          left: inputLeft,
          right: fieldRect.right,
          top: fieldRect.top,
          bottom: fieldRect.bottom,
          width: 0,
        };
        // The fixed top bar lies over the page: the menu opening upward must stay below it
        const topBar = document.querySelector(".navbar.fixed-top");
        const {openUp, style} = placePopup(anchor, menu, {
          width: menu.offsetWidth,
          gap: 9,
          margin: 16,
          minSpaceBelow: Infinity,
          maxHeight: this.showDatePicker ? Infinity : LIST_MAX_HEIGHT,
          topInset: topBar ? Math.max(0, topBar.getBoundingClientRect().bottom) : 0,
          keepUp: this.openUp, // no jump below while the content gets lower
        });
        this.openUp = openUp;
        this.menuMaxHeight = style.maxHeight;
        this.controller.menuLeft = Math.round(parseFloat(style.left) - fieldRect.left);
      });
    },
closeSuggestions() {
      this.controller.suggestionsOpen = false;
      this.controller.highlight = -1;
      this.controller.hoverIndex = -1;
    },
onSuggestionHover(index) {
      this.controller.hoverIndex = index;
    },
moveHighlight(delta) {
      this.controller.suggestionsOpen = true;
      const count = this.suggestions.length;
      if (count === 0) {
        this.controller.highlight = -1;
        return;
      }
      if (this.controller.highlight === -1) {
        this.controller.highlight = delta > 0 ? 0 : count - 1;
      } else {
        this.controller.highlight = (this.controller.highlight + delta + count) % count;
      }
      this.controller.$nextTick(() => {
        this.scrollHighlightIntoView();
      });
    },
scrollHighlightIntoView() {
      const list = this.controller.searchRefs.suggestionList;
      const item = list?.children?.[this.controller.highlight];
      if (!list || !item || this.controller.highlight < 0) return;
      const listRect = list.getBoundingClientRect();
      const itemRect = item.getBoundingClientRect();
      if (itemRect.top < listRect.top) {
        list.scrollTop -= listRect.top - itemRect.top;
      } else if (itemRect.bottom > listRect.bottom) {
        list.scrollTop += itemRect.bottom - listRect.bottom;
      }
    },
pickSuggestion(suggestion) {
      if (suggestion.type === "key") {
        this.controller.pending = {key: suggestion.value, operator: null};
        this.controller.draft = "";
        const operators = operatorsFor(this.controller.schema, suggestion.value);
        if (operators.length === 1) {
          this.controller.pending.operator = operators[0];
          this.controller.stage = "value";
        } else {
          this.controller.stage = "operator";
        }
      } else if (suggestion.type === "operator") {
        this.controller.pending.operator = suggestion.value;
        this.controller.stage = "value";
      } else {
        this.controller.commitPending(suggestion.value);
      }
      this.controller.highlight = -1;
      this.controller.hoverIndex = -1;
      this.controller.suggestionsOpen = true;
      this.controller.focusDraft("end");
    }
}
};
</script>

<style scoped>
/* Suggestions (filter key → operator → value), opened under the bar */
.token-suggestions {
  --bs-dropdown-padding-y: 0;
  --bs-dropdown-padding-x: 0;
  /* Solid, so table rows never show through; a soft wash of the theme accent (--care-primary:
     blue in light, warm in dark) from the top ties the menu to the bar. */
  --_menu-bg: var(--bs-body-bg);
  --_menu-wash: color-mix(in srgb, var(--care-primary) 9%, transparent);
  --_menu-edge: rgb(255 255 255 / 0.6);
  --bs-dropdown-bg: var(--_menu-bg);
  --bs-dropdown-border-color: color-mix(in srgb, var(--care-primary) 22%, var(--bs-border-color-translucent));
  position: absolute;
  top: calc(100% + 0.25rem);
  left: var(--token-menu-left, 0px);
  z-index: 1000;
  min-width: 15rem;
  max-height: 18rem;
  margin: 0.3rem 0 0;
  padding: 0.4rem;
  overflow-x: hidden;
  overflow-y: auto;
  font-size: 0.85rem;
  list-style: none;
  background:
    linear-gradient(180deg, var(--_menu-wash) 0%, transparent 60%),
    var(--_menu-bg);
  border: 1px solid var(--bs-dropdown-border-color);
  border-radius: var(--care-radius-lg);
  /* Inner top highlight gives the glass an edge; outer shadow lifts it off the table */
  box-shadow: inset 0 1px 0 var(--_menu-edge), var(--care-shadow-3);
  scrollbar-width: thin;
  scrollbar-color: rgba(var(--bs-secondary-rgb), 0.35) transparent;
  scrollbar-gutter: stable;
  transform-origin: top left;
  animation: token-menu-in 0.18s var(--care-ease) both;
}

[data-bs-theme="dark"] .token-suggestions {
  --_menu-bg: color-mix(in srgb, var(--bs-body-bg) 92%, #ffffff 8%);
  --_menu-wash: color-mix(in srgb, var(--care-primary) 10%, transparent);
  --_menu-edge: rgb(255 255 255 / 0.07);
  --bs-dropdown-border-color: color-mix(in srgb, var(--care-primary) 18%, var(--bs-border-color-translucent));
}

.token-suggestions::-webkit-scrollbar {
  width: 8px;
}

.token-suggestions::-webkit-scrollbar-thumb {
  background: rgba(var(--bs-secondary-rgb), 0.3);
  border: 2px solid transparent;
  border-radius: var(--care-radius-pill);
  background-clip: padding-box;
}

.token-suggestions > li {
  margin: 0;
  padding: 0;
}

.token-suggestions .dropdown-item {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  margin: 0;
  padding: 0.42rem 0.65rem;
  font-weight: 500;
  color: var(--bs-body-color);
  background-color: transparent;
  border-radius: var(--care-radius-md);
  box-shadow: none;
  transition: background-color var(--care-dur-fast) var(--care-ease), color var(--care-dur-fast) var(--care-ease);
}

/* Mouse and keyboard share one look: a soft tint of the theme accent; keyboard adds an accent bar. */
.token-suggestions .dropdown-item:hover,
.token-suggestions .dropdown-item.hovered,
.token-suggestions .dropdown-item.keyboard-focus,
.token-suggestions .dropdown-item.keyboard-focus:focus {
  color: var(--bs-emphasis-color);
  background-color: color-mix(in srgb, var(--care-primary) 14%, transparent);
  box-shadow: none;
}

.token-suggestions .dropdown-item.keyboard-focus::before {
  content: "";
  position: absolute;
  left: 0.2rem;
  top: 25%;
  bottom: 25%;
  width: 3px;
  border-radius: 3px;
  background: var(--care-primary);
}

.token-suggestion-symbol {
  display: inline-grid;
  place-items: center;
  min-width: 1.9rem;
  padding: 0.05rem 0.35rem;
  font-family: var(--bs-font-monospace);
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--care-primary);
  background: color-mix(in srgb, var(--care-primary) 12%, transparent);
  border-radius: var(--care-radius-sm);
}

.token-suggestion-hint {
  margin-left: auto;
  font-size: 0.78rem;
  font-weight: 400;
  color: var(--bs-secondary-color);
}

/* No room under the bar */
.token-suggestions-up {
  top: auto;
  bottom: calc(100% + 0.25rem);
  margin: 0 0 0.3rem;
  transform-origin: bottom left;
}

/* The calendar is shown whole; it only scrolls when the window is too low (syncMenuPosition) */
.token-suggestions-form-date {
  padding: 0.65rem;
  width: 18rem;
  max-width: calc(100vw - 1.5rem);
  max-height: none;
  scrollbar-gutter: auto;
}

@keyframes token-menu-in {
  from {
    opacity: 0;
    transform: translateY(-4px) scale(0.98);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .token-suggestions .dropdown-item {
    transition: none;
  }

  .token-suggestions {
    animation: none;
  }
}
</style>

<!-- Compact calendar in the date menu -->
<style scoped src="./compactCalendar.css"></style>
