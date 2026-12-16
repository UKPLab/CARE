<template>
  <div>
  <Card :title="$t('users.title')">
    <template #headerElements>
      <UsersToolbar
          @live-sessions="openSessionDetailsModal()"
          @rights-management="openRightsManagementModal"
          @role-management="$refs.roleManagementModal.open()"
          @upload-passwords="openUploadModal"
          @import="openImportModal"
          @add-user="openUserAddModal"
      />
    </template>
    <template #body>
      <BackendTable
          ref="usersBackendTable"
          table="user"
          :columns="columns"
          :query-filter-schema="userFilterSchema"
          :query-search-columns="userSearchColumns"
          :enrich-row="enrichUserRow"
          :options="options"
          :buttons="buttons"
          :max-table-height="tableHeight"
          @action="chooseAction"
      />
    </template>
  </Card>
  <DetailsModal
      v-if="modals.details"
      ref="detailsModal"
      @hide="modals.details = false"
  />
  <RightsModal v-if="modals.rights" ref="rightsModal" @hide="modals.rights = false"/>
  <RightsManagementModal
    v-if="modals.rightsManagement"
    ref="rightsManagementModal"
    @hide="modals.rightsManagement = false"
  />
  <RoleManagementModal
    ref="roleManagementModal"
  />
  <PasswordModal ref="passwordModal" />
  <ImportModal
      v-if="modals.import"
      ref="importModal"
      @hide="modals.import = false"
  />
  <UploadModal v-if="modals.upload" ref="uploadModal" @hide="modals.upload = false"/>
  <UserAddModal
      v-if="modals.userAdd"
      ref="userAddModal"
      @hide="modals.userAdd = false"
  />
  <ConfirmModal v-if="modals.confirm" ref="confirmModal" @hide="modals.confirm = false"/>

  <ActiveSessionsModal
    v-if="modals.activeSessions"
    ref="activeSessionsModal"
    :stats="monitorStats"
    @hide="modals.activeSessions = false"
  />
  </div>
</template>

<script>
import UsersToolbar from "./users/UsersToolbar.vue";
import DetailsModal from "./users/DetailsModal.vue";
import RightsModal from "./users/RightsModal.vue";
import RightsManagementModal from "./users/RightsManagementModal.vue";
import RoleManagementModal from "./users/RoleManagementModal.vue";
import ImportModal from "./users/ImportModal.vue";
import UploadModal from "./users/UploadModal.vue";
import UserAddModal from "./users/UserCreateModal.vue";
import ConfirmModal from "@/basic/modal/ConfirmModal.vue";
import PasswordModal from "@/basic/modal/PasswordModal.vue";
import {formatLocalizedDate, resolveApiMessage} from "@/assets/utils";
import ActiveSessionsModal from "./users/ActiveSessionsModal.vue";
import Card from "@/basic/dashboard/card/Card.vue";
import BackendTable from "@/basic/BackendTable.vue";
import { DEFAULT_DASHBOARD_TABLE_OPTIONS, DASHBOARD_TABLE_HEIGHT } from "@/basic/dashboard/constants.js";
import { NUMERIC_OPERATORS } from "@/basic/table/searchTokens.js";
import { dashboardRowAction, dashboardRowButton } from "@/basic/dashboard/actions.js";

/**
 * Display user list by users' role
 *
 * Users come page by page from the server (queryTable on user); nothing is loaded into Vuex.
 * Created, edited and deleted users arrive as user deltas. "Active" is whether the user has an
 * open session: the dot follows the live monitor, the chip and the sort are resolved on the
 * server from the same connections (user.isActiveSql).
 *
 * @author: Linyin Huang, Karim Ouf, Dennis Zyska
 */
export default {
  name: "DashboardUsers",
  components: {
    Card,
    BackendTable,
    DetailsModal,
    PasswordModal,
    RightsModal,
    RightsManagementModal,
    UsersToolbar,
    ImportModal,
    UploadModal,
    UserAddModal,
    ConfirmModal,
    RoleManagementModal,
    ActiveSessionsModal,
  },
  props: {
    admin: {
      type: Boolean,
      required: false,
      default: false,
    },
  },
  data() {
    return {
      modals: {
        details: false,
        rights: false,
        rightsManagement: false,
        password: false,
        import: false,
        upload: false,
        userAdd: false,
        confirm: false,
        activeSessions: false,
      },
      // Mutable: BackendTable writes pagination.total.
      options: {
        ...DEFAULT_DASHBOARD_TABLE_OPTIONS,
        pagination: {
          serverSide: true,
          itemsPerPage: DEFAULT_DASHBOARD_TABLE_OPTIONS.pagination,
          total: 0,
        },
        search: true,
        sort: {column: "id", order: "ASC"},
      },
      tableHeight: DASHBOARD_TABLE_HEIGHT,
      activeRefetchTimer: null,
    };
  },
  computed: {
    columns() {
      return [
        // Filtered with the "Active" search chip, not a column menu.
        {
          name: '',
          key: 'activeIndicator',
          type: 'icon',
          sortable: true,
          sortKey: 'isActive',
          width: 1,
          fixed: 'left',
          style: { width: '1px', whiteSpace: 'nowrap', textAlign: 'center' },
          typeOptions: { size: 6 },
        },
        {name: this.$t('common.id'), key: "id", sortable: true, fixed: "left"},
        {name: this.$t('users.columns.firstName'), key: "firstName", fixed: "left"},
        {name: this.$t('users.columns.lastName'), key: "lastName"},
        {name: this.$t('users.columns.userName'), key: "userName"},
        {name: this.$t('users.columns.email'), key: "email"},
        {name: this.$t('users.columns.acceptTerms'), key: "acceptTerms", sortable: true},
        {name: this.$t('users.columns.acceptStats'), key: "acceptStats", sortable: true},
        {name: this.$t('users.columns.acceptDataSharing'), key: "acceptDataSharing", sortable: true},
        {name: this.$t('users.columns.verified'), key: "emailVerified"},
        // Display copy; sort on the raw value the server sends.
        {name: this.$t('users.columns.lastLogin'), key: "lastLogin", sortable: true, sortKey: "lastLoginAt"},
      ];
    },
    /** Filter chips; mirrors user.getQueryTableFilterColumns (the server drops other keys). */
    userFilterSchema() {
      return {
        isActive: {label: this.$t('common.active'), type: "boolean"},
        id: {label: this.$t('common.id'), type: "numeric", operators: NUMERIC_OPERATORS},
        firstName: {label: this.$t('users.columns.firstName'), type: "text"},
        lastName: {label: this.$t('users.columns.lastName'), type: "text"},
        userName: {label: this.$t('users.columns.userName'), type: "text"},
        email: {label: this.$t('users.columns.email'), type: "text"},
        acceptTerms: {label: this.$t('users.columns.acceptTerms'), type: "boolean"},
        acceptStats: {label: this.$t('users.columns.acceptStats'), type: "boolean"},
        acceptDataSharing: {label: this.$t('users.columns.acceptDataSharing'), type: "boolean"},
        emailVerified: {label: this.$t('users.columns.verified'), type: "boolean"},
        lastLoginAt: {label: this.$t('users.columns.lastLogin'), type: "date"},
      };
    },
    userSearchColumns() {
      return ["id", "firstName", "lastName", "userName", "email"];
    },
    /** Ids with an open session, from the live monitor. */
    activeUserIds() {
      return new Set((this.monitorStats?.connectedUsers || []).map((u) => u.userId));
    },
    activeUserKey() {
      return [...this.activeUserIds].sort((a, b) => a - b).join(",");
    },
    monitorStats() {
      return this.$store.getters["admin/getMonitorStats"];
    },
    buttons() {
      // Every user row button reports the user id in its stats.
      const userStats = { stats: { userId: "id" } };
      return [
        dashboardRowAction("edit", { ...userStats, title: this.$t('users.editUser'), action: "editUser" }),
        dashboardRowAction("rights", { ...userStats, title: this.$t('users.viewRights'), action: "viewRights" }),
        dashboardRowButton("person-lock", { ...userStats, title: this.$t('users.resetPassword'), action: "resetPassword" }),
        dashboardRowButton("display", {
          ...userStats,
          title: this.$t('users.viewSessions'),
          action: "viewSessions",
          filter: [{ key: "isActive", value: true }],
        }),
        dashboardRowAction("delete", { ...userStats, title: this.$t('users.deleteUser'), action: "deleteUser" }),
      ];
    },
  },

  watch: {
    // Someone logged in or out: the dots, and an "Active" chip or sort, need the rows again.
    activeUserKey() {
      clearTimeout(this.activeRefetchTimer);
      this.activeRefetchTimer = setTimeout(() => this.$refs.usersBackendTable?.refetchCurrentWindow?.(), 500);
    },
  },
  mounted() {
    this.$socket.emit("userMonitorSubscribe", {}, (response) => {
        this.$store.commit("admin/SOCKET_monitorStatsUpdate", response);
    });
  },
  beforeUnmount() {
    clearTimeout(this.activeRefetchTimer);
    this.$socket.emit("userMonitorUnsubscribe", {});
  },
  methods: {
    openDetailsModal(userId) {
      this.modals.details = true;
      this.$nextTick(() => this.$refs.detailsModal?.open(userId));
    },
    openRightsModal(userId) {
      this.modals.rights = true;
      this.$nextTick(() => this.$refs.rightsModal?.open(userId));
    },
    openRightsManagementModal() {
      this.modals.rightsManagement = true;
      this.$nextTick(() => this.$refs.rightsManagementModal?.open());
    },
    openPasswordModal(userId) {
      this.modals.password = true;
      this.$nextTick(() => this.$refs.passwordModal?.open(userId));
    },
    openImportModal(type) {
      this.modals.import = true;
      this.$nextTick(() => this.$refs.importModal?.open(type));
    },
    openUploadModal() {
      this.modals.upload = true;
      this.$nextTick(() => this.$refs.uploadModal?.open());
    },
    openUserAddModal() {
      this.modals.userAdd = true;
      this.$nextTick(() => this.$refs.userAddModal?.open());
    },
    openConfirmModal(name, message, warning, cb) {
      this.modals.confirm = true;
      this.$nextTick(() => this.$refs.confirmModal?.open(name, message, warning, cb));
    },
    /**
     * Display cells of one row. Raw values (lastLoginAt, isActive) stay on the row for sorting,
     * chips and the "sessions" button filter.
     * @param {Object} user user row from the server
     * @returns {Object}
     */
    enrichUserRow(user) {
      const isActive = this.activeUserIds.has(user.id);
      return {
        ...user,
        lastLogin: user.lastLoginAt ? formatLocalizedDate(user.lastLoginAt) : "-",
        isActive,
        activeIndicator: isActive
          ? { icon: 'circle-fill', color: '#198754', title: this.$t('common.online') }
          : { icon: 'circle', color: '#6c757d', title: this.$t('common.offline') },
      };
    },
    chooseAction(data) {
      switch (data.action) {
        case "editUser":
          this.openDetailsModal(data.params.id);
          break;
        case "viewRights":
          this.openRightsModal(data.params.id);
          break;
        case "resetPassword":
          this.openPasswordModal(data.params.id);
          break;
        case "viewSessions":
          this.openSessionDetailsModal(data.params);
          break;
        case "deleteUser":
          this.deleteUser(data.params);
          break;
      }
    },
    deleteUser(user) {
      this.openConfirmModal(this.$t('users.messages.deleteTitle'), this.$t('users.messages.deleteConfirm'), null, (val) => {
        if (val) {
          this.$socket.emit(
              "appDataUpdate",
              {
                table: "user",
                data: {
                  id: user.id,
                  deleted: true,
                },
              },
              (result) => {
                if (result.success) {
                  this.eventBus.emit("toast", {
                    title: this.$t('users.messages.userDeleted'),
                    message: this.$t('users.messages.userDeletedMessage'),
                    variant: "success",
                  });
                } else {
                  this.eventBus.emit("toast", {
                    title: this.$t('errors.users.userNotDeleted'),
                    message: resolveApiMessage(result),
                    variant: "danger",
                  });
                }
              }
          );
        }
      });
    },
    openSessionDetailsModal(params = null) {
      const userId = params ? params.id : null;
      this.modals.activeSessions = true;
      this.$nextTick(() => this.$refs.activeSessionsModal?.open(userId));
    },
  },
};
</script>
