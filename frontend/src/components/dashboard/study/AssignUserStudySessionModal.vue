<template>
  <StepperModal
      ref="assignUserStepper"
      :steps="steps"
      :validation="stepValid"
      size="xl"
      @step-change="onStepChange"
      @hide="reset"
      @submit="assignUsers">
    <template #title>
      <h5 class="modal-title">{{ $t('studies.assignUserSession.title') }}</h5>
    </template>
    <template v-if="!studySession" #error>
      <p class="text-center text-danger">{{ $t('studies.assignUserSession.noSessionSelected') }}</p>
      <p class="text-center">{{ $t('studies.assignUserSession.selectSessionToProceed') }}</p>
    </template>
    <template #step-1>
      <h6 class="text-secondary mb-3">{{ $t('studies.assignUserSession.selectUsers') }}</h6>
      <p class="text-muted">{{ $t('studies.assignUserSession.selectUsersDescription') }}</p>
      <!-- Users come page by page from the server (queryTable on user), not from Vuex. -->
      <BackendTable
          v-if="studySession"
          ref="userTable"
          table="user"
          :columns="userTableColumns"
          :query-filter-schema="userFilterSchema"
          :query-search-columns="userSearchColumns"
          :enrich-row="enrichUserRow"
          :options="userTableOptions"
          :max-table-height="'50vh'"
          @selection-change="onSelectionChange"
      />
    </template>
    <template #step-2>
      <p>
        {{ $t('studies.assignUserSession.confirmCopy') }}
      </p>
      <div class="container">
        <div class="row mb-2">
          <div class="col-3"><strong>{{ $t('studies.assignUserSession.studySessionId') }}</strong></div>
          <div class="col-9">{{ studySession?.id }}</div>
        </div>
        <div class="row mb-2">
          <div class="col-3"><strong>{{ $t('studies.assignUserSession.originalUser') }}</strong></div>
          <div class="col-9">{{ originalUserName }}</div>
        </div>
        <div class="row mb-2">
          <div class="col-3"><strong>{{ $t('studies.assignUserSession.selectedUsers') }}</strong></div>
          <div class="col-9">{{ selection.count }}</div>
        </div>
      </div>
      <!-- Names of the ticked rows; "select all" has no rows on the client, the count says it. -->
      <template v-if="selection.rows.length > 0">
        <h6 class="text-secondary mt-3">{{ $t('studies.assignUserSession.usersAssignedToCopy') }}</h6>
        <ul class="list-group">
          <li
              v-for="user in selection.rows"
              :key="user.id"
              class="list-group-item">
            {{ user.firstName }} {{ user.lastName }}
            <span class="text-muted">({{ user.userName }})</span>
          </li>
        </ul>
      </template>
    </template>
  </StepperModal>
</template>

<script>
import BackendTable from "@/basic/BackendTable.vue";
import StepperModal from "@/basic/modal/StepperModal.vue";
import { resolveApiMessage } from "@/assets/utils";
import { NUMERIC_OPERATORS } from "@/basic/table/searchTokens.js";
import {
  applySavedSelection,
  cloneSelection,
  emptySelection,
  selectionRestoreInfo,
} from "@/basic/table/emptySelection.js";

/**
 * Modal for assigning users to a study session using a stepper
 *
 * Users are picked in a server-paged user table (queryTable on user); no user list is loaded into
 * Vuex. The selection (select-all included) is resolved again on the server
 * (studySessionCopy → resolveUserSelectionIds), within the users the caller may list.
 *
 * @author: Karim Ouf
 */
export default {
  name: "AssignUserStudySessionModal",
  components: {StepperModal, BackendTable},
  data() {
    return {
      studySession: null,
      // Snapshot of the table selection: the stepper unmounts step 1 on the confirmation step.
      selection: emptySelection(),
      userTableOptions: {
        striped: true,
        hover: true,
        bordered: false,
        borderless: false,
        small: false,
        selectableRows: true,
        pagination: {
          serverSide: true,
          itemsPerPage: 10,
          total: 0,
        },
        search: true,
        sort: {column: "id", order: "ASC"},
      },
    };
  },
  computed: {
    steps() {
      return [
        { title: this.$t('studies.assignUserSession.steps.userSelection') },
        { title: this.$t('studies.assignUserSession.steps.confirmation') },
      ];
    },
    stepValid() {
      return [
        this.selection.count > 0,
        true,
      ];
    },
    canReadPrivateInformation() {
      return this.$store.getters["auth/checkRight"]("frontend.dashboard.studies.view.userPrivateInfo");
    },
    /** Owner of the session, from the session row (study_session injects), not from Vuex. */
    originalUserName() {
      const session = this.studySession;
      if (!session?.userId) return this.$t('common.unknown');
      const name = [session.firstName, session.lastName].filter(Boolean).join(" ");
      const userName = session.userName;
      if (!name && !userName) return this.$t('common.unknown');
      return userName ? `${name} (${userName})`.trim() : name;
    },
    userTableColumns() {
      return [
        { name: this.$t('common.id'), key: "id" },
        { name: this.$t('users.columns.userName'), key: "userName" },
        { name: this.$t('users.columns.firstName'), key: "firstName", sortable: true },
        { name: this.$t('users.columns.lastName'), key: "lastName", sortable: true },
        { name: this.$t('users.columns.roles'), key: "rolesNames" },
      ];
    },
    /** Filter chips; mirrors user.getQueryTableFilterColumns (the server drops other keys). */
    userFilterSchema() {
      const schema = {
        id: {label: this.$t('common.id'), type: "numeric", operators: NUMERIC_OPERATORS},
        userName: {label: this.$t('users.columns.userName'), type: "text"},
      };
      if (this.canReadPrivateInformation) {
        schema.firstName = {label: this.$t('users.columns.firstName'), type: "text"};
        schema.lastName = {label: this.$t('users.columns.lastName'), type: "text"};
      }
      // A user's roles in one cell: `is not` excludes users with that role.
      schema.rolesNames = {label: this.$t('users.columns.roles'), type: "text", list: true};
      return schema;
    },
    userSearchColumns() {
      const columns = ["id", "userName"];
      if (this.canReadPrivateInformation) {
        columns.push("firstName", "lastName");
      }
      columns.push("rolesNames");
      return columns;
    },
  },
  methods: {
    open(studySession) {
      this.reset();
      this.studySession = studySession;
      this.$refs.assignUserStepper.open();
    },
    close() {
      this.$refs.assignUserStepper.close();
    },
    reset() {
      this.selection = emptySelection();
      this.studySession = null;
    },
    /**
     * Display cells of a user row; missing names read as before ("unknown" / "n/a").
     * @param {Object} row user row
     * @returns {Object}
     */
    enrichUserRow(row) {
      return {
        ...row,
        userName: row.userName || this.$t('common.na'),
        firstName: row.firstName || this.$t('common.unknown'),
        lastName: row.lastName || this.$t('common.unknown'),
        rolesNames: row.rolesNames || "",
      };
    },
    onSelectionChange() {
      this.selection = cloneSelection(this.$refs.userTable?.getSelection());
    },
    /** Back on step 1: put the search and the ticks back into the remounted table. */
    onStepChange(step) {
      if (step !== 0) return;
      const saved = this.selection;
      const restore = selectionRestoreInfo(saved);
      if (!restore) return;
      this.$nextTick(() => applySavedSelection(this.$refs.userTable, saved, restore));
    },
    assignUsers() {
      this.$refs.assignUserStepper.setWaiting(true);
      const {allMatching, excludeIds, ids, filter, query, scope, count} = this.selection;

      this.$socket.emit("studySessionCopy", {
        studySession: {id: this.studySession.id},
        selection: {allMatching, excludeIds, ids, filter, query, scope},
      }, (res) => {
        this.$refs.assignUserStepper.setWaiting(false);
        if (res.success) {
          this.close();
          this.eventBus.emit("toast", {
            title: this.$t('studies.assignUserSession.toasts.copiedTitle'),
            message: this.$t('studies.assignUserSession.toasts.copiedMessage', {
              count: Array.isArray(res.data) ? res.data.length : count,
            }),
            variant: "success",
          });
        } else {
          this.eventBus.emit("toast", {
            title: this.$t('studies.assignUserSession.toasts.copyFailed'),
            message: resolveApiMessage(res),
            variant: "danger",
          });
        }
      });
    },
  },
};
</script>

<style scoped>
.list-group-item {
  cursor: default;
}
</style>
