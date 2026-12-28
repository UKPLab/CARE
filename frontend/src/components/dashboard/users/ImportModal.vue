<template>
  <StepperModal
    ref="importStepper"
    :steps="steps"
    :validation="stepValid"
    :submit-text="$t('common.close')"
    @submit="$refs.importStepper.close()"
    @step-change="handleStepChange"
  >
    <template #title>
      <span>{{$t('dashboard.users.bulkImportUsers')}}</span>
    </template>
    <template #step="{ step }">
      <ImportSourceStep
        v-if="step.key === 'source'"
        ref="importSourceStep"
        v-model="moodleOptions"
        :file="file"
        :import-type="importType"
        @update:file="file = $event"
        @users-loaded="handleUsersLoaded"
        @clear="clearImportedUsers"
      />

      <ImportPreviewStep
        v-if="step.key === 'preview'"
        v-model="selectedUsers"
        :users="users"
      />

      <RoleMappingStep
        v-if="step.key === 'roleMapping'"
        v-model="roleMappings"
        :users="selectedUsers"
        :system-roles="systemRoles"
        :source-label="importSourceLabel"
      />

      <ImportConfirmStep
        v-if="step.key === 'confirm'"
        :new-count="userCount.new"
        :duplicate-count="userCount.duplicate"
      />

      <ImportResultStep
        v-if="step.key === 'result'"
        v-model:moodle-options="moodleOptions"
        :import-type="importType"
        :updated-user-count="updatedUserCount"
        :created-errors="createdErrors"
        @upload-to-moodle="uploadToMoodle"
        @download-csv="downloadFileAsCSV"
      />
    </template>
  </StepperModal>
</template>

<script>
import StepperModal from "@/basic/modal/StepperModal.vue";
import { downloadObjectsAs, resolveApiMessage } from "@/assets/utils.js";
import ImportConfirmStep from "@/components/dashboard/users/ImportConfirmStep.vue";
import ImportPreviewStep from "@/components/dashboard/users/ImportPreviewStep.vue";
import ImportResultStep from "@/components/dashboard/users/ImportResultStep.vue";
import ImportSourceStep from "@/components/dashboard/users/ImportSourceStep.vue";
import RoleMappingStep from "@/components/dashboard/users/RoleMappingStep.vue";
import { buildInitialRoleMappings, formatRoleList, getRoleRows, normalizeImportUsers } from "@/components/dashboard/users/roleMapping.js";

/**
 * Modal for bulk creating users through csv file and Moodle API
 * @author: Linyin Huang, Dennis Zyska
 */
export default {
  name: "ImportModal",
  components: {
    ImportConfirmStep,
    ImportPreviewStep,
    ImportResultStep,
    ImportSourceStep,
    RoleMappingStep,
    StepperModal,
  },
  emits: ["updateUser"],
  data() {
    return {
      importType: "csv",
      file: {
        state: 0,
        name: "",
        size: 0,
        errors: [],
      },
      moodleOptions: {},
      users: [],
      selectedUsers: [],
      // sourceKey the previewed users were loaded from, null while they still have to be loaded
      loadedSource: null,
      updatedUserCount: null,
      createdUsers: [],
      createdErrors: [],
      roleMappings: {},
    };
  },
  computed: {
    systemRoles() {
      return this.$store.getters["admin/getSystemRoles"] || [];
    },
    importSourceLabel() {
      return this.importType === "csv" ? "CSV" : "Moodle";
    },
    /**
     * Identifies the import source, to notice changed Moodle options. A new CSV file resets loadedSource instead.
     * @returns {string}
     */
    sourceKey() {
      const { courseID, apiUrl, apiKey } = this.moodleOptions;
      return this.importType === "csv" ? "csv" : JSON.stringify([courseID, apiUrl, apiKey].map(String));
    },
    roleRows() {
      return getRoleRows(this.selectedUsers);
    },
    careRoleMap() {
      return Object.fromEntries(
        Object.entries(this.roleMappings).filter(([, careRole]) => careRole)
      );
    },
    userCount() {
      return {
        new: this.selectedUsers.filter((u) => !u.exists).length,
        duplicate: this.selectedUsers.filter((u) => u.exists).length,
      };
    },
    steps() {
      const sourceStep = this.importType === "csv" ? { key: "source", title: this.$t('common.upload') } : { key: "source", title: this.$t('dashboard.users.moodle') };
      return [
        sourceStep,
        { key: "preview", title: this.$t('dashboard.users.preview') },
        { key: "roleMapping", title: this.$t("dashboard.users.roleMappingStep") },
        { key: "confirm", title: this.$t('common.confirm') },
        { key: "result", title: this.$t('dashboard.users.result') },
      ];
    },
    stepValid() {
      const sourceIsValid = this.importType === "csv"
        ? this.file.name !== "" && this.file.errors.length < 1
        : this.hasRequiredMoodleOptions(this.moodleOptions);
      const hasRoleMappings = this.roleRows.every((role) => Object.prototype.hasOwnProperty.call(this.roleMappings, role.raw));
      return [sourceIsValid, this.selectedUsers.length > 0, hasRoleMappings, true, true];
    },
  },
  methods: {
    hasRequiredMoodleOptions({ courseID, apiUrl, apiKey } = {}) {
      return [courseID, apiUrl, apiKey].every((value) => String(value ?? "").trim() !== "");
    },
    downloadFileAsCSV() {
      const filename = `users_${Date.now()}`;
      const users = this.createdUsers.map((user) => ({
        extId: user.extId,
        firstName: user.firstName,
        lastName: user.lastName,
        userName: user.userName,
        email: user.email,
        roles: formatRoleList(user.roles),
        password: user.initialPassword || "",
      }));
      downloadObjectsAs(users, filename, "csv");
    },
    uploadToMoodle() {
      const users = this.createdUsers.map(({ extId, userName, initialPassword }) => ({ extId, userName, password: initialPassword }));
      this.$socket.emit("userPublishMoodle", { options: this.moodleOptions, users }, (res) => {
        if (res.success) {
          this.eventBus.emit("toast", {
            title: this.$t('dashboard.users.uploadingCompleted'),
            message: this.$t('dashboard.users.uploadingCompletedMessage'),
            variant: "success",
          });
        } else {
          this.eventBus.emit("toast", {
            title: this.$t('errors.documents.uploadingFailed'),
            message: resolveApiMessage(res),
            type: "error",
          });
        }
      });
    },
    open(type) {
      this.importType = type;
      this.resetModal();
      this.$refs.importStepper.open();
    },
    resetModal() {
      this.file = {
        state: 0,
        name: "",
        size: 0,
        errors: [],
      };
      this.users = [];
      this.selectedUsers = [];
      this.loadedSource = null;
      this.roleMappings = {};
      if (this.updatedUserCount) {
        this.updatedUserCount = null;
        this.createdUsers = [];
        this.createdErrors = [];
      }
      if (this.importType === "moodle") {
        this.eventBus.emit("resetFormField");
      }
    },
    /**
     * Takes over the users of a new file or Moodle course, dropping the previous users and selection.
     * @param {Object[]} users Users as read from the source
     */
    handleUsersLoaded(users) {
      this.users = normalizeImportUsers(users);
      this.selectedUsers = [];
      this.loadedSource = null;
      this.roleMappings = buildInitialRoleMappings(this.users, this.roleMappings);
    },
    clearImportedUsers() {
      this.users = [];
      this.selectedUsers = [];
      this.roleMappings = {};
    },
    /**
     * Runs what the entered step needs. The users are only loaded if the source changed,
     * so going back to the preview keeps the selection.
     * @param {number} step Index of the entered step
     */
    handleStepChange(step) {
      const stepKey = this.steps[step]?.key;
      switch (stepKey) {
        case "preview":
          if (this.loadedSource !== this.sourceKey) {
            this.prepareUserImport();
          } else {
            this.$refs.importStepper?.setWaiting(false);
          }
          break;
        case "roleMapping":
        case "confirm":
          this.$refs.importStepper?.setWaiting(false);
          break;
        case "result":
          this.executeUserImport();
          break;
      }
    },
    /**
     * Loads the users for the preview: from Moodle, or for a CSV file which of its users already exist.
     */
    prepareUserImport() {
      this.selectedUsers = [];
      if (this.importType === "moodle") {
        this.users = [];
        if (!this.hasRequiredMoodleOptions(this.moodleOptions) || (this.$refs.importSourceStep && !this.$refs.importSourceStep.validate())) return;
        this.$refs.importStepper?.setWaiting(true);
        this.$socket.emit("userMoodleUserGetAll", this.moodleOptions, (res) => {
          this.$refs.importStepper?.setWaiting(false);
          if (res.success) {
            this.handleUsersLoaded(res["data"]);
            this.loadedSource = this.sourceKey;
          } else {
            this.eventBus.emit("toast", {
              title: this.$t('errors.users.failedToGetUsersFromMoodle'),
              message: resolveApiMessage(res),
              type: "error",
            });
            this.resetModal();
          }
        });
      } else {
        this.$refs.importStepper?.setWaiting(true);
        this.checkDuplicateUsers();
      }
    },
    /**
     * Imports the selected users with the mapped roles.
     */
    executeUserImport() {
      // The import creates users, so the duplicate info of the preview is outdated afterwards
      this.loadedSource = null;
      const userData = {
        users: this.selectedUsers,
        roleMap: this.careRoleMap,
        progressId: this.$refs.importStepper.getProgressId(),
      };
      this.$refs.importStepper.startProgress();
      this.$socket.emit("userBulkCreate", userData, (res) => {
        // The dialog is gone if it was closed or the admin role was removed meanwhile; the CSV is still needed
        this.$refs.importStepper?.stopProgress();
        if (res.success) {
          const { createdUsers, errors } = res.data;
          this.createdUsers = createdUsers;
          this.createdErrors = errors;
          this.updatedUserCount = {
            new: this.createdUsers.filter((u) => !u.exists).length,
            updated: this.createdUsers.filter((u) => u.exists).length,
          };
          this.$emit("updateUser");
          this.downloadFileAsCSV();
        } else {
          this.eventBus.emit("toast", {
            title: this.$t('errors.users.failedToBulkCreateUsers'),
            message: resolveApiMessage(res),
            type: "error",
          });
        }
      });
    },
    /**
     * Marks which users of the CSV file already exist in CARE.
     */
    checkDuplicateUsers() {
      this.$socket.emit("userCheckExistsByMail", this.users, (res) => {
        this.$refs.importStepper?.setWaiting(false);
        if (res.success) {
          this.users = normalizeImportUsers(res.data);
          this.loadedSource = this.sourceKey;
        } else {
          this.eventBus.emit("toast", {
            title: this.$t('errors.users.failedToCheckDuplicateUsers'),
            message: this.$t('errors.users.failedToCheckDuplicateUsersMessage'),
            type: "error",
          });
        }
      });
    },
  },
};
</script>
