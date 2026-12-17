<template>
  <Modal
    ref="modal"
    :props="$props"
    :remove-close="false"
    :disable-keyboard="!closeable"
    lg
    name="studyFinish"
    @hide="$emit('hide')"
  >
    <template #title>
      {{ $t('studies.finishStudy') }}
    </template>
    <template #body>
      <div v-if="finished">
        <div class="mb-3 text-center h4">
          {{ $t('studies.thankYouParticipation') }}
        </div>
        <div class="mb-3 text-center h4">
          {{ $t('studies.canCloseBrowser') }}
        </div>
      </div>
      <div v-else>
        <div class="mb-3 text-center h5">
          {{ $t('studies.thankYouJoining') }} <br>
          <br>
          {{ $t('studies.clickFinishToSubmit') }}
        </div>
        <div
          v-if="showTimeUp"
          class="text-center text-danger h6"
        >
          {{ $t('studies.timeExpired') }}
        </div>
      </div>
    </template>
    <template #footer>
      <div v-if="finished" class="btn-group">
        <BasicButton
          class="btn btn-primary"
          :text="$t('studies.backToDashboard')"
          @click="toDashboard"
        />
      </div>
      <div
        v-else
        class="btn-group"
      >
        <BasicButton
          v-if="closeable"
          class="btn btn-secondary"
          :title="$t('common.cancel')"
          data-bs-dismiss="modal"
        />
        <BasicButton
          class="btn btn-success"
          :title="$t('studies.finishStudy')"
          @click="finish"
        />
      </div>
    </template>
  </Modal>
</template>

<script>
import Modal from "@/basic/Modal.vue";
import BasicButton from "@/basic/Button.vue";

/* FinishModal.vue - modal to confirm to finish a study

Prompts the user to confirm finishing a study.

Author: Nils Dycke, Dennis Zyska
Source: -
*/
export default {
  name: "FinishModal",
  components: {Modal, BasicButton},
  props: {
    studySessionId: {
      type: Number,
      required: false,
      default: 0,
    },
    closeable: {
      type: Boolean,
      required: false,
      default: false,
    },
    showTimeUp: {
      type: Boolean,
      required: true,
    },
    finished: {
      type: Boolean,
      required: false,
      default: false,
    },
  },
  emits: ["finish", "hide"],
  data() {
    return {};
  },
  mounted() {
    if (this.finished) {
      this.$refs.modal.open();
    }
  },
  methods: {
    open() {
      this.$refs.modal.open();
    },
    close() {
      this.$refs.modal.close();
    },
    finish() {
      this.$emit("finish");
    },
    toDashboard() {
      this.close();
      this.$router.push({name: "dashboard", params: {catchAll: "home"}});
    },
  }
}
</script>

<style scoped>

</style>
