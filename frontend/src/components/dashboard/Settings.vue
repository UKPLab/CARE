<template>
  <div>
    <!-- Leaves the viewport once the page scrolls, which marks the sticky header as "stuck" -->
    <div ref="stickySentinel" class="settings-sticky-sentinel" aria-hidden="true"></div>
    <Card
      class="settings-card dashboard-page"
      :class="{ 'is-header-stuck': isHeaderStuck }"
      :title="$t('settings.title')"
    >
      <template #headerElements>
        <HeaderActions :actions="headerActions">
          <BasicButton
              class="btn-sm"
              :class="hasUnsavedChanges ? 'btn-warning' : 'btn-primary'"
              :text="hasUnsavedChanges ? $t('settings.saveSettingsUnsaved') : $t('settings.saveSettings')"
              :title="hasUnsavedChanges ? $t('settings.saveSettingsUnsaved') : $t('settings.saveSettings')"
              icon="floppy"
              @click="save"
          />
        </HeaderActions>
      </template>

      <template #body>
        <div
            v-if="hasUnsavedChanges"
            class="alert alert-warning d-flex align-items-center mt-1"
            role="alert"
        >
          <LoadIcon class="me-2" icon-name="exclamation-triangle-fill"/>
          <div>
            <i18n-t
              keypath="settings.rememberToSave"
              tag="span"
            >
              <template #save>
                <strong>{{ $t('settings.saveSettings') }}</strong>
              </template>
            </i18n-t>
          </div>
        </div>

        <Loading v-if="settings === null"/>

        <SettingsSectionList v-else :settings="displaySettings">
          <template #mail-footer>
            <div class="mt-3">
              <h6 class="step-group-heading">Send test email</h6>
              <p class="small text-muted mb-2">
                Sends a short fixed message using the currently saved mail configuration.
              </p>
              <div class="row my-2">
                <label class="col-md-4 col-form-label text-md-end" for="settings-test-mail-to">Recipient</label>
                <div class="col-md-6 d-flex flex-column flex-sm-row gap-2 align-items-sm-start">
                  <input
                      id="settings-test-mail-to"
                      v-model="mailTestTo"
                      class="form-control"
                      type="email"
                      placeholder="you@example.com"
                      autocomplete="email"
                  />
                  <BasicButton
                      class="btn btn-outline-primary flex-shrink-0"
                      :title="mailTestSending ? 'Sending...' : 'Send test email'"
                      :disabled="mailTestSending || !mailTestTo.trim()"
                      @click="sendMailTest"
                  />
                </div>
              </div>
              <p v-if="mailTestMessage" class="small mb-0" :class="mailTestError ? 'text-danger' : 'text-success'">
                {{ mailTestMessage }}
              </p>
            </div>
          </template>
        </SettingsSectionList>
      </template>
    </Card>

    <ChangeUserSettingsModal
        ref="changeUserSettingsModal"
        :settings="settings"
    />

    <SettingsImportModal
        ref="settingsImportModal"
        @import="applyImportedSettings"
    />
  </div>
</template>

<script>
/**
 * Dashboard Settings Component
 *
 * This component provides an interface for viewing and modifying application settings.
 *
 * @author: Dennis Zyska
 */
import Card from "@/basic/dashboard/card/Card.vue";
import Loading from "@/basic/Loading.vue";
import LoadIcon from "@/basic/Icon.vue";
import SettingsSectionList from "@/components/dashboard/settings/SettingsSectionList.vue";
import SettingsImportModal from "@/components/dashboard/settings/SettingsImportModal.vue";
import BasicButton from "@/basic/Button.vue";
import {downloadObjectsAs, resolveApiMessage} from "@/assets/utils";
import {onBeforeRouteUpdate} from "vue-router";
import ChangeUserSettingsModal from "@/components/dashboard/settings/ChangeUserSettingsModal.vue";
import HeaderActions from "@/basic/dashboard/HeaderActions.vue";

export default {
  name: "DashboardSettings",
  subscribeTable: ["template"],
  components: {
    Card,
    LoadIcon,
    Loading,
    SettingsSectionList,
    SettingsImportModal,
    BasicButton,
    ChangeUserSettingsModal,
    HeaderActions,
  },
  data() {
    return {
      settings: null,
      originalSettingsSnapshot: null,
      mailTestTo: "",
      mailTestSending: false,
      mailTestMessage: "",
      mailTestError: false,
      isHeaderStuck: false,
    };
  },
  computed: {
    /** Secondary header buttons; collapse into "..." when the header is too narrow. */
    headerActions() {
      const noSettings = !this.settings || !this.settings.length;
      return [
        {key: "changeUserSettings", text: this.$t('settings.changeUserSettings'), icon: "sliders", disabled: noSettings, onClick: () => this.$refs.changeUserSettingsModal.open()},
        {key: "exportJson", text: this.$t('settings.exportJson'), icon: "download", disabled: noSettings, onClick: this.exportSettings},
        {key: "importJson", text: this.$t('settings.importJson'), icon: "upload", disabled: noSettings, onClick: () => this.$refs.settingsImportModal.open()},
        {key: "reload", text: this.$t('common.reload'), icon: "arrow-clockwise", onClick: () => this.load()},
      ];
    },
    displaySettings() {
      if (!this.settings) return [];
      return this.settings.filter((s) => !s.key.startsWith("app.setup."));
    },
    hasUnsavedChanges() {
      if (!this.settings || this.originalSettingsSnapshot === null) return false;
      try {
        return JSON.stringify(this.settings) !== this.originalSettingsSnapshot;
      } catch (_error) {
        return true;
      }
    },
  },
  mounted() {
    this.settings = null;
    this.load(false);

    // Highlight the sticky header only while content scrolls underneath it
    if (typeof IntersectionObserver !== "undefined" && this.$refs.stickySentinel) {
      this.stickyObserver = new IntersectionObserver(([entry]) => {
        this.isHeaderStuck = !entry.isIntersecting;
      });
      this.stickyObserver.observe(this.$refs.stickySentinel);
    }

    onBeforeRouteUpdate((to, from, next) => {
      if (this.hasUnsavedChanges) {
        const answer = window.confirm(this.$t('settings.messages.unsavedChangesWarning'));
        if (!answer) {
          return next(false);
        }
      }
      return next();
    });
  },
  beforeUnmount() {
    this.stickyObserver?.disconnect();
  },
  methods: {
    setSettingsSnapshot() {
      if (!this.settings) {
        this.originalSettingsSnapshot = null;
        return;
      }
      this.originalSettingsSnapshot = JSON.stringify(this.settings);
    },
    sendMailTest() {
      const to = (this.mailTestTo || "").trim();
      if (!to || !this.$socket) return;
      this.mailTestSending = true;
      this.mailTestMessage = "";
      this.mailTestError = false;
      this.$socket.emit("mailSendTest", { to }, (res) => {
        this.mailTestSending = false;
        if (res.success) {
          this.mailTestError = false;
          this.mailTestMessage = typeof res.data === "string" ? res.data : "Test email sent.";
        } else {
          this.mailTestError = true;
          this.mailTestMessage = res.message || "Failed to send test email.";
        }
      });
    },
    save() {
      this.$socket.emit("settingSave", this.settings, (res) => {
        if (res.success) {
          this.eventBus.emit("toast", {
            title: this.$t('common.success'),
            message: resolveApiMessage({ message: res.data }, 'settings.messages.settingsSavedSuccessfully'),
            variant: "success",
          });
          this.load(false);
        } else {
          this.eventBus.emit("toast", {
            title: this.$t('errors.settings.errorSaving'),
            message: resolveApiMessage(res),
            variant: "danger",
          });
        }
      });
    },
    load(showToast = true) {
      this.$socket.emit("settingGetData", null, (res) => {
        if (res.success) {
          if (showToast) {
            this.eventBus.emit("toast", {
                title: this.$t('settings.messages.settingsLoaded'),
                message: this.$t('settings.messages.settingsLoadedMessage'),
                variant: "success",
            });
          }
          this.settings = res.data.sort((a, b) => (a.key > b.key ? 1 : -1));
          this.setSettingsSnapshot();
        } else {
          this.eventBus.emit("toast", {
            title: this.$t('errors.settings.errorLoading'),
            message: resolveApiMessage(res),
            variant: "danger",
          });
        }
      });
    },
    exportSettings() {
      downloadObjectsAs(
          this.displaySettings.reduce(
              (acc, {key, value}) => ({...acc, [key]: value}),
              {}
          ),
          "settings",
          "json"
      );
    },
    /**
     * Overwrite the visible settings that occur in an imported JSON object. The form stays
     * "dirty" (no snapshot) until the user clicks Save.
     * @param {Object} imported - Setting key to value
     * @returns {void}
     */
    applyImportedSettings(imported) {
      let updatedCount = 0;
      const visibleKeys = new Set(this.displaySettings.map((setting) => setting.key));

      // Overwrite only existing keys
      this.settings = this.settings.map((setting) => {
        if (visibleKeys.has(setting.key) && Object.prototype.hasOwnProperty.call(imported, setting.key)) {
          setting.value = imported[setting.key];
          updatedCount++;
        }
        return setting;
      });

      this.eventBus.emit("toast", {
        title: this.$t('settings.messages.settingsImported'),
        message: this.$t('settings.messages.updatedSettings', { count: updatedCount }),
        variant: "success",
      });
    },
  },
};
</script>

<style scoped>
.settings-sticky-sentinel {
  height: 1px;
  margin-bottom: -1px;
  pointer-events: none;
}

.settings-card > :deep(.card-header) {
  position: sticky;
  /* #viewerContainer is padded, and the app bar hangs past that padding.
     Stick above the padding and paint over the strip so rows cannot show through. */
  top: -1rem;
  z-index: 5;
  /* Transparent at rest so the shared .dashboard-page gradient shows behind the
     title, like on every other dashboard. Solid only while stuck over content. */
  background: transparent;
  border-radius: var(--care-radius-2xl) var(--care-radius-2xl) 0 0;
  transition: box-shadow 160ms var(--care-ease),
              border-color 160ms var(--care-ease);
}

.settings-card.is-header-stuck > :deep(.card-header) {
  background: var(--care-page-surface);
  border-radius: 0;
  border-bottom-color: var(--care-primary);
  box-shadow: inset 0 -1px 0 var(--care-primary);
}

.settings-card.is-header-stuck > :deep(.card-header)::before {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  bottom: 100%;
  height: 2rem;
  background: var(--care-page-surface);
}

@media (prefers-reduced-motion: reduce) {
  .settings-card > :deep(.card-header) {
    transition: none;
  }
}
</style>
