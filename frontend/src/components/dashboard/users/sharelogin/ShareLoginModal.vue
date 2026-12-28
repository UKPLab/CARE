<template>
  <StepperModal
    ref="stepper"
    :steps="steps"
    :validation="stepValid"
    :submit-text="result ? $t('common.close') : $t('users.shareLogin.confirmSend')"
    size="xl"
    show-close
    @submit="submit"
    @step-change="onStepChange"
  >
    <template #title>
      <span>{{ $t('users.shareLogin.title') }}</span>
    </template>
    <template #step="{ step }">
      <ShareLoginUsersStep
        v-if="step.key === 'users'"
        v-model="selectedUsers"
        v-model:method="method"
      />
      <template v-else-if="step.key === 'options'">
        <MoodleOptionsStep
          v-if="method === 'moodle'"
          v-model:moodle-options="moodleOptions"
          v-model:mode="mode"
          v-model:expiry="expiry"
          v-model:assignments="moodleAssignments"
          :auto-load-assignments="autoLoadAssignments"
        />
        <p
          v-else-if="!mailEnabled"
          class="text-danger"
        >
          {{ $t('users.shareLogin.mailDisabled') }}
        </p>
        <ShareModeOptions
          v-else
          v-model:mode="mode"
          v-model:expiry="expiry"
        />
      </template>
      <ShareLoginConfirmStep
        v-else-if="step.key === 'confirm'"
        :method="method"
        :users="selectedUsers"
        :mode="mode"
        :expiry="expiry"
        :moodle-options="moodleOptions"
        :result="result"
      />
    </template>
  </StepperModal>
</template>

<script>
import StepperModal from "@/basic/modal/StepperModal.vue";
import ShareLoginUsersStep from "./ShareLoginUsersStep.vue";
import MoodleOptionsStep from "./MoodleOptionsStep.vue";
import ShareModeOptions from "./ShareModeOptions.vue";
import ShareLoginConfirmStep from "./ShareLoginConfirmStep.vue";
import { resolveApiMessage } from "@/assets/utils";
import { DEFAULT_LINK_EXPIRY, isValidLinkExpiry, linkExpiryPayload } from "./linkValidity.js";

/**
 * Share login details with users in three steps: pick the method and users, set the options,
 * then confirm. Sending happens on confirm; the last step then reports who could not be reached.
 *
 * @author: Mélissa Loew
 */
export default {
  name: "ShareLoginModal",
  components: { StepperModal, ShareLoginUsersStep, MoodleOptionsStep, ShareModeOptions, ShareLoginConfirmStep },
  data() {
    return {
      method: "moodle",
      selectedUsers: [],
      moodleOptions: {},
      // Assignments loaded with "Refresh" ([id, title, maxGrade]); the chosen one must be among them
      moodleAssignments: [],
      // Set when opened from the Moodle import: load the course's assignments without a Refresh click
      autoLoadAssignments: false,
      mode: "password",
      expiry: { ...DEFAULT_LINK_EXPIRY },
      sending: false,
      result: null,
    };
  },
  computed: {
    steps() {
      return [
        { key: "users", title: this.$t('users.shareLogin.selectUsers') },
        { key: "options", title: this.$t('users.shareLogin.options') },
        { key: "confirm", title: this.$t('users.shareLogin.confirm') },
      ];
    },
    mailEnabled() {
      return this.$store.getters["settings/getValue"]("system.mailService.enabled") === "true";
    },
    optionsValid() {
      const modeValid = this.mode === "password" || isValidLinkExpiry(this.expiry);
      if (this.method === "email") {
        return this.mailEnabled && modeValid;
      }
      const { courseID, assignmentID, apiUrl, apiKey } = this.moodleOptions;
      const hasAssignment = this.moodleAssignments.some(([id]) => Number(id) === Number(assignmentID));
      return modeValid && hasAssignment && [courseID, apiUrl, apiKey].every((value) => String(value ?? "").trim() !== "");
    },
    stepValid() {
      return [this.selectedUsers.length > 0, this.optionsValid, !this.sending];
    },
  },
  methods: {
    open() {
      Object.assign(this.$data, this.$options.data.call(this));
      this.$refs.stepper.open();
    },
    /**
     * Open on step 2 (Moodle options) for users just imported from Moodle, with the Moodle details
     * used for the import filled in.
     *
     * @param {Object} data
     * @param {Object[]} data.users Imported users (with id, firstName, lastName, userName, extId)
     * @param {Object} data.moodleOptions courseID, apiKey and apiUrl from the import
     */
    openForMoodleImport({ users, moodleOptions }) {
      Object.assign(this.$data, this.$options.data.call(this));
      this.method = "moodle";
      this.selectedUsers = users;
      this.moodleOptions = moodleOptions;
      this.autoLoadAssignments = true;
      this.$refs.stepper.open(1);
    },
    onStepChange() {
      // Going back to change something means the next confirm is a new send
      this.result = null;
    },
    submit() {
      if (this.result) {
        this.$refs.stepper.close();
        return;
      }
      const payload = {
        userIds: this.selectedUsers.map((user) => user.id),
        mode: this.mode,
        ...(this.mode === "link" ? linkExpiryPayload(this.expiry) : {}),
      };
      const event = this.method === "email" ? "userSendPasswordMail" : "userShareLoginMoodle";
      if (this.method === "moodle") {
        payload.options = this.moodleOptions;
      }

      this.sending = true;
      this.$refs.stepper.setWaiting(true);
      this.$socket.emit(event, payload, (res) => {
        this.sending = false;
        this.$refs.stepper.setWaiting(false);
        if (res.success) {
          this.result = res.data;
        } else {
          this.eventBus.emit("toast", {
            title: this.$t('users.shareLogin.sendFailed'),
            message: resolveApiMessage(res),
            variant: "danger",
          });
        }
      });
    },
  },
};
</script>
