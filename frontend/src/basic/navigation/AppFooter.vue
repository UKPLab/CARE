<template>
  <footer class="app-footer">
    <nav
      v-if="links.length"
      class="app-footer-icons"
      :aria-label="$t('dashboard.home.links.title')"
    >
      <a
        v-for="(link, index) in links"
        :key="index + link.url"
        class="app-footer-icon"
        :href="link.url"
        :title="link.label"
        :aria-label="link.label"
        target="_blank"
        rel="noopener noreferrer"
      >
        <FooterLinkIcon
          :icon="link.icon"
          :size="22"
        />
      </a>
    </nav>
    <div
      v-if="copyright"
      class="app-footer-copy"
    >
      {{ copyright }}
    </div>
  </footer>
</template>

<script>
import FooterLinkIcon from "@/basic/icon/FooterLinkIcon.vue";
import {
  DEFAULT_FOOTER_LINKS, isAllowedIcon, isAllowedUrl, parseFooterLinks, parseFooterSetting,
} from "@/assets/footerLinks.js";

/**
 * Quiet page footer: link icons (setting app.footer.links, up to 5) and the copyright line
 * (setting app.config.copyright). Used under the dashboard Home panels and at the bottom
 * of the signed-out pages (AuthLayout).
 */
export default {
  name: "AppFooter",
  components: { FooterLinkIcon },
  computed: {
    copyright() {
      return window.config?.["app.config.copyright"] || "";
    },
    /**
     * Links from the setting. Signed in: from the settings store, which the server refreshes for
     * everyone right after an admin saves, so the footer changes without a reload. Signed out
     * (login pages): from config.js, loaded with the page. Without the setting (not migrated
     * yet) the built-in links are shown; an empty list hides the icons. Invalid entries are
     * left out here as well.
     */
    links() {
      const live = this.$store.getters["settings/getValue"]("app.footer.links");
      const configured = live !== undefined && live !== null
        ? parseFooterSetting(live)?.links
        : parseFooterLinks(window.config?.["app.footer.links"] ?? null);
      return (configured ?? DEFAULT_FOOTER_LINKS)
        .filter((link) => isAllowedUrl(link.url) && isAllowedIcon(link.icon))
        .map((link) => ({...link, label: this.labelOf(link)}));
    },
  },
  methods: {
    /**
     * Tooltip of a link. The built-in Documentation / Website links keep their translation as long as
     * the admin has not renamed them; other titles are shown as entered.
     */
    labelOf(link) {
      const title = link.title?.trim();
      const builtIn = DEFAULT_FOOTER_LINKS.some((d) => d.url === link.url && d.title === title);
      if (builtIn && title === "Documentation") return this.$t("dashboard.home.links.docs");
      if (builtIn && title === "Website") return this.$t("dashboard.home.links.website");
      return title || this.hostOf(link.url);
    },
    /** Tooltip for a link without a title: its host name (or the mail address) */
    hostOf(url) {
      try {
        const parsed = new URL(url);
        return parsed.protocol === "mailto:" ? parsed.pathname : parsed.hostname;
      } catch (_error) {
        return url;
      }
    },
  },
};
</script>

<style scoped>
.app-footer {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 8px 0 4px;
  color: var(--bs-secondary-color);
}

.app-footer-icons {
  display: flex;
  gap: 8px;
}

/* Plain muted icons, no frame; only the colour changes on hover. */
.app-footer-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  color: inherit;
  opacity: .7;
  transition: color var(--care-dur-fast) var(--care-ease), opacity var(--care-dur-fast) var(--care-ease);
}

.app-footer-icon:hover,
.app-footer-icon:focus-visible {
  color: var(--care-primary);
  opacity: 1;
}

.app-footer-copy {
  font-size: .75rem;
}
</style>
