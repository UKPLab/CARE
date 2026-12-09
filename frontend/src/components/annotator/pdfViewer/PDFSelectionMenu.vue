<template>

  <div
    v-show="!readOnly"
    id="adder"
    ref="adder"
    :style="{visibility: visible ? 'visible':'hidden'}"
    :class="{ 'is-extended': isExtended }"
  >
    <BasicButton
      v-if="hasAiChat"
      class="adder-ask-ai btn btn-sm btn-outline-primary w-100"
      icon="chat-quote"
      :text="$t('ai.chat.askAi')"
      :tooltip="$t('ai.chat.quoteSelection')"
      @click="$emit('ask-ai')"
    />
    <div
      v-if="isExtended"
      class="menu-search-bar">
      <input
        v-model="searchTerm"
        type="text"
        :placeholder="$t('editor.annotator.searchTags')"
        class="form-control"
        @mouseup.stop
      />
    </div> 
    <div 
      ref="adderWrapper"
      class="scrollable-menu-wrapper"
      :class="{ 'is-extended': isExtended }"
    >
      <div
        class="btn-group-vertical" 
        @click.stop
      >
        <BasicButton
          v-for="t in filteredTags"
          :key="t.name"
          class="adder-tag text-truncate"
          :style="{ '--tag-color': tagColorVar(t.colorCode) }"
          :title="t.description"
          :text="t.name"
          data-placement="top"
          data-toggle="tooltip"
          @click="selectTag(t)"
        />
      </div>
    </div>
    <BasicButton
      v-if="shouldShowExtender"
      class="expand-btn"
      icon="three-dots"
      :title="$t('editor.annotator.expandAdder')"
      @click="isExtended=true"
    />
  </div>

</template>

<script>
import BasicButton from "@/basic/Button.vue";
import { tagColorVar } from "@/assets/utils";

/** Positions and filters the annotation tag menu and remembers which tags were used most recently. */
export default {
  name: 'PDFSelectionMenu',
  components: {BasicButton},
  props: {
    visible: {type: Boolean, default: false},
    readOnly: {type: Boolean, default: false},
    hasAiChat: {type: Boolean, default: false},
    documentId: {type: Number, required: true},
    studySessionId: {type: Number, default: null},
    studyStepId: {type: Number, default: null},
    tagSetId: {type: Number, default: null},
    tags: {type: Array, required: true},
  },
  emits: ['ask-ai', 'select'],
  data() { return {isExtended: false, searchTerm: '', isOverflowing: false, usageHistory: []}; },
  computed: {
    recencySortingOn() {
      return this.$store.getters["settings/getValue"]("tags.recencySortingIsOn") === "true";
    },
    usageHistoryKey() {
      return "UH" + this.tagSetId;
    },
    savedUsageHistory() {
      const userId = this.$store.getters['auth/getUserId'];
      return this.$store.getters['table/user_environment/getAll'].find(
        e => e.userId === userId &&
          e.documentId === this.documentId &&
          e.studySessionId === this.studySessionId &&
          e.studyStepId === this.studyStepId &&
          e.key === this.usageHistoryKey
      ) || null;
    },
    filteredTags() {
      let tagList;
      if(!this.searchTerm.trim()) {
        tagList = this.tags;
      }else {
        const term = this.searchTerm.trim().toLowerCase();
        tagList = this.tags.filter(tag =>
          tag.name.toLowerCase().includes(term)
        );
      }

      // sort tags by recency
      if (this.recencySortingOn) {
          tagList.sort((a,b) => {
          const idxA = this.usageHistory.indexOf(a.name);
          const idxB = this.usageHistory.indexOf(b.name);

          if (idxA === -1 && idxB === -1){
            return 0;
          }
          if (idxA === -1) {
            return 1;
          }
          if (idxB === -1) {
            return -1;
          }
          return idxA - idxB;
        });
      }

      return tagList;
    },
    shouldShowExtender() {
      return !this.isExtended && this.isOverflowing;
    }
  },
  watch: {
    visible(value) { if (!value) this.isExtended = false; },
    readOnly(readOnly, wasReadOnly) {
      if (readOnly && !wasReadOnly && this.recencySortingOn) this.saveUsageHistory();
    },
  },
  mounted() {
    // if available, load usage history of Tagset
    if (this.savedUsageHistory) {
      this.usageHistory = JSON.parse(this.savedUsageHistory.value);
    }
  },
  beforeUnmount() {
    if (!this.readOnly && this.recencySortingOn) {
      this.saveUsageHistory();
    }
  },
  methods: {
    tagColorVar,
    /**
     * Emits the chosen tag; with recency sorting on, moves it to the front of the usage history (max. 20 entries).
     * @param {Object} tag - the chosen tag
     */
    selectTag(tag) {
      if (this.recencySortingOn) {
        const currentIdx = this.usageHistory.indexOf(tag.name);
        if (currentIdx > -1) {
          this.usageHistory.splice(currentIdx, 1);
        }
        this.usageHistory.unshift(tag.name);
        if (this.usageHistory.length > 20) {
          this.usageHistory.pop();
        }
      }
      this.$emit('select', tag);
    },
    saveUsageHistory() {
      const value = JSON.stringify(this.usageHistory);
      this.$socket.emit("appDataUpdate", {
        table: "user_environment",
        data: this.savedUsageHistory ? {id: this.savedUsageHistory.id, value} : {
          userId: this.$store.getters['auth/getUserId'],
          documentId: this.documentId,
          studySessionId: this.studySessionId,
          studyStepId: this.studyStepId,
          key: this.usageHistoryKey,
          value,
        },
      });
    },
    checkOverflow() {
      const el = this.$refs.adderWrapper;
      this.isOverflowing = el.scrollHeight > el.clientHeight;
    },
    show(x, y) {
      //reset the extended status of the adder and the searchTerm
      this.isExtended = false;
      this.searchTerm = '';
      this.$refs.adderWrapper.scrollTop =0;
      // get size of the box
      const adder = this.$refs.adder;
      const pdfContainerRect = /** @type {Element} */ (document.getElementById("pdfContainer-" + this.documentId)).getBoundingClientRect();
      const pdfToolbarRect = /** @type {Element} */ (document.getElementById("pdfToolbar-" + this.documentId)).getBoundingClientRect();
      const width = adder.getBoundingClientRect().width;
      const height = adder.getBoundingClientRect().height;
      // All of this is in viewport coordinates (like the mouse event).
      // Below and to the right of the pointer, so the menu does not cover the selected text.
      // Not enough room below: open above the pointer instead.
      const OFFSET = 12;
      x = x + OFFSET;
      y = y + OFFSET;
      if (y + height > window.innerHeight) {
        y = y - OFFSET * 2 - height;
      }
      // check if adder will overlap to the right
      if (x + width > pdfContainerRect.right) {
        x = pdfContainerRect.right - width;
      }
      //restrict the adder from being generated too far up
      // or too far left after repositioning because of overlap
      y = Math.max(pdfToolbarRect.bottom, y);
      x = Math.max(pdfContainerRect.left, x);

      // get max z index
      const maxZIndex = Math.max(
          ...Array.from(document.querySelectorAll('body *'), el =>
              parseFloat(window.getComputedStyle(el).zIndex),
          ).filter(zIndex => !Number.isNaN(zIndex)),
          0,
      );

      // move to position. The menu is position:absolute inside the PDF container
      // (position:relative, see PDFViewer.vue), so the viewport point is converted to that
      // container's content coordinates, including its scroll. Then the menu opens at the
      // selection after the document was scrolled, and scrolls along with it.
      const parent = adder.offsetParent || document.documentElement;
      const parentRect = parent.getBoundingClientRect();
      Object.assign(adder.style, {
        left: (x - parentRect.left - parent.clientLeft + parent.scrollLeft) + 'px',
        top: (y - parentRect.top - parent.clientTop + parent.scrollTop) + 'px',
        zIndex: maxZIndex + 1,
      });
    },
  },
};
</script>

<style scoped>
#adder {
  border-radius: var(--care-radius-lg);
  box-shadow: 0 12px 24px -6px rgb(var(--care-shadow-rgb) / .16), 0 4px 8px -4px rgb(var(--care-shadow-rgb) / .08);
  position: absolute;
  top: 0;
  left: 0;
  padding: 4px;
  background-color: var(--bs-tertiary-bg);
  white-space: nowrap;
  width: fit-content;
  max-width: 180px;
}
html[data-bs-theme="light"] #adder {
  background-color: var(--bs-secondary-bg);
}
#adder.is-extended {
  max-width: 250px;
}
.btn-group-vertical {
  width: 100%;
  max-width: inherit;
  gap: 0;
}
#adder .btn-group-vertical > .btn {
  margin-top: 0;
  border: 0;
}
#adder .btn {
  max-width: inherit;
  border-radius: var(--care-radius-sm);
  box-shadow: none;
}
.adder-tag {
  padding: 7px 10px;
  border: 0;
  text-align: left;
  font-weight: 500;
  color: var(--bs-body-color);
  background: transparent;
}
.adder-tag:hover {
  color: var(--bs-body-color);
  background: color-mix(in srgb, var(--tag-color) 18%, transparent);
}
.adder-tag::before {
  content: "";
  display: inline-block;
  width: 10px;
  height: 10px;
  margin-right: 8px;
  border-radius: 50%;
  background: var(--tag-color);
}
.scrollable-menu-wrapper {
  max-height: 150px;
  overflow-x: hidden;
  overflow-y: auto;
  max-width: inherit;
  border-radius: var(--care-radius-md);
}
.scrollable-menu-wrapper.is-extended {
  max-height: 250px;
  max-width: inherit;
}
.expand-btn {
  width: 100%;
  margin-top: 4px;
  padding: 4px;
  background-color: var(--bs-secondary-bg);
}
.menu-search-bar {
  width: 100%;
}
.adder-ask-ai {
  margin-bottom: 4px;
}
</style>