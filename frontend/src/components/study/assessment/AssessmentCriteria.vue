<template>
  <div class="criterion-block">
    <AssessmentCriterionHeader
        ref="criterionHeader"
        :criterion="criterion"
        :is-expanded="isExpanded"
        :panel-id="panelId"
        :display-score="displayScore"
        :read-only="readOnly"
        :is-saved="isSaved"
        :info-pressed="infoPressed"
        @toggle="$emit('toggle')"
        @toggle-info-panel-pin="$emit('toggle-info-panel-pin', $event)"
        @open-info-panel="$emit('open-info-panel', $event)"
        @close-info-panel="$emit('close-info-panel')"
    />

    <div
        v-if="isExpanded"
        :id="panelId"
        class="criterion-assessment"
    >
      <div class="assessment-text">
        <strong>{{ $t('assessment.criteria.justification') }}</strong>

        <!-- Read-only view -->
        <div v-if="!isEditing" class="assessment-content">
          <p class="mb-0 mt-1">
            {{ state.assessment || $t('assessment.criteria.noJustification') }}
          </p>
        </div>

        <!-- Edit view -->
        <AssessmentJustificationEditor
            v-else
            ref="assessmentTextarea"
            v-model="localAssessment"
            :read-only="readOnly"
            @save="saveEdit"
            @cancel="cancelEdit"
        />

        <div v-if="isEditing" class="criterion-actions-edit">
          <BasicButton
              v-if="!readOnly"
              class="btn btn-link btn-sm"
              :title="cancelShortcutTitle"
              :text="$t('assessment.criteria.cancel')"
              aria-keyshortcuts="Escape"
              @click="cancelEdit"
          />
          <BasicButton
              v-if="!readOnly"
              class="btn btn-primary btn-sm"
              :title="saveShortcutTitle"
              :text="$t('assessment.criteria.saveEdit')"
              aria-keyshortcuts="Meta+Enter Control+Enter"
              @click="saveEdit"
          />
        </div>
      </div>

      <!-- Actions -->
      <div v-if="!isEditing" class="assessment-actions">
        <div class="criterion-actions">
          <BasicButton
              v-if="!readOnly"
              ref="editButton"
              class="btn btn-link btn-sm"
              :title="$t('assessment.criteria.editJustification')"
              :text="$t('assessment.criteria.editJustification')"
              icon="pen"
              :props="{ criterionName: criterion.name }"
              @click="startEdit"
          />

          <div v-if="!readOnly" class="criterion-actions-save">
            <AssessmentScoreInput ref="scoreSelect" v-model="state" :criterion="criterion"/>

            <BasicButton
                :class="isSaved ? 'btn btn-outline-success btn-sm' : 'btn btn-primary btn-sm'"
                :title="isSaved ? $t('assessment.criteria.saved') : $t('assessment.criteria.save')"
                :text="isSaved ? $t('assessment.criteria.savedShort') : $t('assessment.criteria.saveEdit')"
                :icon="isSaved ? 'check-lg' : 'floppy'"
                :props="{ criterionName: criterion.name }"
                @click="saveAssessment"
            />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
/**
 * Component to display and edit assessment criteria within an assessment rubric.
 *
 * @author Akash Gundapuneni, Dennis Zyska
 */
import AssessmentCriterionHeader from "./AssessmentCriterionHeader.vue";
import AssessmentJustificationEditor from "./AssessmentJustificationEditor.vue";
import AssessmentScoreInput from "./AssessmentScoreInput.vue";
import BasicButton from "@/basic/Button.vue";
import {useId} from "vue";

export default {
  name: "AssessmentCriteria",
  components: {AssessmentCriterionHeader, AssessmentJustificationEditor, AssessmentScoreInput, BasicButton},
  props: {
    criterion: {
      type: Object,
      required: true,
    },
    modelValue: {
      type: Object,
      required: true,
    },
    readOnly: {
      type: Boolean,
      required: false,
      default: false,
    },
    isExpanded: {
      type: Boolean,
      default: false,
    },
    infoPinned: {
      type: Boolean,
      required: false,
      default: false,
    },
    pinnedItem: {
      type: Object,
      required: false,
      default: null,
    },
  },
  emits: [
    "update:modelValue",
    "open-info-panel",
    "close-info-panel",
    "toggle-info-panel-pin",
    "toggle",
    "saved-and-next",
  ],
  /**
   * Generate a per-instance id for the panel's aria-controls link.
   *
   * @returns {{uid: string}} unique id from Vue's useId()
   */
  setup() {
    return {uid: useId()};
  },
  data() {
    return {
      localAssessment: "",
    };
  },
  computed: {
    state: {
      get() {
        return this.modelValue || {};
      },
      set(val) {
        this.$emit("update:modelValue", val);
      },
    },
    displayScore() {
      const s = this.state.currentScore;
      return typeof s === "number" ? s : 0;
    },
    infoPressed() {
      return this.infoPinned && this.pinnedItem === this.criterion;
    },
    isSaved() {
      return !!this.state.isSaved;
    },
    /**
     * Label for the save modifier key in the shortcut hint.
     * macOS users press Cmd, everyone else presses Ctrl. Both are bound.
     *
     * @returns {string} translated modifier label
     */
    modifierKey() {
      const platform = navigator.userAgentData?.platform || navigator.platform || "";
      return /mac/i.test(platform)
          ? this.$t("assessment.criteria.modCmd")
          : this.$t("assessment.criteria.modCtrl");
    },
    /** True when the save tooltip should name the Command key. */
    usesCommandKey() {
      return this.modifierKey === this.$t("assessment.criteria.modCmd");
    },
    /** Tooltip that names the cancel shortcut. Esc is the key name in every language. */
    cancelShortcutTitle() {
      return `${this.$t("assessment.criteria.cancel")} (Esc)`;
    },
    /** Tooltip that names the save shortcut in full. */
    saveShortcutTitle() {
      const combo = this.usesCommandKey ? "⌘+Enter" : `${this.modifierKey}+Enter`;
      return `${this.$t("assessment.criteria.saveEdit")} (${combo})`;
    },
    /**
     * Unique DOM id for this criterion's panel, used by aria-controls.
     * Uses Vue's useId(), so it stays unique across every mounted
     * assessment, regardless of how the configuration names its criteria.
     *
     * @returns {string} unique panel id
     */
    panelId() {
      return `criterion-panel-${this.uid}`;
    },
    isEditing() {
      return !!this.state.isEditing;
    },
  },
  watch: {
    "state.assessment": {
      immediate: true,
      handler(newVal) {
        if (!this.isEditing) {
          this.localAssessment = newVal || "";
        }
      },
    },
  },
  methods: {
    startEdit() {
      if (this.readOnly) return;
      this.localAssessment = this.state.assessment || "";
      this.state = {
        ...this.state,
        isEditing: true,
      };
      this.$nextTick(() => {
        this.$refs.assessmentTextarea?.resize();
        this.$refs.assessmentTextarea?.focus();
      });
    },
    saveEdit() {
      if (this.readOnly) return;
      this.state = {
        ...this.state,
        assessment: this.localAssessment,
        isEditing: false,
        isSaved: false,
      };
      this.$nextTick(() => this.focusEl("scoreSelect"));
    },
    cancelEdit() {
      if (this.readOnly) return;
      this.state = {
        ...this.state,
        isEditing: false,
      };
      this.localAssessment = this.state.assessment || "";
      this.$nextTick(() => this.focusEl("editButton"));
    },
    /**
     * Move keyboard focus to this criterion's header.
     * Called by the parent rubric after an advance, never on a plain expand.
     */
    focusHeader() {
      this.$refs.criterionHeader?.focus();
    },
    /**
     * Focus the native element behind a BasicButton ref.
     * BasicButton has a single root <button>, so $el is that button.
     *
     * @param {string} refName - name of the ref to focus
     */
    focusEl(refName) {
      const target = this.$refs[refName];
      const el = target && target.$el ? target.$el : target;
      if (el && typeof el.focus === "function") {
        el.focus();
      }
    },
    saveAssessment() {
      if (this.readOnly) return;
      this.state = {
        ...this.state,
        isSaved: true,
      };
      this.$emit("saved-and-next");
    },
  },
};
</script>

<style scoped>
.criterion-block {
  margin-left: .5rem;
  border-left: 2px solid var(--bs-border-color);
  padding-left: .75rem;
}

.criterion-assessment {
  margin-top: .35rem;
}

.assessment-text {
  background: var(--bs-tertiary-bg);
  border-radius: var(--care-radius-md);
  border-left: 0;
  padding: .6rem .75rem;
  font-size: 0.9rem;
  line-height: 1.4;
}

.assessment-text strong {
  color: var(--bs-body-color);
  font-weight: 600;
}

.assessment-text p {
  color: var(--bs-secondary-color);
  margin-top: 4px;
}

.criterion-actions,
.criterion-actions-save,
.criterion-actions-edit {
  display: flex;
  align-items: center;
  gap: .5rem;
}

.criterion-actions {
  flex-wrap: wrap;
  justify-content: space-between;
  margin-top: .75rem;
}

.criterion-actions-save,
.criterion-actions-edit {
  flex-wrap: nowrap;
}

.criterion-actions-edit {
  justify-content: flex-end;
  margin-top: .5rem;
}

.criterion-actions-edit :deep(.btn) {
  flex-shrink: 0;
}

.criterion-actions :deep(.btn),
.criterion-actions-edit :deep(.btn) {
  white-space: nowrap;
}
</style>
