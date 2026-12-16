<template>
  <BasicModal
    ref="assignmentModal"
    name="add-assignment-modal"
    size="xl"
    @hide="resetModal"
  >
    <template #title>
      <span>{{$t('dashboard.study.addSingleAssignment')}}</span>
    </template>
    <template #body>
      <!-- Mounted only while open: the user table is queried page by page from the server. -->
      <BackendTable
        v-if="isOpen"
        ref="reviewerTable"
        table="user"
        :columns="reviewerTableColumns"
        :query-filter-schema="reviewerFilterSchema"
        :query-search-columns="reviewerSearchColumns"
        :options="reviewerTableOptions"
        :max-table-height="'50vh'"
        @selection-change="onSelectionChange"
      />
    </template>
    <template #footer>
      <div class="btn-group">
        <BasicButton
          :title="(selection.count === 1) ? $t('dashboard.study.addReviewer') : $t('dashboard.study.addReviewers')"
          class="btn btn-primary"
          :disabled="selection.count === 0"
          @click="addReviewers"
        />
      </div>
    </template>
  </BasicModal>
</template>

<script>
import BasicModal from "@/basic/Modal.vue";
import BasicButton from "@/basic/Button.vue";
import BackendTable from "@/basic/BackendTable.vue";
import { resolveApiMessage } from "@/assets/utils";
import { NUMERIC_OPERATORS } from "@/basic/table/searchTokens.js";
import { cloneSelection, emptySelection } from "@/basic/table/emptySelection.js";

/**
 * Modal for adding a single assignment
 *
 * Reviewers are picked in a server-paged user table (queryTable on user); no user list is loaded
 * into Vuex. The selection (select-all included) is resolved again on the server
 * (assignmentAdd → resolveUserSelectionIds), within the users the caller may list.
 *
 * @author: Dennis Zyska
 */
export default {
  name: "AddAssignmentModal",
  components: {
    BasicModal,
    BasicButton,
    BackendTable,
  },
  inject: {
    mainModal: {
      default: null
    },
  },
  emits: ["hide"],
  data() {
    return {
      isOpen: false,
      selection: emptySelection(),
      studyId: 0,
      reviewerTableOptions: {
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
    reviewerTableColumns() {
      const columns = [
        {name: this.$t('common.id'), key: "id"},
        {name: this.$t('common.userName'), key: "userName"},
      ];
      if (this.canReadPrivateInformation) {
        columns.push(
          {name: this.$t('common.firstName'), key: "firstName"},
          {name: this.$t('common.lastName'), key: "lastName"},
        );
      }

      return columns;
    },
    /** Filter chips; mirrors user.getQueryTableFilterColumns (the server drops other keys). */
    reviewerFilterSchema() {
      const schema = {
        id: {label: this.$t('common.id'), type: "numeric", operators: NUMERIC_OPERATORS},
        userName: {label: this.$t('common.userName'), type: "text"},
      };
      if (this.canReadPrivateInformation) {
        schema.firstName = {label: this.$t('common.firstName'), type: "text"};
        schema.lastName = {label: this.$t('common.lastName'), type: "text"};
      }
      return schema;
    },
    reviewerSearchColumns() {
      const columns = ["id", "userName"];
      if (this.canReadPrivateInformation) {
        columns.push("firstName", "lastName");
      }
      return columns;
    },
    canReadPrivateInformation() {
      return this.$store.getters["auth/checkRight"]("frontend.dashboard.studies.view.userPrivateInfo");
    },
  },
  methods: {
    open(id) {
      this.studyId = id;
      this.selection = emptySelection();
      this.isOpen = true;
      this.mainModal?.suspendByChild();
      this.$refs.assignmentModal.open();
    },
    resetModal() {
      this.isOpen = false;
      this.selection = emptySelection();
      this.mainModal?.resumeFromChild();
      this.$emit("hide");
    },
    onSelectionChange() {
      this.selection = cloneSelection(this.$refs.reviewerTable?.getSelection());
    },
    addReviewers() {
      this.$refs.assignmentModal.waiting = true;
      const {allMatching, excludeIds, ids, filter, query, scope} = this.selection;
      this.$socket.emit("assignmentAdd", {
        selection: {allMatching, excludeIds, ids, filter, query, scope},
        studyId: this.studyId,
      }, (res) => {
        this.$refs.assignmentModal.waiting = false;
        if (res.success) {
          this.$refs.assignmentModal.close();
          this.eventBus.emit("toast", {
            title: this.$t('dashboard.study.reviewersAdded'),
            message: this.$t('dashboard.study.reviewersAddedMessage'),
            variant: "success",
          });
        } else {
          this.eventBus.emit("toast", {
            title: this.$t('dashboard.study.failedToAddReviewers'),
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
</style>
