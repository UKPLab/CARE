<template>
  <div class="settings-layout">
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
        :settings="settings"
    >
      <template v-if="currentSection.title === 'Mail'" #footer>
        <slot name="mail-footer" />
      </template>
    </SettingsSection>
  </div>
</template>

<script>
import BasicButton from "@/basic/Button.vue";
import SettingsSection from "@/components/dashboard/settings/SettingsSection.vue";
import {translateMaybeKey} from "@/assets/utils";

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
    "API keys",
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

/**
 * Sections of the settings dashboard: a list of section buttons and the chosen section. Setup-wizard
 * settings come first, in wizard order (General, Mail, Registration, Moodle); every other display group
 * follows alphabetically. Within a section, settings are grouped into subsections (SUBSECTION_ORDER first,
 * then any others).
 *
 * Slot `mail-footer` is rendered at the bottom of the Mail section.
 *
 * @author: Dennis Zyska
 */
export default {
  name: "SettingsSectionList",
  components: { BasicButton, SettingsSection },
  props: {
    /** Settings to show (setting rows are edited in place by SettingItem). */
    settings: {
      type: Array,
      required: true,
    },
  },
  data() {
    return {
      activeSection: null,
    };
  },
  computed: {
    sectionLayout() {
      if (!this.settings.length) return [];
      const wizardSteps = ["general", "mail", "registration", "moodle"];
      const sections = [];
      for (const step of wizardSteps) {
        let keys = this.settings
          .filter((s) => s.wizardStep === step && s.showInWizard)
          .sort((a, b) => (a.wizardOrder || 0) - (b.wizardOrder || 0))
          .map((s) => s.key);
        const otherInStep = this.settings.filter(
          (s) => !s.showInWizard && (s.displayGroup || "").toLowerCase() === step
        );
        if (otherInStep.length) {
          keys = [...keys, ...otherInStep.map((s) => s.key)];
        }

        // Terms of Service should be visible in both "General" and "Registration".
        if (step === "registration" && this.settings.some((s) => s.key === "app.register.terms")) {
          if (!keys.includes("app.register.terms")) keys.push("app.register.terms");
        }

        if (keys.length) {
          const settingsInSection = keys.map((k) => this.settings.find((s) => s.key === k)).filter(Boolean);
          sections.push({
            title: step.charAt(0).toUpperCase() + step.slice(1),
            subsections: this.buildSubsections(step, settingsInSection),
          });
        }
      }
      const other = this.settings.filter((s) => !s.showInWizard);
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
  methods: {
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
    translateMaybeKey,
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
  },
};
</script>

<style scoped>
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
</style>
