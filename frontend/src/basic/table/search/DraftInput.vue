<template>
<span
        class="token-compose"
        :class="{'token-compose-list': controller.listMode}"
      >
        <span
          v-if="controller.listMode"
          class="token-bracket"
          :class="{'token-bracket-invalid': listInvalid}"
          aria-hidden="true"
        >[</span>
        <!-- Always wrapped, so switching to a list does not recreate the input and drop focus. -->
        <span
          class="token-autosize"
          :data-value="autosizeText"
        >
        <input
          :ref="el => controller.setSearchRef('input',el)"
          v-model="draftValue"
          :placeholder="inputPlaceholder"
          aria-describedby="search-addon1"
          aria-label="table-search"
          class="token-input"
          size="1"
          type="text"
          @focus="onFocus"
          @blur="onDraftBlur"
          @click.stop
          @keydown.down.prevent="controller.moveHighlight(1)"
          @keydown.up.prevent="controller.moveHighlight(-1)"
          @keydown.enter.prevent="onEnter"
          @keydown.left="onDraftLeft"
          @keydown.right="onDraftRight"
          @keydown.delete="onBackspace"
          @paste="onPaste"
        />
        </span>
        <span
          v-if="controller.listMode"
          class="token-bracket"
          :class="{'token-bracket-invalid': listInvalid}"
          aria-hidden="true"
        >]</span>
      </span>
</template>
<script>

import { coerceValue, defaultOperator, listOperatorFor, needsTypedValue, parseQuery, unquote } from "../searchTokens.js";
import { draftListText } from "./listDraft.js";

export default {
name:"TableSearchDraftInput",
components:{},
inject:{controller:{from:"tableSearchController"}},
computed:{
/** The typed list does not fit the column (e.g. a word in a number list): brackets turn red. */
/** In a list the input is as wide as its text, so the closing ] follows what is typed. */
autosizeText() {
      if (!this.controller.listMode) return "";
      return this.controller.draft || this.inputPlaceholder;
    },
listInvalid() {
      if (!this.controller.listMode) return false;
      const text = draftListText(this.controller.draft);
      return !!text && this.listValue(text) === null;
    },
inputPlaceholder() {
      if (this.controller.listMode) {
        return this.controller.$t("common.searchListPlaceholder");
      }
      // A picked operator on a typed-value key (Sessions ≥ …) is not a filter until a value arrives.
      // Plain words for what to type; no list syntax ([1,2], null). Several values: "is any of"
      // with commas, or add the column again.
      const {key, operator: picked} = this.controller.pending;
      if (this.controller.stage === "value" && key && needsTypedValue(this.controller.schema, key)) {
        const operator = picked || defaultOperator(this.controller.schema, key);
        const t = this.controller.$t.bind(this.controller);
        const type = this.controller.schema[key].type;
        if (type === "date") return t(operator === ".." ? "common.typeDateTimeRangeHint" : "common.typeDateHint");
        if (type === "datetime") {
          return t(operator === ".." ? "common.typeDateTimeRangeHint" : "common.typeDateTimeHint");
        }
        if (operator === "%") return t("common.typeAnyOfHint");
        if (operator === "!=") return t("common.typeExcludeHint");
        if (operator === "~") return t("common.typeContainsHint");
        return t(type === "numeric" ? "common.typeNumberHint" : "common.typeValueHint");
      }
      if (this.controller.tokens.length > 0 || this.controller.pending.key) return "";
      return this.controller.hasSchema ? this.controller.$t("common.searchOrFilter") : (this.controller.placeholder || this.controller.$t("common.typeToFilter"));
    }, draftValue:{get(){return this.controller.draft;},set(value){this.controller.setDraft(value);}}},
watch:{"controller.draft": function() {
      if (this.onListKeys()) return;
      if (this.controller.tryResolvePendingOperator()) return;
      // A typed value becomes a chip on Enter
      this.controller.tryPromoteDraftKey();
      this.controller.highlight = -1;
      this.controller.hoverIndex = -1;
      this.controller.emitUpdate();
    }},
methods:{
focusDraft(caret = "end") {
      this.controller.$nextTick(() => {
        const el = this.controller.searchRefs.input;
        if (el) {
          el.focus();
          const position = caret === "start" ? 0 : el.value.length;
          el.setSelectionRange(position, position);
        }
        this.controller.movingFocus = false;
      });
    },
onFocus() {
      if (!this.controller.pending.key) this.controller.stage = "key";
      this.controller.suggestionsOpen = true;
      this.controller.syncMenuPosition();
    },
onDraftBlur() {
      if (this.controller.movingFocus) return;
      if (this.controller.showDatePicker) return;
      this.controller.closeSuggestions();
    },
onEnter() {
      const index = this.controller.highlight >= 0 ? this.controller.highlight : this.controller.hoverIndex;
      const suggestion = index >= 0 ? this.controller.suggestions[index] : null;
      if (this.controller.suggestionsOpen && suggestion) {
        this.controller.pickSuggestion(suggestion);
        return;
      }
      this.commitDraft();
    },
/**
 * `[` typed first in the value starts a list, `]` at its end finishes it.
 * @returns {boolean} true when the draft was taken over
 */
onListKeys() {
      const {schema, pending, stage, listMode, draft} = this.controller;
      if (stage !== "value" || !pending.key) return false;
      if (!listMode && draft === "[") {
        const operator = pending.operator || defaultOperator(schema, pending.key);
        if (!listOperatorFor(schema, pending.key, operator)) return false;
        this.controller.startList();
        return true;
      }
      if (listMode && /\]\s*$/.test(draft)) {
        this.commitDraft();
        return true;
      }
      return false;
    },
/**
 * @param {string} text list text (`[a, b]`)
 * @returns {Array|null} null when it does not fit the column
 */
listValue(text) {
      const {schema, pending} = this.controller;
      return coerceValue(
        schema, pending.key, text, this.controller.$t.bind(this.controller),
        pending.operator || defaultOperator(schema, pending.key),
      );
    },
commitDraft() {
      if (this.controller.pending.key && this.controller.listMode) {
        // Nothing typed yet, or a list that does not fit: keep it open so it can be fixed.
        const text = draftListText(this.controller.draft);
        const value = text ? this.listValue(text) : null;
        if (value !== null) this.commitPending(value);
        return;
      }
      if (this.controller.pending.key && this.controller.stage === "operator") {
        this.controller.tryResolvePendingOperator(true);
        return;
      }
      if (this.controller.pending.key) {
        const value = coerceValue(
          this.controller.schema,
          this.controller.pending.key,
          unquote(this.controller.draft.trim()),
          this.controller.$t.bind(this.controller),
          this.controller.pending.operator || defaultOperator(this.controller.schema, this.controller.pending.key),
        );
        if (value !== null) {
          this.commitPending(value);
          return;
        }
        if (this.controller.draft.trim()) {
          this.controller.abandonPendingToDraft();
          return;
        }
        // Operator picked but no usable value yet — keep waiting instead of dropping the filter.
        if (needsTypedValue(this.controller.schema, this.controller.pending.key) && this.controller.stage === "value") {
          return;
        }
      }
      this.absorbTokens();
      this.controller.emitUpdate();
      this.controller.searchRefs.input?.blur();
    },
commitPending(value) {
      this.controller.addToken({
        key: this.controller.pending.key,
        operator: this.controller.pending.operator || defaultOperator(this.controller.schema, this.controller.pending.key),
        value,
      });
      // Clear the typed value while pending is still set so it never lands in `search`.
      this.controller.draft = "";
      this.controller.resetPending();
    },
onBackspace() {
      if (this.controller.draft !== "") return;
      // An empty list: leave the list first, the filter stays.
      if (this.controller.listMode) {
        this.controller.listMode = false;
        return;
      }
      // Outside a raw zone there is nothing to edit character by character — drop the whole filter.
      if (this.controller.pending.key) {
        this.controller.resetPending();
      } else if (this.controller.tokens.length > 0) {
        this.controller.removeTokenAt(this.controller.tokens.length - 1);
      }
    },
onDraftLeft(event) {
      const el = event.target;
      if (el.selectionStart !== 0 || el.selectionEnd !== 0) return;
      if (this.controller.pending.key) {
        event.preventDefault();
        this.controller.collapsePendingToDraft();
        return;
      }
      if (this.controller.tokens.length === 0) return;
      event.preventDefault();
      this.controller.focusGap(this.controller.tokens.length - 1);
    },
onDraftRight(event) {
      if (this.controller.pending.key) return;
      const el = event.target;
      if (el.selectionStart !== el.selectionEnd) return;
      const first = (this.controller.draft.trimStart().match(/^\S+/) || [])[0];
      if (!first) return;
      const wordEnd = this.controller.draft.length - this.controller.draft.trimStart().length + first.length;
      const pos = el.selectionStart;
      // Revive on the Right that reaches the end of a recognized key, not one press later.
      if (pos < wordEnd - 1 || pos > wordEnd) return;
      if (!this.controller.revivePendingFromDraft()) return;
      event.preventDefault();
    },
onPaste() {
      this.controller.$nextTick(() => {
        this.absorbTokens();
        this.controller.emitUpdate();
      });
    },
absorbTokens() {
      const {tokens, text} = parseQuery(this.controller.schema, this.controller.draft, this.controller.$t.bind(this.controller));
      if (tokens.length === 0) return;
      tokens.forEach((token) => this.controller.addToken(token));
      this.controller.draft = text.length > 0 ? `${text.join(" ")} ` : "";
    }
}
};
</script>

<style scoped>
.token-compose {
  flex: 1 1 8rem;
  min-width: 8rem;
  display: flex;
  align-items: center;
  align-self: stretch;
}
/* List of values: [ ] in the theme accent around the input, like the operator symbols. */
.token-bracket {
  flex: none;
  padding: 0 0.2rem;
  font-family: var(--bs-font-monospace);
  font-size: 1.05em;
  font-weight: 700;
  line-height: 1;
  color: var(--care-primary);
  user-select: none;
  transition: color var(--care-dur-fast, 0.15s) var(--care-ease, ease);
}

.token-bracket-invalid {
  color: var(--bs-danger);
}

/* Input and an invisible copy of its text share one grid cell: the cell, and with it the input,
   grows with the text. Only in a list; otherwise the input fills the rest of the field. */
.token-autosize {
  flex: 1 1 auto;
  min-width: 0;
  display: inline-grid;
  align-items: center;
}

.token-compose-list .token-autosize {
  flex: 0 1 auto;
}

.token-autosize::after {
  display: none;
}

.token-compose-list .token-autosize::after {
  content: attr(data-value) " ";
  display: block;
  grid-area: 1 / 1;
  height: 0;
  overflow: hidden;
  visibility: hidden;
  white-space: pre;
  font: inherit;
}

/* An input is ~20 characters wide by default; in a list the hidden text copy sets the width. */
.token-compose-list .token-input {
  width: 0;
  min-width: 100%;
}

.token-input {
  grid-area: 1 / 1;
  min-width: 1ch;
  width: 100%;
  border: 0;
  padding: 0;
  background: transparent;
  outline: none;
}
</style>
