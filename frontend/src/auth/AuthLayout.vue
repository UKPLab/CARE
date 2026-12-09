<template>
  <main class="auth-page" :style="clockStyle">
    <!-- Desk objects around the centered box -->
    <AuthDeskScene />

    <div class="auth-stage">
      <div class="auth-shell">
        <div class="auth-card-wrap">
          <div class="card auth-card">
            <div class="auth-card-main">
              <LogoSvg class="auth-mobile-logo" :height="44" />
              <div class="card-header d-flex justify-content-between align-items-center">
                <h1 class="card-title">
                  {{ title }}
                </h1>
                <slot name="header-action" />
              </div>
              <div class="card-body">
                <slot />
              </div>
              <!-- Always rendered: fills the space under the form, its content sits at the bottom -->
              <div class="auth-card-foot">
                <slot name="card-footer" />
              </div>
            </div>
            <AuthBrandPanel :intro="intro" />
          </div>
        </div>
      </div>
    </div>

    <AppFooter class="auth-page-footer" />
  </main>
</template>

<script>
/**
 * Shared frame for the signed-out pages: one wide box in the middle of the page
 * (form on the left, logo with dot grid and glow on the right: AuthBrandPanel), desk objects
 * around it (AuthDeskScene) and the app footer at the bottom of the page.
 * Field rows written as label/col-md-* pairs are stacked so pages keep their markup.
 *
 * With `intro` the right half shows a short platform intro instead of the big logo.
 * On a page switch the logo morphs between both places (see auth-brand-logo below).
 *
 * @slot default - Card body
 * @slot header-action - Link or button next to the title
 * @slot card-footer - Small links and notes at the very bottom of the form half (e.g. docs, feedback, version)
 *
 * @author Mohammad Sherif
 */
import LogoSvg from "@/basic/icon/LogoSvg.vue";
import AppFooter from "@/basic/navigation/AppFooter.vue";
import AuthDeskScene from "@/auth/AuthDeskScene.vue";
import AuthBrandPanel from "@/auth/AuthBrandPanel.vue";

export default {
  name: "AuthLayout",
  components: { LogoSvg, AppFooter, AuthDeskScene, AuthBrandPanel },
  props: {
    title: {
      type: String,
      required: true,
    },
    /** Right half shows a short platform intro (register) instead of the big logo */
    intro: {
      type: Boolean,
      required: false,
      default: false,
    },
  },
  data() {
    return {
      /**
       * Every auth page mounts its own layout, so the decoration animations would restart
       * at zero on each page switch and the objects would jump. A negative delay of the time
       * since page load puts all of them on one shared timeline: the new page continues
       * exactly where the old one was.
       */
      clockStyle: { "--auth-clock": `${-(performance.now() / 1000).toFixed(3)}s` },
    };
  },
};
</script>

<style scoped>
.auth-page {
  --auth-glow-warm: color-mix(in srgb, #ffd966 55%, transparent);
  position: relative;
  display: grid;
  grid-template-rows: 1fr auto;
  height: 100vh;
  overflow-x: hidden;
  overflow-y: auto;
  /* The register form is taller than the login one. Without a reserved gutter a classic
     scrollbar appears only on register, the content gets narrower and the centered
     logo/card shift sideways on every switch. */
  scrollbar-gutter: stable;
  background:
    radial-gradient(ellipse at 50% 40%, color-mix(in srgb, var(--care-primary) 7%, transparent), transparent 60%),
    var(--bs-tertiary-bg);
}

html[data-bs-theme="dark"] .auth-page {
  --auth-glow-warm: rgba(var(--care-violet-rgb), .32);
}

/* The box top sits at the same place on every page, whatever the body height,
   so switching pages never moves it. The top offset centers the 540px box on
   tall screens and never goes below 120px. */
.auth-stage {
  position: relative;
  z-index: 1;
  display: grid;
  justify-items: center;
  align-content: start;
  padding: max(120px, calc(50vh - 300px)) 24px 24px;
}

.auth-shell {
  display: grid;
  gap: 14px;
  width: 100%;
  max-width: 980px;
}

.auth-card-wrap {
  position: relative;
  width: 100%;
}

.auth-card {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.05fr);
  width: 100%;
  min-height: 540px;
  overflow: hidden;
  border-radius: 22px; /* rounder than the scale on purpose: the welcome card */
  border-color: color-mix(in srgb, var(--care-primary) 12%, var(--bs-border-color));
  /* --care-primary follows the theme: blue glow in light, accent in dark */
  box-shadow:
    var(--care-shadow-3),
    0 40px 80px -40px color-mix(in srgb, var(--care-primary) 35%, transparent);
  view-transition-name: auth-card;
}

html[data-bs-theme="dark"] .auth-card {
  box-shadow:
    var(--care-shadow-3),
    0 40px 80px -40px color-mix(in srgb, var(--care-primary) 16%, transparent);
}

/* Named separately so the frame snapshot holds only background, border and shadow */
.auth-card-main > .card-header {
  view-transition-name: auth-card-header;
}

.auth-card-main > .card-body {
  view-transition-name: auth-card-body;
}

/* Header pinned to the top of the half, so the title and the header action stay in
   the same place on every page whatever the body height. .auth-card-foot takes the
   rest and puts its content at the very bottom. */
.auth-card-main {
  display: flex;
  flex-direction: column;
  padding: 52px 52px 22px;
}

.auth-card-foot {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  gap: 2px;
  padding-top: 24px;
  font-size: .75rem;
  text-align: center;
  color: var(--bs-secondary-color);
}

.auth-card .card-header {
  padding: 0 0 20px;
  background: transparent;
  border-bottom: 0;
}

.auth-card .card-title {
  margin: 0;
  font-size: 1.6rem;
  font-weight: 600;
  letter-spacing: -.01em;
}

.auth-card .card-body {
  padding: 0;
}

.auth-card :deep([class*="col-md-"]) {
  flex: 0 0 100%;
  width: 100%;
  margin-left: 0;
  text-align: start;
}

.auth-card :deep(.col-form-label) {
  padding-bottom: .25rem;
  font-size: .875rem;
  font-weight: 500;
}

.auth-card :deep(.form-control) {
  padding: .6rem .85rem;
  border-radius: var(--care-radius-md);
}

.auth-card :deep(.btn-primary) {
  padding-block: .6rem;
  border-radius: var(--care-radius-md);
}

/* LogoSvg sets display inline, so the hide needs !important */
.auth-mobile-logo {
  display: none !important;
}

/* ---------- Footer ---------- */

.auth-page-footer {
  position: relative;
  z-index: 1;
  padding: 8px 16px 16px;
}

/* ---------- Smaller screens ---------- */

/* Phones: no room for two halves, the form stays in the box with a small logo on top */
@media (max-width: 760px) {
  .auth-stage {
    padding: 120px 16px 16px;
  }

  .auth-shell {
    max-width: 440px;
  }

  .auth-card {
    grid-template-columns: 1fr;
    min-height: 0;
    border-radius: var(--care-radius-2xl);
  }

  .auth-card-main {
    padding: 28px 24px;
  }

  .auth-card .card-title {
    font-size: 1.3rem;
  }

  /* Own View Transition layer. Otherwise it sits in the auth-card snapshot, which is
     stretched from the old card height to the new one during the switch (login and
     register have different heights here), so the logo got squashed and jumped. */
  .auth-mobile-logo {
    display: block !important;
    margin: 0 auto 20px;
    view-transition-name: auth-mobile-logo;
  }
}
</style>

<style>
/* View Transition between auth pages (see auth/authTransition.js). Must be global,
   the pseudo-elements live on the document root.
   - auth-card: the empty frame. Only the new snapshot is shown, stretched to the
     animated size, so the shadow moves with the card instead of being clipped or
     cross-faded.
   - auth-card-header: same layout on both pages, short cross-fade of the title.
   - auth-card-body: old content leaves quickly, new content slides in after it. */
html {
  --auth-shift-out: -24px;
  --auth-shift-in: 24px;
}

html[data-auth-direction="back"] {
  --auth-shift-out: 24px;
  --auth-shift-in: -24px;
}

::view-transition-group(auth-card),
::view-transition-group(auth-card-header),
::view-transition-group(auth-card-body) {
  animation-duration: .55s;
  animation-timing-function: var(--care-ease);
}

::view-transition-old(auth-card) {
  display: none;
}

/* Decoration around the box: same place and phase on both pages, so only the live
   new state is shown and nothing moves or fades during the switch. */
::view-transition-old(auth-scene) {
  display: none;
}

::view-transition-new(auth-scene),
::view-transition-group(auth-scene) {
  animation: none;
}

/* Phone logo: same place on every page, so it just stays put during the switch */
::view-transition-old(auth-mobile-logo) {
  display: none;
}

::view-transition-new(auth-mobile-logo),
::view-transition-group(auth-mobile-logo) {
  animation: none;
}

/* auth-brand-logo: big centered logo (login) <-> small logo in the corner (register).
   Both snapshots have the same aspect, so the morph reads as one logo flying and scaling. */
::view-transition-group(auth-brand-logo) {
  animation-duration: .75s;
  animation-timing-function: cubic-bezier(.65, 0, .2, 1);
}

::view-transition-old(auth-brand-logo),
::view-transition-new(auth-brand-logo) {
  height: 100%;
  animation-duration: .75s;
}

/* auth-brand-intro: arriving, the intro is shown live and its parts come in one after
   another (animations in the scoped styles). Leaving, it fades out softly while the
   logo flies back to the center.
   Firefox paints a new snapshot at its bitmap size for a frame when the image has
   no explicit box, so the heading jumps larger and snaps back. Pin the group and
   both images to the element's box. */
::view-transition-group(auth-brand-intro) {
  animation: none;
}

::view-transition-new(auth-brand-intro) {
  width: 100%;
  height: 100%;
  animation: none;
}

::view-transition-old(auth-brand-intro) {
  width: 100%;
  height: 100%;
  animation: auth-intro-out .35s cubic-bezier(.4, 0, 1, 1) both;
}

@keyframes auth-intro-out {
  to {
    opacity: 0;
    transform: translateY(10px);
    filter: blur(6px);
  }
}

::view-transition-new(auth-card) {
  height: 100%;
  animation: none;
}

::view-transition-old(auth-card-header),
::view-transition-new(auth-card-header) {
  animation-duration: .3s;
}

::view-transition-old(auth-card-body) {
  animation: auth-content-out .2s cubic-bezier(.4, 0, 1, 1) both;
}

::view-transition-new(auth-card-body) {
  animation: auth-content-in .45s .15s var(--care-ease) both;
}

@keyframes auth-content-out {
  to {
    opacity: 0;
    transform: translateX(var(--auth-shift-out));
  }
}

@keyframes auth-content-in {
  from {
    opacity: 0;
    transform: translateX(var(--auth-shift-in));
  }
}
</style>
