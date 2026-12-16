<template>
  <li class="list-group-item">
    <div class="d-flex justify-content-between align-items-center">
      <div class="d-flex align-items-center flex-grow-1">
        <div class="icon-container">
          <i :class="placeholder.icon"></i>
        </div>
        <div class="d-flex flex-column flex-grow-1">
          <div class="d-flex align-items-center">
            <h5 class="mb-0 me-1">{{ translateMaybeKey(placeholder.label) }}<span v-if="placeholder.required" class="text-danger ms-1">*</span></h5>
            <span
              v-if="placeholder.description"
              class="info-icon-wrap"
              @click.stop
            >
              <BasicButton
                class="btn-icon btn-sm info-icon"
                :aria-pressed="infoPressed"
                :aria-label="translateMaybeKey(placeholder.label)"
                @click="$emit('info-toggle')"
                @mouseenter="$emit('info-open')"
                @mouseleave="$emit('info-close')"
              >
                <LoadIcon icon-name="info-circle" :size="14" />
              </BasicButton>
            </span>
          </div>
          <p
            v-if="placeholder.description"
            class="mb-0 text-muted small"
          >
            {{ translateMaybeKey(placeholder.description) }}
          </p>
          <div
            v-if="hasPlaceholderOptions(placeholder)"
            class="mt-2"
          >
            <div
              v-for="(row, rowIndex) in getPendingOptionRows(placeholder.id)"
              :key="`${placeholder.id}-option-${rowIndex}`"
              class="d-flex align-items-center gap-2 mb-2"
            >
              <select
                v-model="row.name"
                class="form-select form-select-sm option-select"
              >
                <option value="">{{ $t("templates.placeholders.options.selectOption") }}</option>
                <option
                  v-for="optionDef in placeholder.placeholderOptions"
                  :key="optionDef.name"
                  :value="optionDef.name"
                  :disabled="isOptionDisabled(placeholder, optionDef.name, rowIndex)"
                >
                  {{ translateMaybeKey(optionDef.label) }}
                </option>
              </select>
              <template v-if="isRangeOption(placeholder, row.name)">
                <input
                  v-model="row.from"
                  type="number"
                  min="1"
                  class="form-control form-control-sm option-input"
                  :placeholder="$t('templates.placeholders.options.from')"
                >
                <span class="text-muted">–</span>
                <input
                  v-model="row.to"
                  type="number"
                  min="1"
                  class="form-control form-control-sm option-input"
                  :placeholder="$t('templates.placeholders.options.to')"
                >
              </template>
              <input
                v-else-if="row.name"
                v-model="row.value"
                type="number"
                min="1"
                class="form-control form-control-sm option-input"
                :placeholder="getOptionLabel(placeholder, row.name)"
              >
              <BasicButton
                class="btn btn-outline-secondary btn-sm"
                icon="dash-lg"
                text=""
                @click="removeOptionRow(placeholder.id, rowIndex)"
              />
            </div>
            <BasicButton
              class="btn btn-outline-primary btn-sm"
              icon="plus-lg"
              :text="$t('templates.placeholders.options.add')"
              @click="addOptionRow(placeholder.id)"
            />
          </div>
        </div>
      </div>
      <div class="d-flex align-items-center ms-2">
        <span class="badge rounded-pill me-2">{{ count }}</span>
        <BasicButton
          class="btn btn-outline-primary btn-sm d-flex align-items-center"
          icon="plus-lg"
          :text="$t('common.add')"
          @click="handlePlaceholderClick(placeholder)"
        />
      </div>
    </div>
  </li>
</template>

<script>
import BasicButton from "@/basic/Button.vue";
import LoadIcon from "@/basic/Icon.vue";
import { translateMaybeKey } from "@/assets/utils";
import { formatPositiveIntegerRange, isValidOptionValue } from "placeholder-tokens";

/**
 * One placeholder in the template configurator: its description, its options and the button that inserts it.
 */
export default {
  name: "TemplatePlaceholderCard",
  components: { BasicButton, LoadIcon },
  props: {
    placeholder: {type: Object, required: true},
    // How often the template uses the placeholder
    count: {type: Number, default: 0},
    // Whether the info panel shows this placeholder
    infoPressed: {type: Boolean, default: false},
  },
  emits: ["info-toggle", "info-open", "info-close", "insert", "clear-warnings"],
  data() {
    return {
      pendingOptionRowsByKey: {},
    };
  },
  methods: {
    translateMaybeKey,
    /**
     * Whether this placeholder has a non-empty `placeholderOptions` list from the database.
     *
     * @param {Object} placeholder - Sidebar placeholder
     * @returns {boolean}
     */
    hasPlaceholderOptions(placeholder) {
      return Array.isArray(placeholder.placeholderOptions) && placeholder.placeholderOptions.length > 0;
    },
    /**
     * Pending option rows for a placeholder key (creates an empty list if none).
     *
     * @param {string} placeholderKey - Placeholder key (`placeholder.id`)
     * @returns {Array} Rows with `name`, `value`, `from`, `to`
     */
    getPendingOptionRows(placeholderKey) {
      if (!this.pendingOptionRowsByKey[placeholderKey]) {
        this.pendingOptionRowsByKey[placeholderKey] = [];
      }
      return this.pendingOptionRowsByKey[placeholderKey];
    },
    /**
     * Append an empty option row for the placeholder.
     *
     * @param {string} placeholderKey - Placeholder key
     * @returns {void}
     */
    addOptionRow(placeholderKey) {
      const rows = this.getPendingOptionRows(placeholderKey);
      rows.push({ name: "", value: "", from: "", to: "" });
    },
    /**
     * Remove one pending option row and clear insert notices.
     *
     * @param {string} placeholderKey - Placeholder key
     * @param {number} rowIndex - Index in the pending-row list
     * @returns {void}
     */
    removeOptionRow(placeholderKey, rowIndex) {
      const rows = this.getPendingOptionRows(placeholderKey);
      rows.splice(rowIndex, 1);
      this.$emit("clear-warnings");
    },
    /**
     * Whether the named option uses From/To inputs (`valueType` is `positiveIntegerRange`).
     *
     * @param {Object} placeholder - Sidebar placeholder
     * @param {string} optionName - Option name
     * @returns {boolean}
     */
    isRangeOption(placeholder, optionName) {
      const optionDef = this.getOptionDef(placeholder, optionName);
      return optionDef?.valueType === "positiveIntegerRange";
    },
    /**
     * Whether this option name is already selected on another pending row.
     *
     * @param {Object} placeholder - Sidebar placeholder
     * @param {string} optionName - Option name
     * @param {number} currentRowIndex - Row that owns the dropdown
     * @returns {boolean}
     */
    isOptionDisabled(placeholder, optionName, currentRowIndex) {
      const rows = this.getPendingOptionRows(placeholder.id);
      return rows.some((row, index) => index !== currentRowIndex && row.name === optionName);
    },
    /**
     * Display label for an option name, or the name if no definition exists.
     *
     * @param {Object} placeholder - Sidebar placeholder
     * @param {string} optionName - Option name
     * @returns {string}
     */
    getOptionLabel(placeholder, optionName) {
      const optionDef = (placeholder.placeholderOptions || []).find((entry) => entry.name === optionName);
      return optionDef ? translateMaybeKey(optionDef.label) : optionName;
    },
    /**
     * Option definition for `optionName` on this placeholder, or undefined.
     *
     * @param {Object} placeholder - Sidebar placeholder
     * @param {string} optionName - Option name
     * @returns {Object|undefined}
     */
    getOptionDef(placeholder, optionName) {
      return (placeholder.placeholderOptions || []).find((entry) => entry.name === optionName);
    },
    /**
     * Build the option map for insert from pending rows. Duplicate names keep the first row.
     *
     * @param {Object} placeholder - Sidebar placeholder
     * @returns {Object} `{ selectedOptions, applyWarnings }`
     */
    collectSelectedOptions(placeholder) {
      const rows = this.getPendingOptionRows(placeholder.id);
      const selectedOptions = {};
      const applyWarnings = [];

      rows.forEach((row) => {
        if (!row.name) {
          if (
            (row.value !== "" && row.value != null)
            || (row.from !== "" && row.from != null)
            || (row.to !== "" && row.to != null)
          ) {
            applyWarnings.push(this.$t("templates.placeholders.options.warnings.valueWithoutOption"));
          }
          return;
        }
        const optionDef = this.getOptionDef(placeholder, row.name);
        if (!optionDef) {
          applyWarnings.push(this.$t("templates.placeholders.options.warnings.unknownOption", {
            placeholder: translateMaybeKey(placeholder.label),
          }));
          return;
        }
        const optionLabel = translateMaybeKey(optionDef.label);
        const optionValue = optionDef.valueType === "positiveIntegerRange"
          ? formatPositiveIntegerRange(row.from, row.to)
          : (row.value === undefined || row.value === null ? "" : String(row.value).trim());
        if (!isValidOptionValue(optionDef, optionValue)) {
          if (!optionValue) {
            applyWarnings.push(this.$t("templates.placeholders.options.warnings.noValue", { option: optionLabel }));
          } else {
            applyWarnings.push(this.$t("templates.placeholders.options.warnings.invalidValue", { option: optionLabel }));
          }
          return;
        }
        if (Object.prototype.hasOwnProperty.call(selectedOptions, row.name)) {
          applyWarnings.push(this.$t("templates.placeholders.options.warnings.alreadySet", { option: optionLabel }));
          return;
        }
        selectedOptions[row.name] = optionValue;
      });

      return { selectedOptions, applyWarnings };
    },
    /**
     * Emit the placeholder with its options for insert and clear the pending option rows.
     *
     * @param {Object} placeholder - Sidebar placeholder
     * @returns {void}
     */
    handlePlaceholderClick(placeholder) {
      this.$emit("insert", { placeholder, ...this.collectSelectedOptions(placeholder) });
      if (this.hasPlaceholderOptions(placeholder)) {
        this.pendingOptionRowsByKey[placeholder.id] = [];
      }
    },
  },
};
</script>

<style scoped>
.info-icon-wrap {
  display: inline-flex;
}

.option-select {
  max-width: 11rem;
}

.option-input {
  max-width: 5.5rem;
}
</style>
