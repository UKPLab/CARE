<template>
  <div>
    <div class="d-flex justify-content-center mb-3">
      <div
        class="btn-group"
        role="group"
        :aria-label="$t('users.shareLogin.method')"
      >
        <BasicButton
          v-for="option in methodOptions"
          :key="option.value"
          :class="['btn', option.value === method ? 'btn-primary' : 'btn-outline-primary']"
          :icon="option.icon"
          :text="option.label"
          :title="option.label"
          @click="changeMethod(option.value)"
        />
      </div>
    </div>
    <BasicTable
      :key="method"
      :model-value="modelValue"
      :columns="columns"
      :data="rows"
      :options="tableOptions"
      :max-table-height="400"
      @update:model-value="$emit('update:modelValue', $event)"
    />
  </div>
</template>

<script>
import BasicButton from "@/basic/Button.vue";
import BasicTable from "@/basic/Table.vue";

/**
 * First step of Share Login: choose how to share (Moodle or email) and select the users.
 * Moodle lists users with an external ID (imported from Moodle); email lists users with an email address.
 *
 * @author: Mélissa Loew
 */
export default {
  name: "ShareLoginUsersStep",
  components: { BasicButton, BasicTable },
  props: {
    method: {
      type: String,
      required: true,
    },
    modelValue: {
      type: Array,
      required: true,
    },
  },
  emits: ["update:method", "update:modelValue"],
  data() {
    return {
      tableOptions: {
        striped: true,
        hover: true,
        small: true,
        search: true,
        pagination: 10,
        selectableRows: true,
      },
    };
  },
  computed: {
    methodOptions() {
      return [
        { value: "moodle", icon: "box-arrow-up", label: this.$t('users.shareLogin.viaMoodle') },
        { value: "email", icon: "envelope", label: this.$t('users.shareLogin.viaEmail') },
      ];
    },
    yesNoFilter() {
      return [
        { key: this.$t('common.yes'), name: this.$t('common.yes') },
        { key: this.$t('common.no'), name: this.$t('common.no') },
      ];
    },
    columns() {
      const never = this.$t('users.shareLogin.neverLoggedIn');
      return [
        { name: this.$t('common.id'), key: "id", sortable: true },
        // Users without an external ID show "-", so sort on the number
        { name: this.$t('dashboard.projects.extId'), key: "extId", sortable: true, sortKey: "extIdNumber" },
        { name: this.$t('users.columns.firstName'), key: "firstName" },
        { name: this.$t('users.columns.lastName'), key: "lastName" },
        { name: this.$t('users.columns.userName'), key: "userName" },
        { name: this.$t('users.columns.email'), key: "email" },
        ...(this.method === "email"
          ? [{ name: this.$t('users.shareLogin.externalId'), key: "hasExtId", filter: this.yesNoFilter }]
          : []),
        { name: this.$t('users.columns.verified'), key: "verified", filter: this.yesNoFilter },
        {
          name: this.$t('users.columns.lastLogin'),
          key: "lastLogin",
          sortable: true,
          // The shown text doesn't sort by time, so sort on the timestamp
          sortKey: "lastLoginTime",
          filter: [{ key: never, name: never }],
        },
      ];
    },
    rows() {
      const yes = this.$t('common.yes');
      const no = this.$t('common.no');
      return this.$store.getters["table/user/getAll"]
        .filter((user) => (this.method === "moodle" ? this.hasValue(user.extId) : this.hasValue(user.email)))
        .map((user) => ({
          id: user.id,
          extId: this.hasValue(user.extId) ? user.extId : "-",
          // No external ID counts as lowest
          extIdNumber: this.hasValue(user.extId) ? Number(user.extId) : -1,
          firstName: user.firstName,
          lastName: user.lastName,
          userName: user.userName,
          email: user.email || "-",
          hasExtId: this.hasValue(user.extId) ? yes : no,
          verified: user.emailVerified ? yes : no,
          // Shown as text so the "never logged in" filter can match it
          lastLogin: user.lastLoginAt ? this.formatDate(user.lastLoginAt) : this.$t('users.shareLogin.neverLoggedIn'),
          // Never logged in counts as oldest
          lastLoginTime: user.lastLoginAt ? new Date(user.lastLoginAt).getTime() : 0,
        }));
    },
  },
  methods: {
    /**
     * @param {*} value
     * @returns {boolean} Whether the value is set and not just whitespace
     */
    hasValue(value) {
      return value !== null && value !== undefined && String(value).trim() !== "";
    },
    /**
     * @param {string|Date} value
     * @returns {string} Local date as yyyy/mm/dd
     */
    formatDate(value) {
      const date = new Date(value);
      const pad = (n) => String(n).padStart(2, "0");
      return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())}`;
    },
    changeMethod(method) {
      if (method && method !== this.method) {
        // The other method lists different users, so the selection no longer applies
        this.$emit("update:modelValue", []);
        this.$emit("update:method", method);
      }
    },
  },
};
</script>
