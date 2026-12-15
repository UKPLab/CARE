<template>
  <BasicModal ref="modal" name="RightsModal">
    <template #title>
      <slot name="title">
        <span>{{$t('dashboard.users.viewUserRight')}}</span>
      </slot>
    </template>
    <template #body>
      <div class="table-container">
        <!-- The store still holds the previous user's rights until the answer arrives -->
        <div
          v-if="loading"
          class="rights-state"
        >
          <BasicLoading />
        </div>
        <p
          v-else-if="Object.keys(userRight).length === 0"
          class="rights-state"
        >
          {{ $t('dashboard.users.userHasNoAssignedRights') }}
        </p>
        <template v-else>
          <BasicTable
            class="w-100"
            :columns="rightColumns"
            :data="rightRows"
            :options="{ bordered: true }"
          />
        </template>
      </div>
    </template>
    <template #footer>
      <div class="btn-group">
        <BasicButton
          :title="$t('common.close')"
          :text="$t('common.close')"
          class="btn-secondary"
          @click="$refs.modal.close()"
        />
      </div>
    </template>
  </BasicModal>
</template>

<script>
import BasicModal from "@/basic/Modal.vue";
import BasicButton from "@/basic/Button.vue";
import { resolveApiMessage } from "@/assets/utils";
import BasicTable from "@/basic/Table.vue";
import BasicLoading from "@/basic/Loading.vue";

/**
 * Modal for viewing the rights the user has on this platform
 * @author: Linyin Huang
 */
export default {
  name: "RightsModal",
  components: {BasicTable, BasicModal, BasicButton, BasicLoading},
  data() {
    return {
      loading: false,
    };
  },
  computed: {
    systemRoles() {
      return this.$store.getters["admin/getSystemRoles"];
    },
    userRight() {
      const rightObj = this.$store.getters["admin/getUserRight"];
      const formattedRights = {};

      for (const [roleId, rights] of Object.entries(rightObj)) {
        const { name: roleName } = this.systemRoles.find(({ id }) => id === +roleId);
        if (roleName === "admin") {
          formattedRights[roleName] = [this.$t('dashboard.users.adminHasFullRights')];
        } else if (rights.length === 0) {
          formattedRights[roleName] = [this.$t('dashboard.users.roleNoAssociatedRights')];
        } else {
          formattedRights[roleName] = rights;
        }
      }
      return formattedRights;
    },
    rightColumns() {
      return [
        { name: this.$t("dashboard.users.userRole"), key: "role", width: 3 },
        { name: this.$t("dashboard.users.userRight"), key: "rights" },
      ];
    },
    rightRows() {
      return Object.entries(this.userRight).map(([role, rights]) => ({
        id: role,
        role: this.tSystemRoleName(role),
        rights: rights.join(", "),
      }));
    },
  },
  methods: {
    tSystemRoleName(roleName) {
      const key = `users.roles.${roleName}`;
      return this.$te(key) ? this.$t(key) : roleName;
    },
    open(userId) {
      this.loading = true;
      this.$refs.modal.open();
      this.$socket.emit("userGetRight", {
        userId: userId
      }, (response) => {
        this.loading = false;
        if (!response.success) {
          this.eventBus.emit("toast", {
            title: this.$t('errors.users.errorFetchingUserRights'),
            message: resolveApiMessage(response),
            variant: "danger",
          });
        }
      });
    },
  },
};
</script>

<style scoped>
.table-container {
  max-height: 400px;
  overflow-y: auto;
}

/* Loading / no rights: a quiet line, like the empty states of other dialogs */
.rights-state {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 6rem;
  margin: 0;
  color: var(--bs-secondary-color);
}
</style>
