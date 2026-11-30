<template>
  <div class="footer-icon-picker">
    <div
      class="footer-icon-picker-tabs"
      role="tablist"
    >
      <BasicButton
        v-for="tab in tabs"
        :key="tab.key"
        class="btn-sm footer-icon-picker-tab"
        :class="{ active: activeTab === tab.key }"
        role="tab"
        :aria-selected="activeTab === tab.key ? 'true' : 'false'"
        :text="tab.label"
        @click="activeTab = tab.key"
      />
    </div>

    <!-- Standard: logos of well-known sites first, then every other icon; searchable -->
    <div v-if="activeTab === 'standard'">
      <input
        v-model="search"
        type="search"
        class="form-control form-control-sm mb-2"
        :placeholder="$t('settings.footerLinks.searchIcons')"
        :aria-label="$t('settings.footerLinks.searchIcons')"
      >
      <div
        v-if="iconNames === null"
        class="footer-icon-picker-hint"
      >
        {{ $t('common.loading') }}
      </div>
      <div
        v-else
        class="footer-icon-picker-grid"
      >
        <BasicButton
          v-for="icon in shownIcons"
          :key="icon"
          class="footer-icon-picker-item"
          :class="{ selected: modelValue === icon }"
          :title="iconTitle(icon)"
          @click="$emit('update:modelValue', icon)"
        >
          <FooterLinkIcon :icon="icon" :size="18" />
        </BasicButton>
      </div>
      <div class="footer-icon-picker-hint">
        <span v-if="iconNames && !shownIcons.length">{{ $t('common.noMatches') }}</span>
        <span v-else-if="matching.length > shownIcons.length">
          {{ $t('settings.footerLinks.moreIcons', { shown: shownIcons.length, total: matching.length }) }}
        </span>
      </div>
    </div>

    <!-- Upload: the shared drop zone; the image goes to "My icons" and is chosen right away -->
    <div v-else-if="activeTab === 'upload'">
      <FileDropzone
        ref="dropzone"
        :accept="uploadTypes.join(',')"
        :hint="$t('settings.footerLinks.uploadHint', { size: maxKb })"
        :disabled="libraryFull"
        @change="onFile"
      />
      <div
        v-if="libraryFull"
        class="footer-icon-picker-hint"
      >
        {{ $t('settings.footerLinks.libraryFull', { max: maxCustom }) }}
      </div>
      <div
        v-if="uploadError"
        class="invalid-feedback d-block"
      >
        {{ uploadError }}
      </div>
    </div>

    <!-- My icons: everything uploaded before -->
    <div v-else>
      <div
        v-if="!customIcons.length"
        class="footer-icon-picker-hint"
      >
        {{ $t('settings.footerLinks.noCustomIcons') }}
      </div>
      <div
        v-else
        class="footer-icon-picker-grid"
      >
        <div
          v-for="icon in customIcons"
          :key="icon"
          class="footer-icon-picker-own"
        >
          <BasicButton
            class="footer-icon-picker-item"
            :class="{ selected: modelValue === icon }"
            :title="$t('settings.footerLinks.chooseIcon')"
            @click="$emit('update:modelValue', icon)"
          >
            <FooterLinkIcon :icon="icon" :size="20" />
          </BasicButton>
          <BasicButton
            v-if="!usedIcons.includes(icon)"
            class="footer-icon-picker-remove"
            text=""
            icon="x"
            :title="$t('settings.footerLinks.removeIcon')"
            @click="$emit('remove-icon', icon)"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import BasicButton from "@/basic/Button.vue";
import FileDropzone from "@/basic/form/FileDropzone.vue";
import FooterLinkIcon from "@/basic/icon/FooterLinkIcon.vue";
import { BRAND_ICONS, ICON_UPLOAD_TYPES, MAX_CUSTOM_ICONS, MAX_ICON_BYTES } from "@/assets/footerLinks.js";

/** How many icons the grid shows at once; the search narrows the rest down */
const GRID_LIMIT = 120;

/**
 * Icon choice of one footer link, in three tabs:
 * - Standard: Bootstrap icons with the logos of well-known sites (and CARE's "DOCS") first
 * - Upload: PNG, JPEG, WebP or SVG up to 50 KB via the shared drop zone
 * - My icons: the uploaded images, reusable for every link; unused ones can be removed
 *
 * v-model: the icon (`bi:name`, `care:docs` or a data URL).
 * Emits `upload` with a new data URL and `remove-icon` to drop one from "My icons".
 */
export default {
  name: "FooterIconPicker",
  components: { BasicButton, FileDropzone, FooterLinkIcon },
  props: {
    modelValue: { type: String, default: "" },
    /** Uploaded images ("My icons") */
    customIcons: { type: Array, default: () => [] },
    /** Images some link uses; they cannot be removed */
    usedIcons: { type: Array, default: () => [] },
  },
  emits: ["update:modelValue", "upload", "remove-icon"],
  data() {
    return {
      activeTab: this.modelValue.startsWith("data:") ? "mine" : "standard",
      search: "",
      iconNames: null,
      uploadError: "",
    };
  },
  computed: {
    tabs() {
      return [
        { key: "standard", label: this.$t("settings.footerLinks.tabStandard") },
        { key: "upload", label: this.$t("settings.footerLinks.tabUpload") },
        { key: "mine", label: this.$t("settings.footerLinks.tabMine", { count: this.customIcons.length }) },
      ];
    },
    /** Brand logos first, then all other Bootstrap icons */
    allIcons() {
      if (!this.iconNames) return [];
      const brands = new Set(BRAND_ICONS);
      return [...BRAND_ICONS, ...this.iconNames.map((name) => "bi:" + name).filter((icon) => !brands.has(icon))];
    },
    matching() {
      const term = this.search.trim().toLowerCase().replace(/\s+/g, "-");
      return term ? this.allIcons.filter((icon) => this.iconTitle(icon).includes(term)) : this.allIcons;
    },
    shownIcons() {
      return this.matching.slice(0, GRID_LIMIT);
    },
    uploadTypes() {
      return ICON_UPLOAD_TYPES;
    },
    maxKb() {
      return Math.round(MAX_ICON_BYTES / 1024);
    },
    maxCustom() {
      return MAX_CUSTOM_ICONS;
    },
    libraryFull() {
      return this.customIcons.length >= MAX_CUSTOM_ICONS;
    },
  },
  async mounted() {
    // ~2000 names, loaded only when the picker opens
    const icons = await import("bootstrap-icons/font/bootstrap-icons.json");
    this.iconNames = Object.keys(icons.default || icons).sort();
  },
  methods: {
    /** "bi:github" → "github", "care:docs" → "docs" (also what the search matches) */
    iconTitle(icon) {
      return icon.split(":")[1] || icon;
    },
    onFile(file) {
      this.uploadError = "";
      if (!file) return;
      if (!ICON_UPLOAD_TYPES.includes(file.type)) {
        this.uploadError = this.$t("settings.footerLinks.uploadWrongType");
        return;
      }
      if (file.size > MAX_ICON_BYTES) {
        this.uploadError = this.$t("settings.footerLinks.uploadTooLarge", { size: this.maxKb });
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        this.$emit("upload", String(reader.result));
        this.$refs.dropzone?.clear();
        this.activeTab = "mine";
      };
      reader.onerror = () => { this.uploadError = this.$t("settings.footerLinks.uploadFailed"); };
      reader.readAsDataURL(file);
    },
  },
};
</script>

<style scoped>
.footer-icon-picker {
  padding: .75rem;
  border: 1px solid var(--bs-border-color);
  border-radius: var(--care-radius-md);
  background: var(--bs-tertiary-bg);
}

.footer-icon-picker-tabs {
  display: flex;
  gap: .25rem;
  margin-bottom: .6rem;
}

.footer-icon-picker-tab {
  border: 0;
  border-radius: var(--care-radius-pill);
  color: var(--bs-secondary-color);
}

.footer-icon-picker-tab.active {
  color: var(--care-primary);
  background: color-mix(in srgb, var(--care-primary) 14%, transparent);
}

.footer-icon-picker-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(38px, 1fr));
  gap: 4px;
  max-height: 13rem;
  padding: 2px;
  overflow-y: auto;
  scrollbar-width: thin;
}

.footer-icon-picker-item {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 38px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--care-radius-sm);
  color: var(--bs-body-color);
}

.footer-icon-picker-item:hover {
  background: var(--bs-secondary-bg);
}

.footer-icon-picker-item.selected {
  border-color: var(--care-primary);
  color: var(--care-primary);
  background: color-mix(in srgb, var(--care-primary) 12%, transparent);
}

/* An uploaded icon with a small remove badge in its corner */
.footer-icon-picker-own {
  position: relative;
}

.footer-icon-picker-remove {
  position: absolute;
  top: -4px;
  right: -4px;
  display: none;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: var(--bs-secondary-bg);
  color: var(--bs-secondary-color);
  font-size: .75rem;
}

.footer-icon-picker-own:hover .footer-icon-picker-remove,
.footer-icon-picker-remove:focus-visible {
  display: inline-flex;
}

.footer-icon-picker-remove:hover {
  background: var(--bs-danger);
  color: #fff;
}

.footer-icon-picker-hint {
  margin-top: .4rem;
  color: var(--bs-secondary-color);
  font-size: .75rem;
}
</style>
