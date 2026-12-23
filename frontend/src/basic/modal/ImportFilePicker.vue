<template>
  <FileDropzone
    ref="fileInput"
    :accept="acceptString"
    :file-name="selectedFile ? selectedFile.name : fileName"
    @change="handleFileSelect"
  />
  <div v-if="parseError" class="mt-2 text-danger">
    <small>{{ parseError }}</small>
  </div>
</template>

<script>
import FileDropzone from "../form/FileDropzone.vue";
import { getSupportedImportFormats } from "@/assets/utils";

/**
 * File step of ImportFormatModal: reads a JSON or YAML file and emits its records as a list.
 */
export default {
  name: "ImportFilePicker",
  components: { FileDropzone },
  props: {
    // Name of the file chosen before, shown when the user comes back to this step
    fileName: {type: String, default: ""},
  },
  emits: ["file-selected", "parsed"],
  data() {
    return {
      selectedFile: null,
      parseError: null,
    };
  },
  computed: {
    supportedImportFormats() {
      return getSupportedImportFormats();
    },
    acceptedExtensions() {
      return this.supportedImportFormats.flatMap((f) => f.extensions);
    },
    acceptString() {
      return this.acceptedExtensions.join(",");
    },
  },
  methods: {
    reset() {
      this.selectedFile = null;
      this.parseError = null;
      this.$refs.fileInput?.clear();
    },
    handleFileSelect(file) {
      if (!file) return;
      this.selectedFile = file;
      this.parseError = null;
      this.$emit('file-selected', file);
      this.processFile(file);
    },
    async processFile(file) {
      try {
        const content = await this.readFile(file);
        const ext = "." + file.name.toLowerCase().split(".").pop();
        const format = this.supportedImportFormats.find((f) =>
          f.extensions.includes(ext)
        );
        if (!format) {
          throw new Error(this.$t('modals.importExport.import.errors.unsupportedFileType', { ext }));
        }
        let parsed = format.parse(content);
        if (parsed && !Array.isArray(parsed)) {
          parsed = [parsed];
        }
        this.$emit('parsed', parsed);
      } catch (error) {
        console.error("Error processing file:", error);
        this.parseError = this.$t('modals.importExport.import.errors.parseFileFailed', {
          message: error.message,
        });
        this.selectedFile = null;
        this.$emit('file-selected', null);
      }
    },
    readFile(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => resolve(e.target.result);
        reader.onerror = () => reject(new Error(this.$t('modals.importExport.import.errors.readFileFailed')));
        reader.readAsText(file);
      });
    },
  },
};
</script>
