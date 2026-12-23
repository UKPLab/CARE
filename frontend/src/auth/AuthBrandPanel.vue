<template>
  <div class="auth-card-brand" :class="{ 'auth-card-brand--intro': intro }">
    <span class="auth-brand-glow auth-brand-glow--primary" aria-hidden="true"></span>
    <span class="auth-brand-glow auth-brand-glow--accent" aria-hidden="true"></span>
    <span class="auth-brand-ring" aria-hidden="true"></span>
    <!-- Same element in both modes: the page switch morphs it from the big
         centered logo to the small one in the corner and back -->
    <LogoSvg
      class="auth-brand-logo"
      aria-hidden="true"
      :width="intro ? null : 240"
      :height="intro ? 38 : null"
    />
    <div v-if="intro" class="auth-intro">
      <h2 class="auth-intro-title">{{ $t('auth.registerIntro.title') }}</h2>
      <p class="auth-intro-subtitle">{{ $t('auth.registerIntro.subtitle') }}</p>
      <ol class="auth-intro-steps">
        <li
          v-for="(step, index) in introSteps"
          :key="step.key"
          class="auth-intro-step"
          :style="{ '--i': index }"
        >
          <span class="auth-intro-icon" aria-hidden="true">
            <LoadIcon :icon-name="step.icon" :size="17" />
          </span>
          <span class="auth-intro-text">
            <strong>{{ $t(`auth.registerIntro.steps.${step.key}.title`) }}</strong>
            <span>{{ $t(`auth.registerIntro.steps.${step.key}.text`) }}</span>
          </span>
        </li>
      </ol>
    </div>
  </div>
</template>

<script>
/**
 * Right half of the box on the signed-out pages: the logo on a dot grid with two soft glows
 * and a slow ring. With `intro` (register) the logo sits in the corner and a short platform
 * intro fills the half. The logo morphs between both places on a page switch (View
 * Transition name auth-brand-logo, global styles in AuthLayout).
 *
 * @author Mohammad Sherif
 */
import LogoSvg from "@/basic/icon/LogoSvg.vue";
import LoadIcon from "@/basic/Icon.vue";

export default {
  name: "AuthBrandPanel",
  components: { LogoSvg, LoadIcon },
  props: {
    /** Short platform intro (register) instead of the big logo */
    intro: {
      type: Boolean,
      required: false,
      default: false,
    },
  },
  data() {
    return {
      /** The core workflow of the platform, shown in the intro. Kept generic on purpose. */
      introSteps: [
        { key: "read", icon: "book" },
        { key: "annotate", icon: "highlighter" },
        { key: "write", icon: "pencil-square" },
        { key: "assess", icon: "clipboard-check" },
      ],
    };
  },
};
</script>

<style scoped>
/* ---------- Right half: dot grid, two soft glows and a slow ring behind the logo ---------- */

.auth-card-brand {
  position: relative;
  isolation: isolate;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border-left: 1px solid var(--bs-border-color);
  background:
    linear-gradient(155deg, color-mix(in srgb, var(--care-primary) 7%, var(--bs-body-bg)), var(--bs-body-bg) 65%);
}

.auth-card-brand::before {
  content: "";
  position: absolute;
  inset: 0;
  z-index: -1;
  background-image: radial-gradient(circle, color-mix(in srgb, var(--care-primary) 45%, transparent) 1.1px, transparent 1.2px);
  background-size: 22px 22px;
  mask-image: radial-gradient(circle at 50% 50%, #000 0%, transparent 72%);
}

.auth-brand-glow {
  position: absolute;
  z-index: -1;
  border-radius: 50%;
  filter: blur(46px);
}

.auth-brand-glow--primary {
  width: 340px;
  height: 340px;
  top: calc(50% - 210px);
  left: calc(50% - 200px);
  background: color-mix(in srgb, var(--care-primary) 30%, transparent);
}

.auth-brand-glow--accent {
  width: 240px;
  height: 240px;
  top: calc(50% - 40px);
  left: calc(50% - 20px);
  background: var(--auth-glow-warm);
}

.auth-brand-ring {
  position: absolute;
  z-index: -1;
  top: calc(50% - 165px);
  left: calc(50% - 165px);
  width: 330px;
  height: 330px;
  border-radius: 50%;
  border: 1px dashed color-mix(in srgb, var(--care-primary) 28%, transparent);
  animation: auth-ring-spin 60s linear infinite;
  animation-delay: var(--auth-clock, 0s);
  animation-play-state: var(--care-decor-state, running);
}

.auth-brand-ring::after {
  content: "";
  position: absolute;
  inset: -46px;
  border-radius: 50%;
  border: 1px solid color-mix(in srgb, var(--care-primary) 12%, transparent);
}

/* Small dot that travels on the dashed ring */
.auth-brand-ring::before {
  content: "";
  position: absolute;
  top: -5px;
  left: calc(50% - 5px);
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--care-primary);
  box-shadow: 0 0 12px 2px color-mix(in srgb, var(--care-primary) 55%, transparent);
}

.auth-brand-logo {
  position: relative;
  max-width: 70%;
  height: auto;
  filter: drop-shadow(0 18px 24px rgb(var(--care-shadow-rgb) / .16));
}

html[data-bs-theme="dark"] .auth-brand-logo {
  filter: drop-shadow(0 18px 28px rgb(0 0 0 / .5));
}

/* Own layer on page switches: the browser morphs it between the big centered
   logo (login) and the small one in the corner (register intro). */
.auth-brand-logo {
  view-transition-name: auth-brand-logo;
}

/* ---------- Intro mode (register): logo in the corner, platform intro below ---------- */

.auth-card-brand--intro {
  flex-direction: column;
  align-items: stretch;
  justify-content: flex-start;
  padding: 40px 44px 36px;
}

/* Explicit size: the logo keeps the aspect of the big one, so the morph is a clean scale */
.auth-card-brand--intro .auth-brand-logo {
  align-self: flex-start;
  width: 81px;
  height: 38px;
  max-width: none;
  filter: drop-shadow(0 6px 10px rgb(var(--care-shadow-rgb) / .14));
}

/* The ring around the big logo widens into a ripple behind the intro... */
.auth-card-brand--intro .auth-brand-ring {
  animation:
    auth-ring-spin 60s linear infinite,
    auth-ring-expand 1.1s var(--care-ease) both;
  animation-delay: var(--auth-clock, 0s), 0s;
  animation-play-state: var(--care-decor-state, running), running;
}

/* ...and closes around the logo again when going back to the login */
html[data-auth-direction="back"] .auth-card-brand:not(.auth-card-brand--intro) .auth-brand-ring {
  animation:
    auth-ring-spin 60s linear infinite,
    auth-ring-settle .55s var(--care-ease) both;
  animation-delay: var(--auth-clock, 0s), 0s;
  animation-play-state: var(--care-decor-state, running), running;
}

.auth-intro {
  margin-block: auto;
  padding-top: 28px;
}

/* Own View Transition layer only when leaving the register page, for the soft fade-out
   (::view-transition-old(auth-brand-intro) in the global styles).
   Arriving, the intro stays in the page snapshot: a named element is shown as a separate
   snapshot image during the transition, and Firefox rasters that image on its own pixel
   grid. The block sits at a fractional y (centered by the auto margin), so when the
   transition ends and the real element replaces the image, the text jumps. */
html[data-auth-direction="back"] .auth-intro {
  view-transition-name: auth-brand-intro;
}

.auth-intro-title {
  margin: 0 0 10px;
  font-size: 1.85rem;
  font-weight: 700;
  line-height: 1.15;
  letter-spacing: -.02em;
  color: var(--bs-emphasis-color);
  animation: auth-intro-in .8s .18s var(--care-ease) both;
}

.auth-intro-subtitle {
  margin: 0 0 28px;
  font-size: .98rem;
  color: var(--bs-secondary-color);
  animation: auth-intro-in .8s .28s var(--care-ease) both;
}

/* Workflow: four steps with icon, name and one line of text */
.auth-intro-steps {
  position: relative;
  display: grid;
  gap: 14px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.auth-intro-step {
  position: relative;
  display: flex;
  align-items: center;
  gap: 14px;
  animation: auth-intro-in .7s var(--care-ease) both;
  animation-delay: calc(.4s + var(--i) * .1s);
}

.auth-intro-icon {
  position: relative;
  z-index: 1;
  display: grid;
  place-items: center;
  flex: 0 0 40px;
  width: 40px;
  height: 40px;
  border-radius: var(--care-radius-lg);
  border: 1px solid color-mix(in srgb, var(--care-primary) 22%, var(--bs-border-color));
  background: var(--bs-body-bg);
  color: var(--care-primary);
  box-shadow: 0 6px 14px -8px rgb(var(--care-shadow-rgb) / .35);
}

.auth-intro-text {
  display: grid;
  line-height: 1.3;
}

.auth-intro-text strong {
  font-size: .92rem;
  font-weight: 600;
  color: var(--bs-emphasis-color);
}

.auth-intro-text span {
  font-size: .8rem;
  color: var(--bs-secondary-color);
}

/* ---------- Motion ---------- */

@keyframes auth-ring-spin {
  to {
    rotate: 360deg;
  }
}

@keyframes auth-ring-expand {
  from {
    scale: 1;
    opacity: 1;
  }
  to {
    scale: 2.15;
    opacity: .45;
  }
}

@keyframes auth-ring-settle {
  from {
    scale: 2.15;
    opacity: .45;
  }
  to {
    scale: 1;
    opacity: 1;
  }
}

@keyframes auth-intro-in {
  from {
    opacity: 0;
    translate: 0 16px;
    filter: blur(6px);
  }
}

@media (prefers-reduced-motion: reduce) {
  .auth-brand-ring,
  .auth-card-brand--intro .auth-brand-ring,
  .auth-intro-title,
  .auth-intro-subtitle,
  .auth-intro-step {
    animation: none !important;
  }

  .auth-card-brand--intro .auth-brand-ring {
    scale: 2.15;
    opacity: .45;
  }
}

/* Phones: no room for two halves; AuthLayout shows a small logo on top of the form */
@media (max-width: 760px) {
  .auth-card-brand {
    display: none;
  }
}
</style>
