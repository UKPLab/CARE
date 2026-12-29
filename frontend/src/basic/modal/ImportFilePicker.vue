<template>
      <div class="form-field d-flex flex-column">
        <label class="form-label w-100 text-start mb-2">
          {{ $t('modals.importExport.import.selectFile', { extensions: acceptedExtensions.join(', ') }) }}
        </label>
        <div class="w-100">
          <input
            ref="fileInput"
            class="form-control"
            type="file"
            :accept="acceptString"
            @change="handleFileSelect"
          />
        </div>
      </div>
      <div v-if="shownFile" class="mt-2">
        <small class="text-muted" data-test="selected-file">
          {{ $t('modals.importExport.import.selectedFile', { file: shownFile.name }) }}
        </small>
      </div>
      <div v-if="parseError" class="mt-2 text-danger">
        <small>{{ parseError }}</small>
      </div>
</template>
<script>
import {getSupportedImportFormats} from '@/assets/utils';

/**
 * File input of the import modal: reads and parses the chosen file and reports it (`file-selected`, then `parsed`).
 *
 * The chosen file is kept by the parent and passed back as `file`, so the name stays shown when the step is shown
 * again (the stepper recreates its step content, and a browser does not allow setting a file input's value; the
 * native input itself is then empty, the text below it names the chosen file). Without `file`, the picker shows
 * what it was given last, as before. `extensions` limits the accepted formats (e.g. `[".json"]`); by default every
 * supported import format is accepted.
 */
export default {
  name:'ImportFilePicker',
  props: {
    /** File chosen before (owned by the parent; a File, or null); undefined: the picker keeps its own */
    file: {type: null, required: false, default: undefined},
    /** Accepted extensions with the dot; null: every supported import format */
    extensions: {type: Array, required: false, default: null},
  },
  emits:['file-selected','parsed'],
  data(){return {selectedFile:null,parseError:null,parseToken:0};},
  computed:{
    supportedImportFormats() {
      const formats = getSupportedImportFormats();
      return this.extensions
        ? formats.filter((f) => f.extensions.some((ext) => this.extensions.includes(ext)))
        : formats;
    },
    acceptedExtensions() {
      return this.supportedImportFormats.flatMap((f) => f.extensions)
        .filter((ext) => !this.extensions || this.extensions.includes(ext));
    },
    acceptString() {
      return this.acceptedExtensions.join(",");
    },
    shownFile() {
      return this.file === undefined ? this.selectedFile : this.file;
    },
 },
  methods:{
  reset(){this.selectedFile=null;this.parseError=null;this.parseToken++;if(this.$refs.fileInput)this.$refs.fileInput.value='';},
    handleFileSelect(event) {
      const file = event.target.files[0];
      if (!file) return;
      this.selectedFile = file;
      this.$emit('file-selected',file);
      this.parseError = null;
      this.processFile(file);
    },
    async processFile(file) {
      // only the newest file counts when another one is chosen while this one is read
      const token = ++this.parseToken;
      try {
        const content = await this.readFile(file);
        const ext = "." + file.name.toLowerCase().split(".").pop();
        const format = this.supportedImportFormats.find((f) =>
          f.extensions.includes(ext)
        );
        if (!format || !this.acceptedExtensions.includes(ext)) {
          throw new Error(this.$t('modals.importExport.import.errors.unsupportedFileType', { ext }));
        }
        let parsed = format.parse(content);
        if (parsed && !Array.isArray(parsed)) {
          parsed = [parsed];
        }
        if (token === this.parseToken) {
          this.$emit('parsed', parsed);
        }
      } catch (error) {
        if (token !== this.parseToken) return;
        console.error("Error processing file:", error);
        this.parseError = this.$t('modals.importExport.import.errors.parseFileFailed', {
          message: error.message,
        });
        this.selectedFile = null;
        if (this.$refs.fileInput) this.$refs.fileInput.value = '';
        this.$emit('file-selected',null);
      }
    },
    readFile(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => resolve(e.target.result);
        reader.onerror = () => reject(new Error(this.$t('modals.importExport.import.errors.readFileFailed')));
        reader.readAsText(file);
      });
    }
 },
};
</script>
