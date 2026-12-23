<template>
  <NotFoundPage v-if="!featureEnabled"/>
  <template v-else>
    <DashboardListPage
      :title="$t('dashboard.apiTokens.title')"
      :columns="columns"
      :data="tokens"
      :buttons="buttons"
      :empty-action="emptyAction"
      :loading="loading"
      @action="onAction"
    >
      <template #headerActions>
        <HeaderActions :actions="headerActions">
          <BasicButton
            class="btn-primary btn-sm"
            :text="$t('common.create')"
            :title="$t('dashboard.apiTokens.createTooltip')"
            icon="plus"
            @click="$refs.createModal.open()"
          />
        </HeaderActions>
      </template>
    </DashboardListPage>
    <ApiTokenCreateModal
      ref="createModal"
      @created="loadTokens"
    />
    <ConfirmModal ref="revokeConfirm"/>
  </template>
</template>

<script>
import DashboardListPage from "@/basic/dashboard/ListPage.vue";
import BasicButton from "@/basic/Button.vue";
import HeaderActions from "@/basic/dashboard/HeaderActions.vue";
import ConfirmModal from "@/basic/modal/ConfirmModal.vue";
import NotFoundPage from "@/auth/NotFound.vue";
import ApiTokenCreateModal from "./apiTokens/ApiTokenCreateModal.vue";
import {dashboardRowAction} from "@/basic/dashboard/actions.js";
import axios from "axios";
import getServerURL from "@/assets/serverUrl";
import {escapeHtml, formatLocalizedDateTime, resolveApiMessage} from "@/assets/utils";

/**
 * Personal API tokens. List/create/revoke use cookie HTTP, not sockets.
 */
export default {
  name: "DashboardApiTokens",
  components: {DashboardListPage, BasicButton, HeaderActions, ConfirmModal, NotFoundPage, ApiTokenCreateModal},
  data() {
    return {
      tokens: [],
      loading: false,
    };
  },
  computed: {
    featureEnabled() {
      const value = this.$store.getters["settings/getValue"]("system.auth.apiTokens.enabled");
      return value === true || value === "true";
    },
    isAdmin() {
      return this.$store.getters["auth/isAdmin"];
    },
    /** The Swagger UI page (/rest/docs), only while the docs setting is on (the page answers 404 otherwise). */
    docsEnabled() {
      const value = this.$store.getters["settings/getValue"]("system.auth.apiTokens.docsEnabled");
      return value === true || value === "true";
    },
    headerActions() {
      if (!this.docsEnabled) return [];
      return [{
        key: "apiDocs",
        text: this.$t("dashboard.apiTokens.docsLink"),
        title: this.$t("dashboard.apiTokens.docsLinkTooltip"),
        icon: "book",
        onClick: () => window.open(getServerURL() + "/rest/docs/", "_blank", "noopener"),
      }];
    },
    columns() {
      const cols = [
        {key: "name", name: this.$t("dashboard.apiTokens.columns.name")},
        {key: "prefix", name: this.$t("dashboard.apiTokens.columns.prefix")},
        {key: "rightsCount", name: this.$t("dashboard.apiTokens.columns.rights")},
        {key: "createdAt", name: this.$t("dashboard.apiTokens.columns.createdAt"), type: "datetime"},
        {key: "lastUsedAt", name: this.$t("dashboard.apiTokens.columns.lastUsedAt"), type: "datetime"},
        {key: "expiresAt", name: this.$t("dashboard.apiTokens.columns.expiresAt")},
        // Status badge, as in the Assignments table: active, expires soon (expiresSoon from the API), or expired.
        {
          key: "expiryState",
          name: this.$t("common.status"),
          type: "badge",
          typeOptions: {
            keyMapping: {
              active: this.$t("common.active"),
              soon: this.$t("dashboard.apiTokens.expiryState.soon"),
              expired: this.$t("dashboard.apiTokens.expiryState.expired"),
            },
            classMapping: {active: "bg-success", soon: "bg-warning", expired: "bg-danger"},
          },
        },
      ];
      if (this.isAdmin) {
        cols.splice(1, 0, {key: "userId", name: this.$t("dashboard.apiTokens.columns.userId")});
      }
      return cols;
    },
    /** Same as the header create button; offered while the table is empty. */
    emptyAction() {
      return {
        label: this.$t("common.create"),
        icon: "plus-lg",
        handler: () => this.$refs.createModal.open(),
      };
    },
    buttons() {
      return [
        dashboardRowAction("delete", {
          title: this.$t("dashboard.apiTokens.revoke"),
          action: "revoke",
        }),
      ];
    },
  },
  watch: {
    featureEnabled(enabled) {
      if (enabled) {
        this.loadTokens();
      } else {
        this.tokens = [];
      }
    },
  },
  mounted() {
    if (this.featureEnabled) {
      this.loadTokens();
    }
  },
  methods: {
    async loadTokens() {
      this.loading = true;
      try {
        const response = await axios.get(getServerURL() + "/auth/api-tokens", {
          withCredentials: true,
        });
        this.tokens = (response.data.tokens || []).map((token) => ({
          ...token,
          rightsCount: (token.rights || []).length,
          expiryState: this.expiryState(token),
          // Formatted here, not with type "datetime", because a key without expiry shows "Never"
          expiresAt: token.expiresAt
            ? formatLocalizedDateTime(token.expiresAt)
            : this.$t("dashboard.apiTokens.expiryNever"),
        }));
      } catch (error) {
        this.eventBus.emit("toast", {
          title: this.$t("dashboard.apiTokens.toasts.loadFailed"),
          message: resolveApiMessage(error.response && error.response.data),
          variant: "danger",
        });
      } finally {
        this.loading = false;
      }
    },
    /**
     * @param {Object} token a token of the list as the API sends it
     * @returns {string} "expired", "soon" (expiresSoon from the API) or "active"
     */
    expiryState(token) {
      if (token.expiresAt && new Date(token.expiresAt) <= new Date()) {
        return "expired";
      }
      return token.expiresSoon ? "soon" : "active";
    },
    onAction(data) {
      if (data.action !== "revoke") {
        return;
      }
      const row = data.params;
      this.$refs.revokeConfirm.open(
        this.$t("dashboard.apiTokens.revoke"),
        // ConfirmModal shows the message as HTML, so the name is escaped to stay plain text.
        this.$t("dashboard.apiTokens.revokeConfirm", {name: escapeHtml(row.name)}),
        null,
        async (ok) => {
          if (!ok) {
            return;
          }
          try {
            await axios.delete(getServerURL() + "/auth/api-tokens/" + row.id, {
              withCredentials: true,
            });
            await this.loadTokens();
          } catch (error) {
            this.eventBus.emit("toast", {
              title: this.$t("dashboard.apiTokens.toasts.revokeFailed"),
              message: resolveApiMessage(error.response && error.response.data),
              variant: "danger",
            });
          }
        }
      );
    },
  },
};
</script>
