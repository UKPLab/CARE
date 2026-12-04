<template>
  <div class="share-login-confirm-step">
    <dl class="row g-0 mb-3">
      <template
        v-for="item in overview"
        :key="item.key"
      >
        <dt class="col-sm-4">{{ item.label }}</dt>
        <dd class="col-sm-8">{{ item.value }}</dd>
      </template>
    </dl>
    <p
      v-if="mode === 'password' && !result"
      class="text-warning-emphasis"
    >
      {{ method === 'email' ? $t('users.shareLogin.emailPasswordWarning') : $t('users.shareLogin.passwordWarning') }}
    </p>
    <BasicTable
      :columns="columns"
      :data="users"
      :options="tableOptions"
      :max-table-height="250"
    />
    <div
      v-if="result"
      class="mt-3"
    >
      <p :class="result.failed.length > 0 ? 'text-warning-emphasis' : 'text-success'">
        {{ $t('users.shareLogin.resultSummary', { sent: result.sent.length, total: users.length }) }}
      </p>
      <template v-if="result.failed.length > 0">
        <p class="mb-1">{{ $t('users.shareLogin.failedListTitle') }}</p>
        <ul class="text-danger ps-3 mb-0">
          <li
            v-for="item in result.failed"
            :key="item.userId"
          >
            {{ $t('users.shareLogin.failedUser', { user: userLabel(item.userId), message: resolveApiMessage(item) }) }}
          </li>
        </ul>
      </template>
    </div>
  </div>
</template>

<script>
import BasicTable from "@/basic/Table.vue";
import { resolveApiMessage } from "@/assets/utils";
import { linkExpiryLabel } from "./linkValidity.js";

/**
 * Last step of Share Login: overview of what will be shared with whom, confirmed with the stepper's
 * submit button. After sending, shows how many users were reached and why the others were not.
 *
 * @author: Mélissa Loew
 */
export default {
  name: "ShareLoginConfirmStep",
  components: { BasicTable },
  props: {
    method: {
      type: String,
      required: true,
    },
    users: {
      type: Array,
      required: true,
    },
    mode: {
      type: String,
      required: true,
    },
    expiry: {
      type: Object,
      required: true,
    },
    moodleOptions: {
      type: Object,
      required: true,
    },
    result: {
      type: Object,
      default: null,
    },
  },
  data() {
    return {
      tableOptions: {
        striped: true,
        small: true,
        pagination: 5,
      },
    };
  },
  computed: {

    overview() {
      const items = [
        {
          key: "method",
          label: this.$t('users.shareLogin.method'),
          value: this.method === "email" ? this.$t('users.shareLogin.viaEmail') : this.$t('users.shareLogin.viaMoodle'),
        },
        { key: "users", label: this.$t('users.shareLogin.userCount'), value: this.users.length },
      ];
      if (this.method === "moodle") {
        items.push(
          { key: "course", label: this.$t('moodle.courseId'), value: this.moodleOptions.courseID },
          { key: "assignment", label: this.$t('moodle.assignmentId'), value: this.moodleOptions.assignmentID },
        );
      }
      items.push({
        key: "mode",
        label: this.$t('users.shareLogin.whatToShare'),
        value: this.mode === "link" ? this.$t('users.shareLogin.shareLink') : this.$t('users.shareLogin.sharePassword'),
      });
      if (this.mode === "link") {
        items.push({
          key: "validity",
          label: this.$t('users.shareLogin.linkValidity'),
          value: linkExpiryLabel(this.expiry, (...args) => this.$t(...args)),
        });
      }
      return items;
    },
    columns() {
      return [
        { name: this.$t('users.columns.firstName'), key: "firstName" },
        { name: this.$t('users.columns.lastName'), key: "lastName" },
        { name: this.$t('users.columns.userName'), key: "userName" },
        ...(this.method === "email" ? [{ name: this.$t('users.columns.email'), key: "email" }] : []),
      ];
    },
  },
  methods: {
    resolveApiMessage,
    /**
     * @param {number} userId
     * @returns {string} Name and username of a selected user, or the id if unknown
     */
    userLabel(userId) {
      const user = this.users.find((u) => u.id === userId);
      return user ? `${user.firstName} ${user.lastName} (${user.userName})` : String(userId);
    },
  },
};
</script>
