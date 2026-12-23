<template>
  <Modal
    ref="modal"
    name="apiTokenCreate"
    size="lg"
    scrollable-body
    :close-guard="isCloseBlocked"
    @close-requested="onCloseRequested"
  >
    <template #title>
      {{ $t('dashboard.apiTokens.createTitle') }}
    </template>
    <template #body>
      <!-- scrollable-body: the body itself does not scroll; in the form only the rights table does. -->
      <div
        v-if="createdSecret"
        class="pt-3"
      >
        <div
          class="alert alert-warning"
          role="alert"
        >
          {{ $t('dashboard.apiTokens.secretOnceWarning') }}
        </div>
        <label
          class="form-label"
          for="apiTokenSecret"
        >
          {{ $t('dashboard.apiTokens.secretLabel') }}
        </label>
        <div class="input-group">
          <input
            id="apiTokenSecret"
            ref="secretInput"
            class="form-control font-monospace"
            readonly
            :type="secretVisible ? 'text' : 'password'"
            :value="createdSecret"
          >
          <BasicButton
            class="btn-outline-secondary"
            :icon="secretVisible ? 'eye-slash-fill' : 'eye-fill'"
            text=""
            :title="secretVisible ? $t('dashboard.apiTokens.hideSecret') : $t('dashboard.apiTokens.showSecret')"
            :aria-label="secretVisible ? $t('dashboard.apiTokens.hideSecret') : $t('dashboard.apiTokens.showSecret')"
            @click="toggleSecret"
          />
          <BasicButton
            class="btn-outline-secondary"
            icon="clipboard"
            text=""
            :title="$t('dashboard.apiTokens.copySecret')"
            :aria-label="$t('dashboard.apiTokens.copySecret')"
            @click="copySecret"
          />
        </div>
      </div>
      <div
        v-else
        class="api-token-form"
      >
        <label
          class="form-label"
          for="apiTokenName"
        >
          {{ $t('dashboard.apiTokens.nameLabel') }}
        </label>
        <input
          id="apiTokenName"
          v-model="name"
          class="form-control"
          type="text"
          maxlength="255"
        >
        <div class="mt-3">
          <label
            class="form-label mb-0"
            for="apiTokenExpiry"
          >
            {{ $t('dashboard.apiTokens.expiryLabel') }}
          </label>
          <p class="text-muted small mb-2">
            {{ $t('dashboard.apiTokens.expiryHelp') }}
          </p>
          <select
            id="apiTokenExpiry"
            v-model.number="expiryDays"
            class="form-select form-select-sm w-auto"
          >
            <option
              v-for="option in expiryOptions"
              :key="option.value"
              :value="option.value"
            >
              {{ option.name }}
            </option>
          </select>
        </div>
        <div class="mt-3 api-token-rights">
          <span class="form-label d-block mb-0">
            {{ $t('dashboard.apiTokens.rightsLabel') }}
          </span>
          <p class="text-muted small mb-2">
            {{ $t('dashboard.apiTokens.rightsHelp') }}
          </p>
          <div class="d-flex align-items-center gap-2 mb-2">
            <label
              class="form-label mb-0 text-nowrap"
              for="apiTokenPreset"
            >
              {{ $t('dashboard.apiTokens.presetLabel') }}
            </label>
            <select
              id="apiTokenPreset"
              v-model="preset"
              class="form-select form-select-sm w-auto"
              @change="applyPreset"
            >
              <option
                v-for="option in presetOptions"
                :key="option.value"
                :value="option.value"
              >
                {{ option.name }}
              </option>
            </select>
            <span class="text-muted small ms-auto">
              {{ $t('dashboard.apiTokens.rightsSelected', {count: selectedNames.length, total: availableRights.length}) }}
            </span>
          </div>
          <template v-if="!advanced">
            <!-- One checkbox per feature, its extras beside it. Only this table scrolls, so the
                 name, expiry and the footer buttons stay in view. -->
            <div class="rights-list rights-groups">
              <BasicTable
                :columns="groupColumns"
                :data="groupRows"
                :options="groupTableOptions"
              />
            </div>
            <p class="text-muted small mt-1 mb-0">
              <LoadIcon
                icon-name="info-circle"
                :size="12"
              />
              {{ $t('dashboard.apiTokens.groupsHelp') }}
            </p>
            <p
              v-if="hasPartialGroup"
              class="text-muted small mt-1 mb-0"
            >
              <LoadIcon
                icon-name="info-circle"
                :size="12"
              />
              {{ $t('dashboard.apiTokens.partialHelp') }}
            </p>
          </template>
          <div
            v-else
            class="rights-list rights-advanced"
          >
            <BasicTable
              v-model="selectedRights"
              :columns="rightsColumns"
              :data="advancedRows"
              :options="rightsTableOptions"
            />
          </div>
          <div class="form-check form-switch mt-2">
            <input
              id="apiTokenAdvanced"
              v-model="advanced"
              class="form-check-input"
              type="checkbox"
            >
            <label
              class="form-check-label"
              for="apiTokenAdvanced"
            >
              {{ $t('dashboard.apiTokens.advancedToggle') }}
            </label>
          </div>
        </div>
      </div>
      <ConfirmModal ref="closeConfirm" />
    </template>
    <template #footer>
      <div class="btn-group">
        <BasicButton
          class="btn-secondary"
          :text="$t('common.close')"
          :disabled="creating"
          @click="requestClose"
        />
        <BasicButton
          v-if="!createdSecret"
          class="btn-primary"
          :text="$t('common.create')"
          :title="canCreate ? '' : $t('dashboard.apiTokens.rightsRequired')"
          icon="plus"
          :disabled="creating || !canCreate"
          @click="createToken"
        />
      </div>
    </template>
  </Modal>
</template>

<script>
import BasicTable from "@/basic/Table.vue";
import BasicButton from "@/basic/Button.vue";
import LoadIcon from "@/basic/Icon.vue";
import ApiTokenRightGroupCellComponent from "./ApiTokenRightGroupCell.vue";
import Modal from "@/basic/Modal.vue";
import ConfirmModal from "@/basic/modal/ConfirmModal.vue";
import axios from "axios";
import getServerURL from "@/assets/serverUrl";
import {resolveApiMessage} from "@/assets/utils";
import {markRaw} from "vue";

// A component in a table column: not made reactive.
const ApiTokenRightGroupCell = markRaw(ApiTokenRightGroupCellComponent);

/**
 * Create an API key: name it, tick the rights it may use, then copy the secret once.
 * A new key starts with nothing ticked. Presets tick "all my rights" or one role's rights, plus the
 * feature of each extra they tick (as ticking the extra by hand does).
 * Rights are ticked per feature (the groups the server sends with the rights), or one by one in the
 * advanced list. Both views show the same selection: a feature is ticked when all its rights are,
 * an extra when its rights are (a feature box shows a dash when only some of its extras are ticked),
 * ticking an extra also ticks its feature, and unticking a feature unticks its extras unless another
 * ticked feature has the same right as an extra. Attachable rights of no feature have an "Other" row.
 * The secret starts hidden; the eye button shows it and the clipboard button copies it without showing
 * it. While the secret is on screen, every way of closing (Close button, header X, Escape, backdrop click)
 * asks first, because the secret cannot be shown again once the dialog is closed. While the key is being
 * created, closing is not possible at all, so the secret cannot arrive after the dialog is gone.
 *
 * @emits created after a key was created, so the list can reload
 */
export default {
  name: "ApiTokenCreateModal",
  components: {BasicTable, BasicButton, LoadIcon, Modal, ConfirmModal},
  emits: ["created"],
  data() {
    return {
      name: "",
      createdSecret: "",
      secretVisible: false,
      creating: false,
      availableRights: [],
      rolePresets: [],
      groups: [],
      ungrouped: [],
      // The one selection behind both views: right names.
      selectedNames: [],
      advanced: false,
      preset: "none",
      expiryDays: 90,
      rightsTableOptions: {
        striped: true,
        hover: true,
        small: true,
        pagination: 10,
        search: true,
        selectableRows: true,
      },
      groupTableOptions: {
        small: true,
        hover: true,
      },
    };
  },
  computed: {
    rightsColumns() {
      return [
        {key: "name", name: this.$t("dashboard.apiTokens.rightName"), sortable: true, style: {width: "34%"}},
        {key: "description", name: this.$t("dashboard.apiTokens.rightDescription")},
        {key: "usedBy", name: this.$t("dashboard.apiTokens.usedBy"), style: {width: "26%"}},
      ];
    },
    /**
     * Groups whose own rights can all be attached. The server already leaves out the others; this
     * only keeps the view consistent with the rights list.
     */
    visibleGroups() {
      const names = new Set(this.availableRights.map((right) => right.name));
      return this.groups
        .filter((group) => group.rights.every((name) => names.has(name)))
        .map((group) => ({...group, extras: group.extras.filter((extra) => extra.rights.every((name) => names.has(name)))}));
    },
    /** The feature table: its checkbox, what it allows, its extras (ApiTokenRightGroupCell). */
    groupColumns() {
      const cell = (part) => ({
        component: ApiTokenRightGroupCell,
        props: (row) => ({
          part,
          group: row.group,
          on: row.on,
          partial: row.partial,
          extras: row.extras,
          onToggle: (extraKey, checked) => this.onGroupToggle(row.group, extraKey, checked),
        }),
      });
      return [
        {key: "check", name: "", type: "component", typeOptions: cell("check"), style: {width: "2.75rem"}},
        {key: "feature", name: this.$t("dashboard.apiTokens.featureColumn"), type: "component", typeOptions: cell("feature"), style: {width: "54%"}},
        {key: "extras", name: this.$t("dashboard.apiTokens.moreOptions"), type: "component", typeOptions: cell("extras")},
      ];
    },
    /**
     * Attachable rights of no feature, each as an "Other" row without extras, so a selected one
     * (e.g. from a preset) shows in the feature table too.
     */
    otherRows() {
      const names = new Set(this.availableRights.map((right) => right.name));
      return this.ungrouped
        .filter((entry) => names.has(entry.right))
        .map((entry) => ({
          key: "other-" + entry.right.replace(/\W/g, "-"),
          label: "dashboard.apiTokens.groups.other.name",
          description: entry.label,
          note: null,
          rights: [entry.right],
          extras: [],
        }));
    },
    /**
     * One row per shown feature, then the "Other" rows, with the ticked state of the feature and of
     * each extra. `partial`: the feature is not ticked but one of its extras is (its box shows a dash).
     */
    groupRows() {
      return [...this.visibleGroups, ...this.otherRows].map((group) => ({
        id: group.key,
        group,
        on: this.isGroupOn(group),
        partial: !this.isGroupOn(group) && group.extras.some((extra) => this.allSelected(extra.rights)),
        check: group.key,
        feature: group.key,
        extras: group.extras.map((extra) => ({
          ...extra,
          on: this.isExtraOn(extra),
          shared: this.sharedWith(group, extra),
        })),
      }));
    },
    /** Rows of the advanced list; `id` lets the table match selected rows across re-renders. */
    advancedRows() {
      const usedBy = {};
      const add = (name, text) => (usedBy[name] ||= []).push(text);
      for (const group of this.visibleGroups) {
        const feature = this.$t(group.label);
        group.rights.forEach((name) => add(name, feature));
        for (const extra of group.extras) {
          extra.rights.forEach((name) => add(name, feature + ": " + this.$t(extra.label)));
        }
      }
      for (const entry of this.ungrouped) {
        add(entry.right, this.$t(entry.label));
      }
      return this.availableRights.map((right) => ({
        id: right.name,
        name: right.name,
        description: right.description,
        usedBy: (usedBy[right.name] || []).join("; "),
      }));
    },
    /** The selection as rows of the advanced list (its v-model). */
    selectedRights: {
      get() {
        const selected = new Set(this.selectedNames);
        return this.advancedRows.filter((row) => selected.has(row.name));
      },
      set(rows) {
        this.selectedNames = [...new Set(rows.map((row) => row.name))];
      },
    },
    presetOptions() {
      return [
        {value: "none", name: this.$t("dashboard.apiTokens.presetNone")},
        {value: "all", name: this.$t("dashboard.apiTokens.presetAll")},
        ...this.rolePresets.map((role) => ({
          value: "role:" + role.id,
          name: this.$t("dashboard.apiTokens.presetRole", {
            role: this.$te(`users.roles.${role.name}`) ? this.$t(`users.roles.${role.name}`) : role.name,
          }),
        })),
      ];
    },
    expiryOptions() {
      return [
        ...[30, 90, 365].map((days) => ({value: days, name: this.$t("dashboard.apiTokens.expiryDays", {days})})),
        {value: 0, name: this.$t("dashboard.apiTokens.expiryNever")},
      ];
    },
    /** Some feature box shows a dash: the hint under the table explains it. */
    hasPartialGroup() {
      return this.groupRows.some((row) => row.partial);
    },
    canCreate() {
      return this.name.trim() !== "" && this.selectedNames.length > 0;
    },
  },
  methods: {
    open() {
      this.name = "";
      this.createdSecret = "";
      this.secretVisible = false;
      // Least privilege: a new key starts with nothing ticked.
      this.preset = "none";
      this.selectedNames = [];
      this.advanced = false;
      this.expiryDays = 90;
      this.$refs.modal.open();
      this.loadRightChoices();
    },
    /**
     * Closes the modal. Clears the secret first, so the close guard lets the close through.
     */
    close() {
      this.createdSecret = "";
      this.secretVisible = false;
      this.$refs.modal.close();
    },
    toggleSecret() {
      this.secretVisible = !this.secretVisible;
    },
    /**
     * @returns {boolean} true while the secret is on screen, so closing has to be confirmed
     */
    hasSecretOnScreen() {
      return this.createdSecret !== "";
    },
    /**
     * Close guard for the modal, evaluated on every close attempt.
     *
     * @returns {boolean} true while the key is being created or its secret is on screen
     */
    isCloseBlocked() {
      return this.creating || this.hasSecretOnScreen();
    },
    /**
     * Close, but ask first while the secret is on screen, whether or not it was shown or copied.
     * Does nothing while the key is being created.
     */
    requestClose() {
      if (this.creating) {
        return;
      }
      if (!this.hasSecretOnScreen()) {
        this.close();
        return;
      }
      this.$refs.closeConfirm.open(
        this.$t("dashboard.apiTokens.closeWithoutCopyTitle"),
        this.$t("dashboard.apiTokens.closeWithoutCopyMessage"),
        null,
        (ok) => {
          if (ok) {
            this.close();
          }
        }
      );
    },
    /**
     * Handles the header X and every close the guard blocked (Escape, backdrop click) like the Close button.
     * While the key is being created, the close is dropped without asking.
     */
    onCloseRequested() {
      if (this.creating) {
        this.$refs.modal.markCloseRequestHandled();
        return;
      }
      if (this.hasSecretOnScreen()) {
        this.$refs.modal.markCloseRequestHandled();
        this.requestClose();
      }
    },
    async loadRightChoices() {
      try {
        const response = await axios.get(getServerURL() + "/auth/api-tokens/rights", {
          withCredentials: true,
        });
        this.availableRights = response.data.rights || [];
        this.rolePresets = response.data.roles || [];
        this.groups = response.data.groups || [];
        this.ungrouped = response.data.ungrouped || [];
      } catch (error) {
        this.eventBus.emit("toast", {
          title: this.$t("dashboard.apiTokens.toasts.rightsLoadFailed"),
          message: resolveApiMessage(error.response && error.response.data),
          variant: "danger",
        });
      }
    },
    /**
     * A preset only sets the selection; both views follow it. Like ticking an extra by hand, an extra
     * the preset selects brings its feature along (selectExtra), when the feature is shown, i.e. its
     * right can be attached. An extra whose right is shared with another shown feature is left alone:
     * it is not clear which feature the preset meant, so the feature boxes show a dash instead.
     */
    applyPreset() {
      let names = [];
      if (this.preset === "all") {
        names = this.availableRights.map((right) => right.name);
      } else if (this.preset.startsWith("role:")) {
        const role = this.rolePresets.find((item) => "role:" + item.id === this.preset);
        names = role ? role.rights : [];
      }
      const available = new Set(this.availableRights.map((right) => right.name));
      const selected = new Set(names.filter((name) => available.has(name)));
      for (const group of this.visibleGroups) {
        for (const extra of group.extras) {
          if (extra.rights.every((name) => names.includes(name)) && this.groupsSharing(group, extra).length === 0) {
            this.selectExtra(selected, group, extra);
          }
        }
      }
      this.setSelected(selected);
    },
    /**
     * @param {string[]} names right names
     * @returns {boolean} true when every one of them is selected
     */
    allSelected(names) {
      return names.every((name) => this.selectedNames.includes(name));
    },
    /**
     * A feature shows ticked when all its own rights are selected.
     *
     * @param {Object} group a feature of visibleGroups ({key, label, rights, extras})
     * @returns {boolean} true when the feature's box is ticked
     */
    isGroupOn(group) {
      return this.allSelected(group.rights);
    },
    /**
     * An extra shows ticked when its own rights are selected, also without its feature (that
     * feature's box then shows a dash), so every selected right is visible.
     *
     * @param {Object} extra an extra of a feature ({key, label, rights})
     * @returns {boolean} true when the extra's box is ticked
     */
    isExtraOn(extra) {
      return this.allSelected(extra.rights);
    },
    /**
     * Other shown features with the same right as an extra, for its "also: ..." hint.
     *
     * @param {Object} group a feature of visibleGroups ({key, label, rights, extras})
     * @param {Object} extra one of the feature's extras ({key, label, rights})
     * @returns {string} their names, comma separated, or "" when the right is the extra's alone
     */
    sharedWith(group, extra) {
      return this.groupsSharing(group, extra).map((other) => this.$t(other.label)).join(", ");
    },
    /**
     * The other shown features that have an extra with one of this extra's rights.
     *
     * @param {Object} group a feature of visibleGroups ({key, label, rights, extras})
     * @param {Object} extra one of the feature's extras ({key, label, rights})
     * @returns {Object[]} those features, from visibleGroups
     */
    groupsSharing(group, extra) {
      return this.visibleGroups.filter((other) => other.key !== group.key
        && other.extras.some((item) => item.rights.some((name) => extra.rights.includes(name))));
    },
    /**
     * A checkbox of the feature table changed (the toggle event of ApiTokenRightGroupCell).
     *
     * @param {Object} group the feature of the row
     * @param {string|null} extraKey the extra's key, or null for the feature's own checkbox
     * @param {boolean} checked the checkbox's new state
     */
    onGroupToggle(group, extraKey, checked) {
      if (extraKey === null) {
        this.toggleGroup(group, checked);
        return;
      }
      const extra = group.extras.find((item) => item.key === extraKey);
      if (extra) {
        this.toggleExtra(group, extra, checked);
      }
    },
    /**
     * Ticks or unticks a feature. Unticking also unticks its extras, but keeps a right another
     * ticked feature has as an extra too.
     *
     * @param {Object} group a feature of visibleGroups ({key, label, rights, extras})
     * @param {boolean} on true to tick, false to untick
     */
    toggleGroup(group, on) {
      const selected = new Set(this.selectedNames);
      if (on) {
        group.rights.forEach((name) => selected.add(name));
      } else {
        group.rights.forEach((name) => selected.delete(name));
        const ticked = this.visibleGroups.filter((other) => other.key !== group.key
          && other.rights.every((name) => selected.has(name)));
        for (const extra of group.extras) {
          for (const name of extra.rights) {
            if (!ticked.some((other) => other.extras.some((item) => item.rights.includes(name)))) {
              selected.delete(name);
            }
          }
        }
      }
      this.setSelected(selected);
    },
    /**
     * Ticks or unticks an extra. An extra needs its feature, so ticking it ticks the feature too.
     *
     * @param {Object} group the feature the extra belongs to
     * @param {Object} extra one of the feature's extras ({key, label, rights})
     * @param {boolean} on true to tick, false to untick
     */
    toggleExtra(group, extra, on) {
      const selected = new Set(this.selectedNames);
      if (on) {
        this.selectExtra(selected, group, extra);
      } else {
        extra.rights.forEach((name) => selected.delete(name));
      }
      this.setSelected(selected);
    },
    /**
     * Adds an extra's rights and its feature's to a selection (most extras do nothing without their
     * feature). Used by ticking an extra and by presets.
     *
     * @param {Set<string>} selected right names, changed in place
     * @param {Object} group the feature the extra belongs to
     * @param {Object} extra one of the feature's extras ({key, label, rights})
     */
    selectExtra(selected, group, extra) {
      [...extra.rights, ...group.rights].forEach((name) => selected.add(name));
    },
    /**
     * Stores a selection in the order of the rights list.
     *
     * @param {Set<string>} selected the selected right names
     */
    setSelected(selected) {
      this.selectedNames = this.availableRights.map((right) => right.name).filter((name) => selected.has(name));
    },
    async createToken() {
      this.creating = true;
      try {
        const response = await axios.post(
          getServerURL() + "/auth/api-tokens",
          {
            name: this.name,
            rights: this.selectedNames,
            expiresAt: this.expiryDays > 0
              ? new Date(Date.now() + this.expiryDays * 24 * 60 * 60 * 1000).toISOString()
              : null,
          },
          {withCredentials: true}
        );
        this.createdSecret = response.data.secret;
        // The Create button that had the focus is gone now. Without this the focus falls to the page,
        // outside the dialog, and Escape no longer reaches it (no close and no warning).
        this.$nextTick(() => this.$refs.secretInput?.focus());
        this.$emit("created");
      } catch (error) {
        this.eventBus.emit("toast", {
          title: this.$t("dashboard.apiTokens.toasts.createFailed"),
          message: resolveApiMessage(error.response && error.response.data),
          variant: "danger",
        });
      } finally {
        this.creating = false;
      }
    },
    async copySecret() {
      try {
        await navigator.clipboard.writeText(this.createdSecret);
        this.eventBus.emit("toast", {
          title: this.$t("dashboard.apiTokens.toasts.copied"),
          variant: "success",
        });
      } catch (_error) {
        this.eventBus.emit("toast", {
          title: this.$t("dashboard.apiTokens.toasts.copyFailed"),
          variant: "danger",
        });
      }
    },
  },
};
</script>

<style scoped>
/* The form fills the body (scrollable-body) and only the rights table scrolls, so the name, the
   expiry and the footer buttons stay in view. */
.api-token-form,
.api-token-rights,
.rights-list {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
}

.api-token-form {
  padding-top: 1rem;
}

.api-token-form > :not(.api-token-rights),
.api-token-rights > :not(.rights-list),
.rights-list > :deep(:not(.table-scroll-frame)) {
  flex: 0 0 auto;
}

/* Feature rows hold several lines; both tables fit the modal width and start cells at the top. */
.rights-list :deep(.table) {
  table-layout: fixed;
  width: 100%;
}

.rights-list :deep(.table-wrapper tbody td) {
  vertical-align: top;
}

/* The selection column of the advanced list. */
.rights-advanced :deep(thead th:first-child) {
  width: 2.75rem;
}
</style>
