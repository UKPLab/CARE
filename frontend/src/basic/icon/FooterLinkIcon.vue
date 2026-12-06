<template>
  <!-- CARE's own drawing (no third-party license): a page with a folded corner and a solid
       "DOCS" label across it, like file-type icons. The letters are cut out of the label
       (mask), so they show the background in light and dark theme. -->
  <svg
    v-if="kind === 'care'"
    class="footer-link-icon footer-link-icon-docs"
    :width="docsSize"
    :height="docsSize"
    viewBox="0 0 28 28"
    aria-hidden="true"
    focusable="false"
  >
    <defs>
      <!-- Page outline is hidden behind the label, otherwise it would show through the letters -->
      <mask :id="ids.page" maskUnits="userSpaceOnUse" x="0" y="0" width="28" height="28">
        <rect width="28" height="28" fill="#fff" />
        <rect x="1.5" y="10.5" width="23" height="11" rx="2.5" fill="#000" />
      </mask>
      <mask :id="ids.label" maskUnits="userSpaceOnUse" x="0" y="0" width="28" height="28">
        <rect x="2" y="11" width="22" height="10" rx="2" fill="#fff" />
        <text
          x="13"
          y="19.1"
          text-anchor="middle"
          textLength="17.5"
          lengthAdjust="spacingAndGlyphs"
          font-size="8.6"
          font-weight="800"
          font-family="system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif"
          fill="#000"
        >DOCS</text>
      </mask>
    </defs>
    <g
      :mask="`url(#${ids.page})`"
      fill="none"
      stroke="currentColor"
      stroke-width="1.6"
      stroke-linejoin="round"
    >
      <path d="M19 2h-9a2 2 0 0 0-2 2v20a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
      <path d="M19 2v3.5A1.5 1.5 0 0 0 20.5 7H24" />
    </g>
    <rect
      x="2"
      y="11"
      width="22"
      height="10"
      rx="2"
      fill="currentColor"
      :mask="`url(#${ids.label})`"
    />
  </svg>
  <!-- Uploaded image: as an <img>, so an SVG upload cannot run scripts -->
  <img
    v-else-if="kind === 'image'"
    class="footer-link-icon footer-link-icon-image"
    :src="icon"
    :width="size"
    :height="size"
    alt=""
  >
  <LoadIcon
    v-else
    class="footer-link-icon"
    :icon-name="bootstrapName || 'link-45deg'"
    :size="size"
  />
</template>

<script>
import LoadIcon from "@/basic/Icon.vue";
import { bootstrapIconName, iconKind } from "@/assets/footerLinks.js";

/**
 * Icon of a footer link (setting app.footer.links): a Bootstrap icon (`bi:name`),
 * CARE's "DOCS" page (`care:docs`) or an uploaded image (data URL).
 * Used by AppFooter and the footer links editor in the settings.
 */
export default {
  name: "FooterLinkIcon",
  components: { LoadIcon },
  props: {
    icon: { type: String, default: "" },
    size: { type: Number, default: 22 },
  },
  computed: {
    kind() {
      return iconKind(this.icon);
    },
    bootstrapName() {
      return bootstrapIconName(this.icon);
    },
    /** The docs drawing has some air around it, so it is drawn a bit larger than a Bootstrap glyph */
    docsSize() {
      return Math.round(this.size * 28 / 22);
    },
    /** Unique mask ids, in case the icon is on the page several times */
    ids() {
      const uid = this.$.uid;
      return { page: `footer-docs-page-${uid}`, label: `footer-docs-label-${uid}` };
    },
  },
};
</script>

<style scoped>
.footer-link-icon-docs {
  overflow: visible;
  user-select: none;
}

.footer-link-icon-image {
  object-fit: contain;
  border-radius: 3px;
}
</style>
