<template>
  <!-- Error state when document not found or deleted -->
  <StudyErrorPage v-if="documentError" :error="documentError"/>

  <Loader
    v-else-if="documentId === 0"
    :loading="true"
    class="pageLoader"
  />
  <span v-else>
    <!-- Who else has this document open (also a published one) -->
    <PresenceBadge
      kind="document"
      :target-id="documentId"
    />
    <Editor v-if="document.type === 1 || document.type === 2" ref="editor" :document-id="documentId"/>
    <Annotator v-else ref="annotator" :document-id="documentId"/>
  </span>
</template>

<script>
/**
 * Standard document view without sessions, studies or reviews
 *
 * Loads a document, allows the user to annotate the document. The annotations are not associated with a study or
 * session. The users may simply share the link to this view after publication, to allow other users to
 * collaboratively work on a paper.
 *
 * @author: Dennis Zyska, Nils Dycke
 */

import Annotator from "./annotator/Annotator.vue";
import Loader from "@/basic/Loading.vue";
import Editor from "@/components/editor/Editor.vue"
import { resolveApiMessage } from "@/assets/utils";
import StudyErrorPage from "@/components/study/StudyErrorPage.vue";
import PresenceBadge from "@/components/common/PresenceBadge.vue";

export default {
  name: "DocumentRoute",
  components: {Annotator, Loader, Editor, StudyErrorPage, PresenceBadge},
  props: {
    'documentHash': {
      type: String,
      required: true
    },
  },
  data() {
    return {
      documentId: 0,
      documentError: null,
    }
  },
  computed: {
    document() {
      return this.$store.getters["table/document/getByHash"](this.documentHash);
    },
  },
  watch: {
    document(newVal) {
      if (newVal) {
        this.documentId = newVal.id;
      } else {
        this.documentId = 0
      }
    },
  },
  mounted() {
    this.$socket.emit("documentGetByHash", {documentHash: this.documentHash}, (res) => {
      if (!res.success) {
        this.documentId = res.documentId;
        this.setDocumentError(res.message, res.code);
      }
    });
  },
  methods: {
    /**
     * Set document error state with user-friendly title and message
     */
    setDocumentError(message, errorCode) {
      const titleMap = {
        'DOCUMENT_NOT_FOUND': this.$t('components.documentRoute.errors.documentNotFoundTitle'),
        'ACCESS_DENIED': this.$t('components.documentRoute.errors.accessDeniedTitle'),
        'FILE_MISSING': this.$t('components.documentRoute.errors.fileMissingTitle'),
      };

      // Use predefined message if error code exists
      this.documentError = {
        title: titleMap[errorCode] || this.$t('components.documentRoute.errors.documentErrorTitle'),
        message: message ? resolveApiMessage({ success: false, message }) : this.$t('components.documentRoute.errors.unexpectedError')
      };

      // Also emit toast for immediate feedback
      this.eventBus.emit('toast', {
        title: this.documentError.title,
        message: this.documentError.message,
        variant: "danger"
      });
    },
  }
}
</script>

<style scoped>
.pageLoader {
  position: absolute;
  top: 25%;
  left: 50%;
  transform: translate(-50%, -50%)
}
</style>
