<template>
  <div class="footer-links-editor w-100">
    <!-- Preview as in the footer: one slot per possible link, free slots add a link -->
    <div
      class="footer-links-preview"
      :aria-label="$t('settings.footerLinks.preview')"
    >
      <span
        v-for="(link, index) in links"
        :key="'p' + index"
        class="footer-links-preview-slot"
        :title="link.title || link.url"
      >
        <FooterLinkIcon :icon="link.icon" :size="20" />
      </span>
      <BasicButton
        v-for="slot in freeSlots"
        :key="'free' + slot"
        class="footer-links-preview-slot is-free"
        text=""
        icon="plus-lg"
        :title="$t('settings.footerLinks.add', { count: links.length, max: maxLinks })"
        @click="add"
      />
    </div>

    <ol class="footer-links-list">
      <li
        v-for="(link, index) in links"
        :key="index"
        class="footer-link-row"
      >
        <div class="footer-link-fields">
          <BasicButton
            class="footer-link-icon-btn"
            :class="{ 'is-open': openPicker === index, 'is-invalid': hasError(index, 'icon') }"
            :title="$t('settings.footerLinks.chooseIcon')"
            :aria-expanded="openPicker === index ? 'true' : 'false'"
            @click="openPicker = openPicker === index ? null : index"
          >
            <FooterLinkIcon :icon="link.icon" :size="20" />
          </BasicButton>
          <input
            :value="link.title"
            type="text"
            class="form-control footer-link-title"
            :class="{ 'is-invalid': hasError(index, 'title') }"
            :maxlength="maxTitle"
            :placeholder="$t('settings.footerLinks.titlePlaceholder')"
            :aria-label="$t('settings.footerLinks.titlePlaceholder')"
            @input="updateLink(index, { title: $event.target.value })"
          >
          <input
            :value="link.url"
            type="url"
            class="form-control footer-link-url"
            :class="{ 'is-invalid': hasError(index, 'url') }"
            :placeholder="$t('settings.footerLinks.urlPlaceholder')"
            :aria-label="$t('settings.footerLinks.url')"
            @input="updateLink(index, { url: $event.target.value })"
          >
          <div class="footer-link-actions">
            <BasicButton
              class="footer-link-action"
              text=""
              icon="arrow-up"
              :title="$t('settings.footerLinks.moveUp')"
              :disabled="index === 0"
              @click="move(index, -1)"
            />
            <BasicButton
              class="footer-link-action"
              text=""
              icon="arrow-down"
              :title="$t('settings.footerLinks.moveDown')"
              :disabled="index === links.length - 1"
              @click="move(index, 1)"
            />
            <BasicButton
              class="footer-link-action is-danger"
              text=""
              icon="trash"
              :title="$t('settings.footerLinks.remove')"
              @click="remove(index)"
            />
          </div>
        </div>
        <div
          v-if="errorsOf(index).length"
          class="invalid-feedback d-block"
        >
          {{ errorsOf(index).map(errorText).join(' ') }}
        </div>
        <FooterIconPicker
          v-if="openPicker === index"
          class="mt-2"
          :model-value="link.icon"
          :custom-icons="myIcons"
          :used-icons="usedImages"
          @update:model-value="updateLink(index, { icon: $event })"
          @upload="upload(index, $event)"
          @remove-icon="removeIcon"
        />
      </li>
    </ol>

    <div class="footer-links-footer">
      <BasicButton
        class="btn-sm btn-outline-primary"
        icon="plus-lg"
        :text="$t('settings.footerLinks.add', { count: links.length, max: maxLinks })"
        :disabled="links.length >= maxLinks"
        @click="add"
      />
      <BasicButton
        class="btn-sm btn-outline-secondary"
        :text="$t('common.reset')"
        :title="$t('settings.footerLinks.resetHint')"
        @click="reset"
      />
    </div>
  </div>
</template>

<script>
import BasicButton from "@/basic/Button.vue";
import FooterLinkIcon from "@/basic/icon/FooterLinkIcon.vue";
import FooterIconPicker from "./FooterIconPicker.vue";
import {
  DEFAULT_FOOTER_LINKS, MAX_CUSTOM_ICONS, MAX_FOOTER_LINKS, MAX_TITLE_LENGTH, iconKind, linkErrors,
  parseFooterSetting,
} from "@/assets/footerLinks.js";

/**
 * Editor of the setting app.footer.links: up to 5 links, each with an icon (standard icon,
 * uploaded image or CARE's "DOCS"), a title (tooltip) and an address; links can be reordered.
 * Uploaded images are kept in "My icons" for reuse.
 * v-model: the setting value, JSON `{links, icons}`. The server checks it again on save.
 */
export default {
  name: "FooterLinksEditor",
  components: { BasicButton, FooterLinkIcon, FooterIconPicker },
  props: {
    modelValue: { type: String, default: "" },
  },
  emits: ["update:modelValue"],
  data() {
    return {
      openPicker: null,
      // A link stays without error marks until something was typed into it
      touched: new Set(),
    };
  },
  computed: {
    setting() {
      return parseFooterSetting(this.modelValue) ?? { links: [], icons: [] };
    },
    links() {
      return this.setting.links;
    },
    /** Images used by links (also ones uploaded before "My icons" existed) */
    usedImages() {
      return this.links.map((link) => link.icon).filter((icon) => iconKind(icon) === "image");
    },
    /** Library plus images in use, newest first, without duplicates */
    myIcons() {
      return [...new Set([...this.setting.icons, ...this.usedImages])];
    },
    freeSlots() {
      return Math.max(0, MAX_FOOTER_LINKS - this.links.length);
    },
    maxLinks() {
      return MAX_FOOTER_LINKS;
    },
    maxTitle() {
      return MAX_TITLE_LENGTH;
    },
  },
  methods: {
    emit(changes) {
      this.$emit("update:modelValue", JSON.stringify({ ...this.setting, ...changes }));
    },
    updateLink(index, changes) {
      this.touched.add(index);
      this.emit({ links: this.links.map((link, i) => (i === index ? { ...link, ...changes } : link)) });
    },
    /** New image: into "My icons" (front) and onto the link */
    upload(index, dataUrl) {
      const icons = [dataUrl, ...this.setting.icons.filter((icon) => icon !== dataUrl)].slice(0, MAX_CUSTOM_ICONS);
      this.touched.add(index);
      this.emit({
        icons,
        links: this.links.map((link, i) => (i === index ? { ...link, icon: dataUrl } : link)),
      });
    },
    removeIcon(dataUrl) {
      this.emit({ icons: this.setting.icons.filter((icon) => icon !== dataUrl) });
    },
    add() {
      if (this.links.length >= MAX_FOOTER_LINKS) return;
      this.emit({ links: [...this.links, { title: "", url: "", icon: "bi:link-45deg" }] });
      this.openPicker = this.links.length;
    },
    remove(index) {
      this.openPicker = null;
      this.touched = new Set();
      this.emit({ links: this.links.filter((_, i) => i !== index) });
    },
    move(index, direction) {
      const target = index + direction;
      if (target < 0 || target >= this.links.length) return;
      const links = [...this.links];
      [links[index], links[target]] = [links[target], links[index]];
      this.openPicker = null;
      this.touched = new Set();
      this.emit({ links });
    },
    /** Default links again; "My icons" stay */
    reset() {
      this.openPicker = null;
      this.touched = new Set();
      this.emit({ links: DEFAULT_FOOTER_LINKS.map((link) => ({ ...link })) });
    },
    errorsOf(index) {
      return this.touched.has(index) ? linkErrors(this.links[index]) : [];
    },
    /** @param {"url"|"icon"|"title"} error */
    errorText(error) {
      if (error === "url") return this.$t("settings.footerLinks.errors.url");
      if (error === "icon") return this.$t("settings.footerLinks.errors.icon");
      return this.$t("settings.footerLinks.errors.title");
    },
    hasError(index, field) {
      return this.errorsOf(index).includes(field);
    },
  },
};
</script>

<style scoped>
/* As wide as its five slots, like the footer itself */
.footer-links-preview {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-bottom: .75rem;
  padding: 6px 10px;
  /* Same dashed outline as the shared drop zone: visible on the light card too */
  border: 1.5px dashed color-mix(in srgb, var(--care-primary) 40%, var(--bs-border-color));
  border-radius: var(--care-radius-pill);
  color: var(--bs-secondary-color);
}

.footer-links-preview-slot {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border-radius: 50%;
}

/* A free place: a quiet plus that adds a link */
.footer-links-preview-slot.is-free {
  border: 1.5px dashed color-mix(in srgb, var(--care-primary) 60%, var(--bs-border-color));
  color: var(--bs-secondary-color);
  background: transparent;
}

.footer-links-preview-slot.is-free:hover,
.footer-links-preview-slot.is-free:focus-visible {
  border-color: var(--care-primary);
  color: var(--care-primary);
}

.footer-links-list {
  display: flex;
  flex-direction: column;
  gap: .6rem;
  margin: 0 0 .75rem;
  padding: 0;
  list-style: none;
}

.footer-link-row {
  padding: .6rem;
  border: 1px solid var(--bs-border-color);
  border-radius: var(--care-radius-md);
  background: var(--bs-body-bg);
}

.footer-link-fields {
  display: flex;
  align-items: center;
  gap: .5rem;
}

.footer-link-icon-btn {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  padding: 0;
  border: 1px solid var(--bs-border-color);
  border-radius: var(--care-radius-md);
  color: var(--bs-body-color);
}

.footer-link-icon-btn:hover,
.footer-link-icon-btn.is-open {
  border-color: var(--care-primary);
  color: var(--care-primary);
}

.footer-link-icon-btn.is-invalid {
  border-color: var(--bs-form-invalid-border-color);
}

.footer-link-title {
  flex: 0 1 11rem;
  min-width: 0;
}

.footer-link-url {
  flex: 1 1 auto;
  min-width: 0;
}

.footer-link-actions {
  display: flex;
  flex: none;
  gap: 2px;
}

/* Plain icon buttons without a frame */
.footer-link-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: var(--care-radius-sm);
  color: var(--bs-secondary-color);
  background: transparent;
}

.footer-link-action:hover:not(:disabled) {
  color: var(--bs-body-color);
  background: var(--bs-secondary-bg);
}

.footer-link-action.is-danger:hover:not(:disabled) {
  color: var(--bs-danger);
}

/* Not possible right now (first / last link): a faded icon, nothing that invites a click */
.footer-link-action:disabled {
  border: 0;
  background: transparent;
  color: var(--bs-secondary-color);
  opacity: .25;
}

.footer-links-footer {
  display: flex;
  gap: .5rem;
}

/* Narrow settings column: title and address get their own line */
@media (max-width: 575.98px) {
  .footer-link-fields {
    flex-wrap: wrap;
  }

  .footer-link-title,
  .footer-link-url {
    flex: 1 1 100%;
  }
}
</style>
