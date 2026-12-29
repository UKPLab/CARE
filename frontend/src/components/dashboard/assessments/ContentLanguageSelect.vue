<template>
  <div class="dropdown content-language">
    <BasicButton
      :id="fieldId"
      class="btn-sm btn-outline-secondary dropdown-toggle content-language-toggle"
      data-bs-toggle="dropdown"
      data-bs-popper-config='{"strategy":"fixed"}'
      aria-expanded="false"
      :title="$t('assessmentManagement.language.label')"
      :aria-label="`${label || $t('assessmentManagement.language.label')}: ${current.name}`"
    >
      <LanguageFlag :code="current.code" />
    </BasicButton>
    <ul class="dropdown-menu dropdown-menu-end">
      <li
        v-for="language in languages"
        :key="language.code"
      >
        <a
          class="dropdown-item d-flex align-items-center gap-2"
          href="#"
          :class="{ active: language.code === modelValue }"
          :data-language="language.code"
          @click.prevent="$emit('update:modelValue', language.code)"
        >
          <LanguageFlag :code="language.code" />
          <span class="flex-grow-1">{{ language.name }}</span>
          <span
            v-if="translated.includes(language.code)"
            class="text-muted small"
            :title="$t('assessmentManagement.language.translated')"
          >✓</span>
        </a>
      </li>
    </ul>
  </div>
</template>

<script>
/**
 * Compact dropdown for the content language of one multilingual field, independent of the interface language: it
 * only decides which translation that field shows. Closed it shows the flag of the selected language, opened every
 * language with flag and name. The menu is positioned `fixed` so the scrolling modal body does not cut it off.
 * Languages that already have text are marked. The flags are images (LanguageFlag), not emojis, so they show on
 * every system; the button's accessible name includes the language name.
 *
 * @author Eyad Mohamed
 */
import BasicButton from "@/basic/Button.vue";
import LanguageFlag from "@/components/dashboard/assessments/LanguageFlag.vue";
import { SUPPORTED_LOCALES } from "@/assets/locale.js";
import { CONTENT_LANGUAGES } from "@/components/dashboard/assessments/multilingual.js";

export default {
  name: "ContentLanguageSelect",
  components: { BasicButton, LanguageFlag },
  props: {
    /** Selected language code */
    modelValue: { type: String, required: true },
    /** Codes of the languages that have text */
    translated: { type: Array, default: () => [] },
    fieldId: { type: String, default: "content-language" },
    /** Accessible name of the dropdown (e.g. "Name: content language") */
    label: { type: String, default: "" },
  },
  emits: ["update:modelValue"],
  computed: {
    languages() {
      return CONTENT_LANGUAGES.map((code) => SUPPORTED_LOCALES.find((locale) => locale.code === code) ?? { code, name: code });
    },
    current() {
      return this.languages.find((language) => language.code === this.modelValue) ?? this.languages[0];
    },
  },
};
</script>

<style scoped>
.content-language {
  flex-shrink: 0;
}
/* closed: only the flag and the arrow */
.content-language-toggle {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  white-space: nowrap;
}
/* colours fade on hover, without BasicButton's drop shadow */
.content-language-toggle.btn {
  transition: color 0.2s ease, background-color 0.2s ease, border-color 0.2s ease;
}
.content-language-toggle.btn:hover:not(:disabled) {
  box-shadow: none;
}
</style>
