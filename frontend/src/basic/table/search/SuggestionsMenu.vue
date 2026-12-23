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
          :key="controller.stage + '_' + suggestion.type + '_' + suggestion.value"
          :class="{'token-suggestion-extra-first': suggestion.extraFirst}"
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
            <span
              v-if="suggestion.icon"
              class="token-suggestion-extra"
            >
              <LoadIcon
                :icon-name="suggestion.icon"
                :size="13"
              />
              {{ suggestion.label }}
            </span>
            <span
              v-else
              :class="{'token-suggestion-symbol': suggestion.type === 'operator'}"
            >{{ suggestion.label }}</span>
            <span
              v-if="suggestion.syntax"
              class="token-suggestion-symbol token-suggestion-syntax"
            >{{ suggestion.syntax }}</span>
            <span
              v-else-if="suggestion.hint"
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
        <!-- A range is picked in two steps: the start, then the end. -->
        <RangeSteps
          v-if="isDateRangePicker"
          :step="rangeStep"
          :from-label="rangeStartLabel"
          @edit-from="rangeStep = 'from'"
        />
        <DatetimePicker
          v-if="rangeStep === 'from' || !isDateRangePicker"
          key="from"
          :model-value="controller.formDateValue"
          :options="controller.formDatePickerOptions"
          :date-only="!isDateTimePicker"
          inline
          @update:model-value="onFormDatePicked"
        />
        <DatetimePicker
          v-else
          key="to"
          :model-value="controller.formDateValueTo"
          :options="rangeToOptions"
          inline
          @update:model-value="controller.setFormDateValueTo($event)"
        />
        <!-- Date and time arrive one after the other, so a datetime chip waits for Apply (Next for the start of a range). -->
        <div
          v-if="isDateTimePicker"
          class="token-date-actions d-flex justify-content-end align-items-center gap-2"
        >
          <small
            v-if="rangeEndTooEarly"
            class="text-danger me-auto"
          >{{ controller.$t('common.rangeEndBeforeStart') }}</small>
          <BasicButton
            v-if="isDateRangePicker && rangeStep === 'from'"
            class="btn-primary btn-sm"
            :title="controller.$t('common.next')"
            :text="controller.$t('common.next')"
            :disabled="!controller.formDateValue"
            @mousedown.prevent
            @click="rangeStep = 'to'"
          />
          <BasicButton
            v-else
            class="btn-primary btn-sm"
            :title="controller.$t('common.apply')"
            :text="controller.$t('common.apply')"
            :disabled="!formDateTimeReady"
            @mousedown.prevent
            @click="applyFormDateTime"
          />
        </div>
      </div>
</template>
<script>

import {
  OPERATOR_HINTS,
  DATE_OPERATOR_HINTS,
  acceptsEmpty,
  canMergeInto,
  listAcceptsEmpty,
  listOperatorFor,
  defaultOperator,
  keyLabel,
  coerceValue,
  mergedValues,
  operatorsFor,
  optionsFor,
  parseDateTime,
  parseIsoDate,
} from "../searchTokens.js";
import DatetimePicker from "@/basic/form/DatetimePicker.vue";
import { formatRangeStart, rangeEndMinDay } from "./rangeTime.js";
import BasicButton from "@/basic/Button.vue";
import LoadIcon from "@/basic/Icon.vue";
import { draftListItems } from "./listDraft.js";
import RangeSteps from "./RangeSteps.vue";
import { datetimePrefs } from "@/basic/form/datetimePrefs";
import { deviceTimeZone } from "@/basic/form/timeZone";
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
components:{DatetimePicker, BasicButton, LoadIcon, RangeSteps},
inject:{controller:{from:"tableSearchController"}},
data() {
      return {
        openUp: false,
        menuMaxHeight: "",
        rangeStep: "from", // a `..` range: "from", then "to"
      };
    },
computed:{
suggestions() {
      if (!this.controller.hasSchema) return [];
      if (this.controller.stage === "operator" && this.controller.pending.key) {
        const typed = this.controller.draft.trim();
        const type = this.controller.schema[this.controller.pending.key]?.type;
        const hints = type === "date" || type === "datetime" ? DATE_OPERATOR_HINTS : OPERATOR_HINTS;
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
        return [...this.valueSuggestions, ...this.extraSuggestions];
      }
      // A column with a chip comes back when another value would be merged into that chip.
      return Object.keys(this.controller.schema)
        .map((key) => ({key, token: this.controller.tokens.find((token) => token.key === key)}))
        .filter(({token}) => !token || canMergeInto(this.controller.schema, token))
        .filter(({key}) => this.matchesDraft(keyLabel(this.controller.schema, key)) || this.matchesDraft(key))
        .map(({key, token}) => ({
          type: "key",
          value: key,
          label: keyLabel(this.controller.schema, key),
          hint: token ? this.controller.$t("common.searchAddValue") : "",
        }));
    },
/** Picked values of the column (enum / boolean), filtered by what is typed. */
valueSuggestions() {
      const {schema, pending, listMode} = this.controller;
      const t = this.controller.$t.bind(this.controller);
      // Values the column's chip already has are not offered again.
      const existing = this.controller.tokens.find((token) => token.key === pending.key);
      const taken = existing ? mergedValues(schema, existing).map((item) => String(item)) : [];
      // In a list, values already typed are not offered again either, and only the item being
      // typed (after the last comma) filters the menu.
      const {done, current} = listMode ? draftListItems(this.controller.draft) : {done: [], current: null};
      const typed = done.map((item) => item.toLowerCase());
      return optionsFor(schema, pending.key, t)
        .filter((option) => !taken.includes(String(option.value)))
        .filter((option) => !typed.includes(String(option.label).toLowerCase())
          && !typed.includes(String(option.value).toLowerCase()))
        .filter((option) => this.matchesDraft(option.label, current))
        .map((option) => ({type: "value", value: option.value, label: option.label}));
    },
/**
 * "Empty" and "Select multiple" below the values, so it is visible that a filter can match rows
 * without a value or several values. Typing narrows them out of the way.
 */
extraSuggestions() {
      const {schema, pending, listMode, draft} = this.controller;
      const t = this.controller.$t.bind(this.controller);
      const operator = pending.operator || defaultOperator(schema, pending.key);
      const extras = [];
      const empty = {
        type: "empty",
        value: "null",
        icon: "slash-circle",
        label: t("common.searchEmptyValue"),
        hint: t("common.searchEmptyHint"),
      };
      if (listMode) {
        const {done, current} = draftListItems(draft);
        const hasEmpty = done.some((item) => /^null$/i.test(item));
        if (!hasEmpty && listAcceptsEmpty(operator) && acceptsEmpty(schema, pending.key, operator)
          && this.matchesDraft(empty.label, current)) {
          extras.push(empty);
        }
      } else {
        const typed = draft.trim();
        if (!typed && acceptsEmpty(schema, pending.key, operator)) extras.push(empty);
        if (listOperatorFor(schema, pending.key, operator)) {
          extras.push({
            type: "multiple",
            value: "list",
            icon: "list-ul",
            label: t("common.searchSelectMultiple"),
            syntax: "[a, b]",
          });
        }
      }
      // A thin line separates them from the values above.
      if (extras.length > 0 && this.valueSuggestions.length > 0) extras[0] = {...extras[0], extraFirst: true};
      return extras;
    },
showDatePicker() {
      return this.controller.stage === "value"
        && !!this.controller.pending.key
        && ["date", "datetime"].includes(this.controller.schema[this.controller.pending.key]?.type);
    },
/** The value is a date and a time (`datetime` chip), not a whole day. */
isDateTimePicker() {
      return this.showDatePicker && this.controller.schema[this.controller.pending.key]?.type === "datetime";
    },
/** `..` on a datetime chip: pick both ends. */
isDateRangePicker() {
      if (!this.isDateTimePicker) return false;
      const {key, operator} = this.controller.pending;
      return (operator || defaultOperator(this.controller.schema, key)) === "..";
    },
/** Zone the calendars show times in: the user's chosen zone, else the device. */
rangeTimeZone() {
      return datetimePrefs.timeZone || deviceTimeZone();
    },
rangeStartLabel() {
      return formatRangeStart(this.controller.formDateValue, this.controller.$i18n?.locale, this.rangeTimeZone);
    },
/** The TO calendar starts at the day of the start: earlier days cannot be picked. */
rangeToOptions() {
      const min = rangeEndMinDay(this.controller.formDateValue, this.rangeTimeZone);
      const options = this.controller.formDateToPickerOptions;
      return min ? {...options, min} : options;
    },
/** The end is picked but is not after the start. */
rangeEndTooEarly() {
      const {formDateValue, formDateValueTo} = this.controller;
      if (!this.isDateRangePicker || this.rangeStep !== "to" || !formDateValue || !formDateValueTo) return false;
      return new Date(formDateValueTo).getTime() <= new Date(formDateValue).getTime();
    },
formDateTimeReady() {
      if (!this.controller.formDateValue) return false;
      if (!this.isDateRangePicker) return true;
      return !!this.controller.formDateValueTo
        && new Date(this.controller.formDateValue).getTime() < new Date(this.controller.formDateValueTo).getTime();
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
        if (this.isDateTimePicker) {
          // A typed `YYYY-MM-DD HH:MM` pre-fills the picker.
          this.controller.formDateValue = parseDateTime(this.controller.draft.trim());
          this.controller.formDateValueTo = null;
          this.rangeStep = "from";
          return;
        }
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
/**
 * @param {string} label
 * @param {string|null} [text] text to match instead of the whole draft (the item being typed in a list)
 * @returns {boolean}
 */
matchesDraft(label, text = null) {
      const needle = (text ?? this.controller.draft).trim().toLowerCase();
      if (!needle) return true;
      return String(label).toLowerCase().includes(needle);
    },
onFormDatePicked(iso) {
      if (this.isDateTimePicker) {
        // Kept until Apply: picking the day emits 00:00 before the time is chosen.
        this.controller.formDateValue = iso || null;
        return;
      }
      if (!iso) return;
      this.controller.commitPending(localIsoDate(new Date(iso)));
      this.controller.highlight = -1;
      this.controller.hoverIndex = -1;
      this.controller.suggestionsOpen = true;
      this.controller.focusDraft("end");
    },
/**
 * "Select multiple": the draft becomes the first items of a list shown in [ ]. `=` on a plain
 * column turns into "is any of" (listOperatorFor), which the pending chip then says.
 */
startList() {
      const {schema, pending} = this.controller;
      const operator = pending.operator || defaultOperator(schema, pending.key);
      const listOperator = listOperatorFor(schema, pending.key, operator);
      if (!listOperator) return;
      pending.operator = listOperator;
      this.controller.listMode = true;
      const typed = this.controller.draft.trim().replace(/,\s*$/, "");
      this.controller.draft = typed ? `${typed}, ` : "";
      this.controller.highlight = -1;
      this.controller.hoverIndex = -1;
      this.controller.suggestionsOpen = true;
      this.controller.focusDraft("end");
    },
/**
 * Put a picked value in place of the item being typed and start the next one.
 * @param {string} text
 * @returns {void}
 */
appendListItem(text) {
      const {done} = draftListItems(this.controller.draft);
      this.controller.draft = `${[...done, text].join(", ")}, `;
      this.controller.highlight = -1;
      this.controller.hoverIndex = -1;
      this.controller.suggestionsOpen = true;
      this.controller.focusDraft("end");
    },
/** Commit the picked date and time as the value of the pending `datetime` chip. */
applyFormDateTime() {
      if (!this.formDateTimeReady) return;
      const from = parseDateTime(this.controller.formDateValue);
      const value = this.isDateRangePicker ? [from, parseDateTime(this.controller.formDateValueTo)] : from;
      this.controller.commitPending(value);
      this.controller.formDateValue = null;
      this.controller.formDateValueTo = null;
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
        this.controller.listMode = false;
        this.controller.draft = "";
        const operators = operatorsFor(this.controller.schema, suggestion.value);
        if (operators.length === 1) {
          this.controller.pending.operator = operators[0];
          this.controller.stage = "value";
        } else {
          this.controller.stage = "operator";
        }
      } else if (suggestion.type === "multiple") {
        this.startList();
        return;
      } else if (suggestion.type === "empty") {
        if (this.controller.listMode) {
          this.appendListItem("null");
          return;
        }
        // `null` on a list operator reads as [null]: "is empty" / "is not empty".
        const operator = this.controller.pending.operator
          || defaultOperator(this.controller.schema, this.controller.pending.key);
        this.controller.commitPending(coerceValue(
          this.controller.schema, this.controller.pending.key, "null",
          this.controller.$t.bind(this.controller), operator,
        ));
      } else if (suggestion.type === "value" && this.controller.listMode) {
        this.appendListItem(suggestion.label);
        return;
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

/* "Empty" / "Select multiple": below the values, quieter than them */
.token-suggestion-extra-first {
  margin-top: 0.25rem !important;
  padding-top: 0.25rem !important;
  border-top: 1px solid var(--bs-border-color-translucent);
}

.token-suggestion-extra {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  font-weight: 400;
  color: var(--bs-secondary-color);
}

.token-suggestions .dropdown-item:hover .token-suggestion-extra,
.token-suggestions .dropdown-item.hovered .token-suggestion-extra,
.token-suggestions .dropdown-item.keyboard-focus .token-suggestion-extra {
  color: var(--bs-emphasis-color);
}

.token-suggestion-syntax {
  margin-left: auto;
  min-width: 0;
  font-weight: 500;
  letter-spacing: 0.02em;
}

.token-suggestion-hint {
  margin-left: auto;
  font-size: 0.78rem;
  font-weight: 400;
  color: var(--bs-secondary-color);
}

.token-date-actions {
  margin-top: 0.5rem;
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
