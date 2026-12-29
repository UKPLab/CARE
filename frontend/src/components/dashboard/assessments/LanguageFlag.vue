<template>
  <img
    v-if="source"
    class="language-flag"
    :src="source"
    :alt="label"
    width="20"
    height="14"
    :data-flag="code"
  >
  <span
    v-else
    class="language-flag language-flag--unknown"
    :data-flag="code"
  >{{ code.toUpperCase() }}</span>
</template>

<script>
/**
 * Flag of a content language (en → United Kingdom, de → Germany, fr → France), drawn from the SVG files in
 * `assets/flags` so it looks the same on every system (Windows does not draw the flag emojis). The flags share one
 * size; a language without a flag shows its code instead.
 *
 * @author Eyad Mohamed
 */
import flagGb from "@/assets/flags/gb.svg";
import flagDe from "@/assets/flags/de.svg";
import flagFr from "@/assets/flags/fr.svg";

const FLAGS = { en: flagGb, de: flagDe, fr: flagFr };

export default {
  name: "LanguageFlag",
  props: {
    /** Language code */
    code: { type: String, required: true },
    /** Accessible name of the flag; empty when the language name is shown next to it */
    label: { type: String, default: "" },
  },
  computed: {
    source() {
      return FLAGS[this.code] ?? null;
    },
  },
};
</script>

<style scoped>
.language-flag {
  display: inline-block;
  flex-shrink: 0;
  width: 20px;
  height: 14px;
  object-fit: cover;
  border-radius: 2px;
  box-shadow: 0 0 0 1px rgba(var(--bs-emphasis-color-rgb), 0.15);
  vertical-align: -2px;
}
.language-flag--unknown {
  font-size: 0.6rem;
  line-height: 14px;
  text-align: center;
  background: var(--bs-secondary-bg);
}
</style>
