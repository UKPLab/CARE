<template>
  <StepperModal
    ref="stepper"
    :steps="steps"
    :validation="stepValid"
    size="lg"
    @submit="importItems"
    @hide="reset"
  >
    <template #title>
      <h5 class="modal-title">{{ modalTitle }}</h5>
    </template>

    <!-- Step 1: File picker -->
    <template #step-1>
      <ImportFilePicker
        ref="filePicker"
        :file="selectedFile"
        :extensions="extensions"
        @file-selected="fileSelected"
        @parsed="fileParsed"
      />
    </template>

    <!-- Step 2: Item selection -->
    <template #step-2>
      <p class="text-muted mb-2">
        <template v-for="(part, index) in selectPromptParts" :key="index"><strong v-if="index > 0">{{ selectedFile && selectedFile.name }}</strong>{{ part }}</template>
      </p>
      <BasicTable
        v-model="selectedItems"
        :columns="displayColumns"
        :data="displayData"
        :options="tableOptions"
        :max-table-height="400"
      />
    </template>

    <!-- Step 3: Confirmation -->
    <template #step-3>
      <p>
        {{ labels && labels.confirmQuestion ? labels.confirmQuestion : $t('modals.importExport.import.confirmQuestion', { table: confirmTableLabel }) }}
      </p>
      <ul>
        <li v-for="item in selectedItems" :key="item._idx">
          <strong>{{ item._label }}</strong>
          <span v-if="item._childCount !== undefined">
            {{ $t('modals.importExport.import.childRecords', { count: item._childCount }) }}
          </span>
        </li>
      </ul>
    </template>
  </StepperModal>
</template>

<script>
import StepperModal from "@/basic/modal/StepperModal.vue";
import BasicTable from "@/basic/Table.vue";
import { resolveApiMessage } from "@/assets/utils";
import { importColumns, importRows } from "@/basic/modal/importRows.js";

/**
 * Import Format Modal Component
 *
 * Generic stepper modal for importing data from JSON or YAML files.
 * Supports two modes:
 * - Table mode (table set via open()): handles socket emit internally
 * - Emit mode (no table): emits @itemsSelected with parsed data for parent to handle
 *
 * The modal owns the chosen file, its parsed content and the selection, so going back to the file step shows the
 * chosen file again (the stepper recreates its step content) and nothing has to be chosen twice; choosing another
 * file replaces all three, choosing the same file again keeps the selection, and closing the modal clears them.
 * Optional `labels` ({stepTitle, selectPrompt (with "{file}"), confirmQuestion}, already translated) give the
 * selection and confirmation steps the words of the importing page (e.g. "assessments" instead of "items");
 * optional `extensions` limits the accepted files (e.g. [".json"]). Without them nothing changes.
 *
 * @author Karim Ouf
 */
import ImportFilePicker from './ImportFilePicker.vue';

export default {
  name: "ImportFormatModal",
  components: { StepperModal, BasicTable, ImportFilePicker },
  props: {
    title: {type: String, default: null},
    columns: {type: Array, default: null},
    /** Translated texts of the importing page: {stepTitle, selectPrompt (may contain "{file}"), confirmQuestion} */
    labels: {type: Object, default: null},
    /** Accepted file extensions with the dot (e.g. [".json"]); null: every supported import format */
    extensions: {type: Array, default: null},
  },
  emits: ["itemsSelected"],
  data() {
    return {
      table: null,
      childTable: null,
      overrides: {},
      socketOptions: {},
      selectedFile: null,
      parsedData: null,
      selectedItems: [],
    };
  },
  computed: {
    modalTitle() {
      return this.title || this.$t('modals.importExport.import.defaultTitle');
    },
    userId() {
      return this.$store.getters["auth/getUserId"];
    },

    itemLabel() {
      return this.table
        ? this.humanizeTableName(this.table)
        : this.$t('modals.importExport.import.steps.genericItem');
    },
    confirmTableLabel() {
      return this.table
        ? this.humanizeTableName(this.table)
        : this.$t('modals.importExport.import.genericItems');
    },
    steps() {
      return [
        { title: this.$t('modals.importExport.import.steps.fileSelection') },
        {
          title: this.labels?.stepTitle || this.$t('modals.importExport.import.steps.itemSelection', {
            item: this.itemLabel,
          }),
        },
        { title: this.$t('modals.importExport.import.steps.confirmation') },
      ];
    },
    stepValid() {
      return [
        !!this.parsedData,
        this.selectedItems.length > 0,
        true,
      ];
    },
    /** The selection prompt around the file name: text before "{file}", then text after it */
    selectPromptParts() {
      const prompt = this.labels?.selectPrompt || `${this.$t('modals.importExport.import.selectItemsPrefix')} {file}:`;
      return prompt.split("{file}");
    },
    displayColumns() {
      return this.columns || importColumns(this.parsedData, this.childTable);
    },
    displayData() {
      return importRows(this.parsedData, this.childTable,
        (index) => this.$t('modals.importExport.import.fallbackItemLabel', { index }));
    },
    tableOptions() {
      return {
        striped: true,
        hover: true,
        selectableRows: true,
        scrollY: true,
        search: true,
      };
    },
  },
  methods: {
    /** Another file replaces the parsed content and the selection; the same file again keeps both. */
    fileSelected(file) {
      const same = file && this.selectedFile && this.parsedData
        && ["name", "size", "lastModified"].every((key) => file[key] === this.selectedFile[key]);
      this.selectedFile = file;
      if (!same) {
        this.parsedData = null;
        this.selectedItems = [];
      }
    },
    fileParsed(data) {
      // the same content again (same file chosen twice) keeps the selection
      if (this.parsedData && JSON.stringify(data) === JSON.stringify(this.parsedData)) return;
      this.parsedData = data;
      this.selectedItems = this.displayData.slice();
    },
    /**
     * Turns an internal table id (snake_case) into display text for toasts and step titles.
     * e.g. "tag_set" → "Tag Set"
     */
    humanizeTableName(table) {
      return table.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
    },
    /**
     * Opens the import modal.
     * @param {string|null} table                       - Table to import into. If null, emits @itemsSelected instead of writing to socket.
     * @param {string|null} childTable                  - Optional child table for nested records (e.g. "workflow_step").
     * @param {object}      [options={}]                - Optional configuration.
     * @param {object}      [options.overrides={}]      - Fields merged into each imported item, overriding values from the file.
     * @param {object}      [options.socket={}]         - Custom socket options (defaults to appDataUpdate with standard payload).
     * @param {string}      [options.socket.name]       - Custom socket event name instead of "appDataUpdate". Nested child records go on the item payload.
     * @param {string}      [options.socket.dataKey]    - Key under which item data is nested in the payload. If omitted, item data is spread directly into the top-level payload.
     * @param {object}      [options.socket.extra={}]   - Extra top-level fields merged into the socket payload.
     */
    open(table = null, childTable = null, { overrides = {}, socket = {} } = {}) {
      this.table = table;
      this.childTable = childTable;
      this.overrides = overrides;
      this.socketOptions = socket;
      this.reset();
      this.$refs.stepper.open();
    },
    close() {
      this.$refs.stepper.close();
    },
    reset() {
      this.selectedFile = null;
      this.parsedData = null;
      this.selectedItems = [];
      this.$refs.filePicker?.reset();
    },

    socketEmit(event, data) {
      return new Promise((resolve) => {
        this.$socket.emit(event, data, (r) => resolve(r));
      });
    },
    async importItems() {
      if (!this.parsedData || this.selectedItems.length === 0) return;

      // Emit-only mode: no table set, delegate to parent
      if (!this.table) {
        this.$emit(
          "itemsSelected",
          this.selectedItems.map((row) => this.parsedData[row._idx])
        );
        this.close();
        return;
      }

      this.$refs.stepper.setWaiting(true);

      const attributesToDelete = [
        "draft", "anonymous", "createdAt", "updatedAt",
        "deleted", "deletedAt", "userId",
      ];
      const tableCamel = this.table.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
      const childTableCamel = this.childTable
        ? this.childTable.replace(/_([a-z])/g, (_, c) => c.toUpperCase())
        : null;

      let importedCount = 0;
      const displayTable = this.humanizeTableName(this.table);

      for (const selectedRow of this.selectedItems) {
        const item = this.parsedData[selectedRow._idx];
        const children = this.childTable ? (item[this.childTable] || []) : [];
        const itemData = Object.fromEntries(
          Object.entries(item).filter(
            ([key]) => !attributesToDelete.includes(key) && key !== this.childTable
          )
        );
        let result;
        if (this.socketOptions.name) {
          const dataKey = this.socketOptions.dataKey;
          const extra = this.socketOptions.extra || {};
          const itemPayload = { ...itemData, ...this.overrides, userId: this.userId };
          if (this.childTable && children.length > 0) {
            itemPayload[this.childTable] = children.map((child) =>
              Object.fromEntries(
                Object.entries(child).filter(([key]) => !attributesToDelete.includes(key))
              )
            );
          }
          result = await this.socketEmit(this.socketOptions.name, dataKey
            ? { ...extra, [dataKey]: itemPayload }
            : { ...extra, ...itemPayload }
          );
        } else {
          result = await this.socketEmit("appDataUpdate", {
            table: this.table,
            data: { ...itemData, ...this.overrides, userId: this.userId },
          });
        }

        if (result.success) {
          importedCount++;

          if (this.childTable && children.length > 0 && !this.socketOptions.name) {
            const parentId = result.data?.id ?? result.data;
            const fkField = `${tableCamel}Id`;
            const previousField = `${childTableCamel}Previous`;
            let previousId = null;

            for (const child of children) {
              const childData = Object.fromEntries(
                Object.entries(child).filter(([key]) => !attributesToDelete.includes(key))
              );
              const childResult = await this.socketEmit("appDataUpdate", {
                table: this.childTable,
                data: { ...childData, [fkField]: parentId, [previousField]: previousId },
              });
              if (childResult.success) {
                previousId = childResult.data?.id ?? childResult.data;
              } else {
                this.eventBus.emit("toast", {
                  title: this.$t('modals.importExport.import.errors.importError'),
                  message: this.$t('modals.importExport.import.errors.importChildFailed', {
                    message: resolveApiMessage(childResult),
                  }),
                  variant: "danger",
                });
              }
            }
          }
        } else {
          this.eventBus.emit("toast", {
            title: this.$t('modals.importExport.import.errors.importError'),
            message: this.$t('modals.importExport.import.errors.importItemFailed', {
              name: itemData.name || itemData.id,
              message: resolveApiMessage(result),
            }),
            variant: "danger",
          });
        }
      }

      this.$refs.stepper.setWaiting(false);
      if (importedCount > 0) {
        const successKey = importedCount === 1
          ? 'modals.importExport.import.success.single'
          : 'modals.importExport.import.success.multiple';
        this.eventBus.emit("toast", {
          title: this.$t('modals.importExport.import.success.title'),
          message: this.$t(successKey, {
            count: importedCount,
            table: displayTable,
          }),
          variant: "success",
        });
      }
      this.close();
    },
  },
};
</script>

<style scoped>
.form-field {
  display: flex;
  align-items: center;
  margin: 15px 0;
}

.form-field .form-label {
  flex-shrink: 0;
  margin-bottom: 0;
  margin-right: 0.5rem;
  min-width: 160px;
}
</style>
