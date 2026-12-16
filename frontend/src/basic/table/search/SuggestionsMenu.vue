<template>
<ul
        v-if="menuOpen && suggestions.length > 0"
        :ref="el => controller.setSearchRef('suggestionList',el)"
        class="dropdown-menu show token-suggestions"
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
          @update:model-value="onFormDatePicked"
        />
        <DatetimePicker
          v-else
          key="to"
          :model-value="controller.formDateValueTo"
          :options="rangeToOptions"
          :date-only="!isDateTimePicker"
          @update:model-value="controller.setFormDateValueTo($event)"
        />
        <!-- Date and time arrive one after the other, so a datetime chip waits for Apply (Next for the start of a range). -->
        <div
          v-if="isDateTimePicker || isDateRangePicker"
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
import BasicButton from "@/basic/Button.vue";
import LoadIcon from "@/basic/Icon.vue";
import { draftListItems } from "./listDraft.js";
import { formatRangeStart, rangeEndMinDay } from "./rangeTime.js";
import RangeSteps from "./RangeSteps.vue";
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
/** `..` on a date or datetime chip: pick both ends. */
isDateRangePicker() {
      if (!this.showDatePicker) return false;
      const {key, operator} = this.controller.pending;
      return (operator || defaultOperator(this.controller.schema, key)) === "..";
    },
/** Zone the calendars show times in: undefined, they use the device zone. */
rangeTimeZone() {
      return undefined;
    },
rangeStartLabel() {
      if (!this.isDateTimePicker) {
        const day = this.controller.formDateValue ? new Date(this.controller.formDateValue) : null;
        return day && !Number.isNaN(day.getTime())
          ? day.toLocaleDateString(this.controller.$i18n?.locale || undefined, {day: "numeric", month: "short", year: "numeric"})
          : "";
      }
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
      return !this.rangeInOrder(formDateValue, formDateValueTo);
    },
formDateTimeReady() {
      if (!this.controller.formDateValue) return false;
      if (!this.isDateRangePicker) return true;
      return !!this.controller.formDateValueTo
        && this.rangeInOrder(this.controller.formDateValue, this.controller.formDateValueTo);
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
        this.controller.formDateValueTo = null;
        this.rangeStep = "from";
      }
    }},
methods:{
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
/**
 * Whether a picked range is in order: days may be the same (both included), instants need the
 * end after the start.
 */
rangeInOrder(from, to) {
      if (!this.isDateTimePicker) return localIsoDate(new Date(from)) <= localIsoDate(new Date(to));
      return new Date(from).getTime() < new Date(to).getTime();
    },
onFormDatePicked(iso) {
      // A datetime chip, and the start of any range, wait for Next / Apply.
      if (this.isDateTimePicker || this.isDateRangePicker) {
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
/** Commit the picked date and time (or date range) as the value of the pending chip. */
applyFormDateTime() {
      if (!this.formDateTimeReady) return;
      let value;
      if (!this.isDateTimePicker) {
        // Date range: calendar days, both included.
        value = [
          localIsoDate(new Date(this.controller.formDateValue)),
          localIsoDate(new Date(this.controller.formDateValueTo)),
        ];
      } else {
        const from = parseDateTime(this.controller.formDateValue);
        value = this.isDateRangePicker ? [from, parseDateTime(this.controller.formDateValueTo)] : from;
      }
      this.controller.commitPending(value);
      this.controller.formDateValue = null;
      this.controller.formDateValueTo = null;
      this.controller.highlight = -1;
      this.controller.hoverIndex = -1;
      this.controller.suggestionsOpen = true;
      this.controller.focusDraft("end");
    },
syncMenuPosition() {
      this.controller.$nextTick(() => {
        const field = this.controller.searchRefs.tokenField;
        const input = this.controller.searchRefs.input;
        if (!field || !input) return;
        const fieldRect = field.getBoundingClientRect();
        const inputRect = input.getBoundingClientRect();
        this.controller.menuLeft = Math.max(0, Math.round(inputRect.left - fieldRect.left));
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
.token-suggestions {
  --bs-dropdown-padding-y: 0;
  --bs-dropdown-padding-x: 0;
  position: absolute;
  top: calc(100% + 0.25rem);
  left: var(--token-menu-left, 0px);
  z-index: 1000;
  max-height: 16rem;
  margin: 0;
  padding: 0;
  overflow-x: hidden;
  overflow-y: auto;
  list-style: none;
  scrollbar-width: thin;
  scrollbar-gutter: stable;
}
.token-suggestions > li {
  margin: 0;
  padding: 0 10px 0 0;
}
.token-suggestions .dropdown-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  margin: 0;
  color: inherit;
  background-color: transparent;
  box-shadow: none;
}
.token-suggestion-symbol {
  font-family: var(--bs-font-monospace, monospace);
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
  color: var(--bs-secondary-color, #6c757d);
}
.token-suggestions .dropdown-item:hover,
.token-suggestions .dropdown-item.hovered {
  color: inherit;
  background-color: transparent;
  box-shadow: inset 0 0 0 2px #222;
  border-radius: 0.25rem;
}
.token-suggestions .dropdown-item.keyboard-focus,
.token-suggestions .dropdown-item.keyboard-focus:focus {
  color: inherit;
  background-color: #e0e0e0;
  box-shadow: inset 2px 0 0 #222;
  border-radius: 0;
}
.token-suggestions .dropdown-item.keyboard-focus:hover,
.token-suggestions .dropdown-item.keyboard-focus.hovered {
  color: inherit;
  background-color: #e0e0e0;
  box-shadow: inset 2px 0 0 #222, inset 0 0 0 2px #222;
  border-radius: 0.25rem;
}
.token-suggestions-form-date {
  padding: 0.5rem 0.65rem;
  min-width: 18rem;
}

.token-date-actions {
  margin-top: 0.5rem;
}
</style>
