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

        <div v-else class="settings-layout">
          <nav class="settings-nav" :aria-label="$t('settings.title')">
            <BasicButton
              v-for="section in sectionLayout"
              :key="section.title"
              class="settings-nav-btn"
              :class="{ active: section.title === activeSection }"
              :text="translateMaybeKey(section.title)"
              @click="selectSection(section.title)"
            />
          </nav>
          <SettingsSection
              v-if="currentSection"
              :title="currentSection.title"
              :subsections="currentSection.subsections"
              :settings="displaySettings"
          >
            <template v-if="currentSection.title === 'Mail'" #footer>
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
          </SettingsSection>
        </div>
      </template>
    </Card>

    <ChangeUserSettingsModal
        ref="changeUserSettingsModal"
        :settings="settings"
    />

    <Modal
        ref="settingsUploadModal"
        name="settingsUpload"
    >
      <template #title>
        {{ $t('settings.importSettings') }}
      </template>

      <template #body>
        <div class="modal-body">
          <p class="mb-2">
            {{ $t('settings.importDescription') }}
          </p>
          <FileDropzone
              ref="settingsUploadInput"
              accept=".json"
              :file-name="uploadFile && uploadFile.name"
              @change="onUploadFileChange"
          />
        </div>
      </template>

      <template #footer>
        <span class="btn-group">
          <BasicButton
              class="btn btn-secondary"
              :title="$t('common.close')"
              :disabled="uploading"
              @click="$refs.settingsUploadModal.close()"
          />
          <BasicButton
              class="btn btn-primary"
              :title="uploading ? $t('common.importing') : $t('common.import')"
              :disabled="!uploadFile || uploading"
              @click="importSettings"
          />
        </span>
      </template>
    </Modal>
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
import SettingsSection from "@/components/dashboard/settings/SettingsSection.vue";
import Modal from "@/basic/Modal.vue";
import BasicButton from "@/basic/Button.vue";
import {downloadObjectsAs, resolveApiMessage, translateMaybeKey} from "@/assets/utils";
import {onBeforeRouteUpdate} from "vue-router";
import ChangeUserSettingsModal from "@/components/dashboard/settings/ChangeUserSettingsModal.vue";
import FileDropzone from "@/basic/form/FileDropzone.vue";
import HeaderActions from "@/basic/dashboard/HeaderActions.vue";

/**
 * Order of subsections within each section (for display).
 */
const SUBSECTION_ORDER = {
  general: [
    "Copyright and consent",
    "Login options",
    "Study mode",
    "Landing page links",
    "ORCID login",
    "LDAP login",
    "SAML login",
    "Two-factor authentication",
    "Auth redirects",
  ],
  mail: ["Mail service", "Sendmail", "SMTP", "Base URL and verification", "Email templates"],
  registration: ["Enable registration", "Information requested at registration", "Consent options", "Terms and conditions", "Email verification rate limit"],
  moodle: ["Connection", "Course", "Show inputs"],
  annotations: ["Comments", "Download", "NLP in annotations", "Sidebar"],
  interface: ["Localization", "Navigation and dashboard", "Branding", "Projects", "Statistics and tags"],
  "text editor": ["Document buttons", "Edit history", "Toolbar"],
  "ai & nlp": ["Modal NLP", "NLP service"],
  system: ["Token expiry"],
};

export default {
  name: "DashboardSettings",
  subscribeTable: ["template"],
  components: {
    Card,
    LoadIcon,
    Loading,
    SettingsSection,
    BasicButton,
    Modal,
    ChangeUserSettingsModal,
    FileDropzone,
    HeaderActions,
  },
  data() {
    return {
      settings: null,
      uploadFile: null,
      uploading: false,
      originalSettingsSnapshot: null,
      mailTestTo: "",
      mailTestSending: false,
      mailTestMessage: "",
      mailTestError: false,
      isHeaderStuck: false,
      activeSection: null,
    };
  },
  computed: {
    /** Secondary header buttons; collapse into "..." when the header is too narrow. */
    headerActions() {
      const noSettings = !this.settings || !this.settings.length;
      return [
        {key: "changeUserSettings", text: this.$t('settings.changeUserSettings'), icon: "sliders", disabled: noSettings, onClick: () => this.$refs.changeUserSettingsModal.open()},
        {key: "exportJson", text: this.$t('settings.exportJson'), icon: "download", disabled: noSettings, onClick: this.exportSettings},
        {key: "importJson", text: this.$t('settings.importJson'), icon: "upload", disabled: noSettings, onClick: this.openUploadModal},
        {key: "reload", text: this.$t('common.reload'), icon: "arrow-clockwise", onClick: () => this.load()},
      ];
    },
    displaySettings() {
      if (!this.settings) return [];
      return this.settings.filter((s) => !s.key.startsWith("app.setup."));
    },
    sectionLayout() {
      if (!this.displaySettings.length) return [];
      const wizardSteps = ["general", "mail", "registration", "moodle"];
      const sections = [];
      for (const step of wizardSteps) {
        let keys = this.displaySettings
          .filter((s) => s.wizardStep === step && s.showInWizard)
          .sort((a, b) => (a.wizardOrder || 0) - (b.wizardOrder || 0))
          .map((s) => s.key);
        const otherInStep = this.displaySettings.filter(
          (s) => !s.showInWizard && (s.displayGroup || "").toLowerCase() === step
        );
        if (otherInStep.length) {
          keys = [...keys, ...otherInStep.map((s) => s.key)];
        }

        // Terms of Service should be visible in both "General" and "Registration".
        if (step === "registration" && this.displaySettings.some((s) => s.key === "app.register.terms")) {
          if (!keys.includes("app.register.terms")) keys.push("app.register.terms");
        }

        if (keys.length) {
          const settingsInSection = keys.map((k) => this.displaySettings.find((s) => s.key === k)).filter(Boolean);
          sections.push({
            title: step.charAt(0).toUpperCase() + step.slice(1),
            subsections: this.buildSubsections(step, settingsInSection),
          });
        }
      }
      const other = this.displaySettings.filter((s) => !s.showInWizard);
      const mergedSteps = new Set(wizardSteps);
      const otherGroups = {};
      for (const s of other) {
        const group = s.displayGroup || "Other";
        if (mergedSteps.has((group || "").toLowerCase())) continue;
        if (!otherGroups[group]) otherGroups[group] = [];
        otherGroups[group].push(s);
      }
      const otherGroupsSorted = Object.entries(otherGroups).sort((a, b) => {
        if (a[0] === "Other") return 1;
        if (b[0] === "Other") return -1;
        return translateMaybeKey(a[0]).localeCompare(translateMaybeKey(b[0]));
      });
      for (const [groupTitle, settingsInGroup] of otherGroupsSorted) {
        sections.push({
          title: groupTitle,
          subsections: this.buildSubsections(groupTitle.toLowerCase(), settingsInGroup),
        });
      }
      return sections;
    },
    currentSection() {
      return this.sectionLayout.find((section) => section.title === this.activeSection)
        || this.sectionLayout[0]
        || null;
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
  watch: {
    // On narrow screens the section tabs scroll sideways: keep the chosen one visible.
    activeSection() {
      this.$nextTick(() => {
        this.$el?.querySelector?.(".settings-nav-btn.active")
          ?.scrollIntoView({inline: "nearest", block: "nearest"});
      });
    },
    sectionLayout: {
      immediate: true,
      handler(sections) {
        if (!sections?.some((section) => section.title === this.activeSection)) {
          this.activeSection = sections?.[0]?.title || null;
        }
      },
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
    translateMaybeKey,
    /**
     * Opens a section from the start: the page scrolls inside the dashboard container, which
     * would otherwise keep the position of the previous section.
     * @param {string} title - Section title
     */
    selectSection(title) {
      if (title === this.activeSection) return;
      this.activeSection = title;
      this.$nextTick(() => {
        for (let el = this.$el.parentElement; el; el = el.parentElement) {
          el.scrollTop = 0;
        }
      });
    },
    /**
     * Build subsections from settings grouped by displaySubsection.
     * @param {string} sectionKey - Section key (e.g. "general", "annotations")
     * @param {Array} settingsInSection - Setting objects in this section
     * @returns {Array<{title: string, keys: string[]}>}
     */
    buildSubsections(sectionKey, settingsInSection) {
      if (!settingsInSection.length) return [];
      const order = SUBSECTION_ORDER[sectionKey];
      const bySubsection = {};
      for (const s of settingsInSection) {
        const sub = s.displaySubsection || "";
        if (!bySubsection[sub]) bySubsection[sub] = [];
        bySubsection[sub].push(s.key);
      }
      const result = [];
      if (order) {
        for (const title of order) {
          if (bySubsection[title]?.length) {
            result.push({ title, keys: bySubsection[title] });
          }
        }
      }
      for (const [title, keys] of Object.entries(bySubsection)) {
        if (!order || !order.includes(title)) {
          result.push({ title: title || "", keys });
        }
      }
      return result.length ? result : [{ title: "", keys: settingsInSection.map((s) => s.key) }];
    },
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
    openUploadModal() {
      // reset state for new import
      this.uploadFile = null;
      this.uploading = false;

      this.$refs.settingsUploadInput?.clear();

      if (this.$refs.settingsUploadModal) {
        this.$refs.settingsUploadModal.waiting = false;
        this.$refs.settingsUploadModal.open();
      }
    },
    onUploadFileChange(file) {
      this.uploadFile = file || null;
    },
    async importSettings() {
      if (!this.uploadFile) {
        this.eventBus.emit("toast", {
          title: this.$t('errors.file.noFileSelected'),
          message: this.$t('errors.file.selectJsonFile'),
          variant: "warning",
        });
        return;
      }

      const fileName = this.uploadFile.name || "";
      if (!fileName.toLowerCase().endsWith(".json")) {
        this.eventBus.emit("toast", {
          title: this.$t('errors.file.invalidFileType'),
          message: this.$t('errors.file.onlyJsonAllowed'),
          variant: "danger",
        });
        return;
      }

      this.uploading = true;
      if (this.$refs.settingsUploadModal) {
        this.$refs.settingsUploadModal.waiting = true;
      }

      try {
        const text = await this.uploadFile.text();
        let json;
        try {
          json = JSON.parse(text);
        } catch (e) {
          throw new Error(this.$t('errors.file.invalidJson') + ": " + e.message, { cause: e });
        }

        if (typeof json !== "object" || json === null || Array.isArray(json)) {
          throw new Error(this.$t('errors.file.jsonMustBeObject'));
        }

        let updatedCount = 0;
        const flat = json;
        const visibleKeys = new Set(this.displaySettings.map((setting) => setting.key));

        // Overwrite only existing keys
        this.settings = this.settings.map((setting) => {
          if (visibleKeys.has(setting.key) && Object.prototype.hasOwnProperty.call(flat, setting.key)) {
            setting.value = flat[setting.key];
            updatedCount++;
          }
          return setting;
        });

        this.eventBus.emit("toast", {
          title: this.$t('settings.messages.settingsImported'),
          message: this.$t('settings.messages.updatedSettings', { count: updatedCount }),
          variant: "success",
        });

        if (this.$refs.settingsUploadModal) {
          this.$refs.settingsUploadModal.close();
        }

        // NOTE: we intentionally do NOT call setSettingsSnapshot() here.
        // Importing marks the form as "dirty" until the user clicks Save.
      } catch (e) {
        this.eventBus.emit("toast", {
          title: this.$t('errors.settings.failedToImport'),
          message: e.message,
          variant: "danger",
        });
      } finally {
        this.uploading = false;
        if (this.$refs.settingsUploadModal) {
          this.$refs.settingsUploadModal.waiting = false;
        }
      }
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

.settings-layout {
  display: grid;
  grid-template-columns: 200px minmax(0, 1fr);
  gap: 28px;
  align-items: start;
}

.settings-nav {
  display: flex;
  flex-direction: column;
  gap: 6px;
  position: sticky;
  top: 4.5rem;
}

.settings-nav-btn.btn {
  justify-content: flex-start;
  width: 100%;
  height: auto;
  border: 0;
  background: transparent;
  color: var(--bs-body-color);
  font-weight: 500;
  text-align: left;
  white-space: normal;
  box-shadow: none;
}

.settings-nav-btn.btn:hover,
.settings-nav-btn.btn.active {
  background: var(--care-active-bg);
  color: var(--care-primary);
}

/* Narrow screens: the sections become one horizontally scrollable row of tabs
   instead of several wrapped lines. */
@media (max-width: 800px) {
  .settings-layout {
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
  }

  .settings-nav {
    position: static;
    flex-direction: row;
    flex-wrap: nowrap;
    gap: 4px;
    margin: 0 -0.25rem;
    padding: 0 0.25rem 6px;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scroll-snap-type: x proximity;
    scrollbar-width: none;
    border-bottom: 1px solid var(--care-page-border);
    /* Fade at the edges hints that the row scrolls. */
    mask-image: linear-gradient(to right, transparent 0, #000 12px, #000 calc(100% - 24px), transparent 100%);
  }

  .settings-nav::-webkit-scrollbar {
    display: none;
  }

  .settings-nav-btn.btn {
    flex: none;
    width: auto;
    padding: 0.35rem 0.75rem;
    font-size: 0.85rem;
    white-space: nowrap;
    scroll-snap-align: start;
  }
}

@media (prefers-reduced-motion: reduce) {
  .settings-card > :deep(.card-header) {
    transition: none;
  }
}
</style>
