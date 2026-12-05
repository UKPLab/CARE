<template>
  <div class="auth-scene" aria-hidden="true">
    <span class="auth-blob auth-blob--bubble"></span>
    <span class="auth-blob auth-blob--book"></span>
    <span class="auth-blob auth-blob--pen"></span>
    <span class="auth-blob auth-blob--note"></span>
    <span class="auth-spark auth-spark--1"></span>
    <span class="auth-spark auth-spark--2"></span>
    <span class="auth-spark auth-spark--3"></span>
  </div>
</template>

<script>
/**
 * Desk objects around the box of the signed-out pages (speech bubble, notebook, pen,
 * sticky note and sparkles). Decoration only; AuthLayout places it behind its box.
 *
 * @author Mohammad Sherif
 */
export default {
  name: "AuthDeskScene",
};
</script>

<style scoped>
.auth-scene {
  position: absolute;
  inset: 0;
  z-index: 0;
  overflow: hidden;
  pointer-events: none;
  /* Own layer in the page switch: shown live, no cross-fade with the old screenshot */
  view-transition-name: auth-scene;
}

.auth-blob {
  position: absolute;
  background: color-mix(in srgb, var(--bs-primary) 34%, #fff);
  box-shadow: 0 16px 28px -10px rgba(var(--bs-primary-rgb), .35), 0 4px 10px -4px rgb(var(--care-shadow-rgb) / .16);
}

/* Speech bubble */
.auth-blob--bubble {
  top: 9vh;
  left: 5vw;
  width: 156px;
  height: 104px;
  border-radius: 32px;
  transform: rotate(-8deg);
}

.auth-blob--bubble::after {
  content: "";
  position: absolute;
  left: 28px;
  bottom: -11px;
  width: 28px;
  height: 28px;
  background: inherit;
  border-radius: 4px;
  transform: rotate(32deg);
}

/* Notebook */
.auth-blob--book {
  bottom: 14vh;
  left: 8vw;
  width: 86px;
  height: 112px;
  border-radius: 3px var(--care-radius-xl) var(--care-radius-xl) 3px;
  transform: rotate(-8deg);
}

.auth-blob--book::before {
  content: "";
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 12px;
  border-radius: 3px 0 0 3px;
  background: color-mix(in srgb, var(--bs-primary) 62%, #fff);
}

.auth-blob--book::after {
  content: "";
  position: absolute;
  top: 22px;
  right: 14px;
  left: 24px;
  height: 7px;
  background: color-mix(in srgb, var(--bs-primary) 48%, #fff);
  box-shadow: 0 16px 0 color-mix(in srgb, var(--bs-primary) 48%, #fff), 0 32px 0 color-mix(in srgb, var(--bs-primary) 48%, #fff);
  border-radius: 2px;
}

/* Pen */
.auth-blob--pen {
  top: 10vh;
  right: 8vw;
  width: 16px;
  height: 118px;
  border-radius: var(--care-radius-md);
  transform: rotate(32deg);
  background: color-mix(in srgb, var(--bs-primary) 48%, #fff);
}

.auth-blob--pen::before {
  content: "";
  position: absolute;
  left: 50%;
  bottom: -14px;
  transform: translateX(-50%);
  border-left: 8px solid transparent;
  border-right: 8px solid transparent;
  border-top: 16px solid color-mix(in srgb, var(--bs-primary) 70%, #1e3a5f);
}

.auth-blob--pen::after {
  content: "";
  position: absolute;
  top: 18px;
  left: -1px;
  right: -1px;
  height: 7px;
  border-radius: 2px;
  background: color-mix(in srgb, var(--bs-primary) 78%, #1e3a5f);
}

/* Sticky note with a folded corner and three lines */
.auth-blob--note {
  right: 6vw;
  bottom: 12vh;
  width: 104px;
  height: 104px;
  border-radius: var(--care-radius-sm) var(--care-radius-sm) 22px var(--care-radius-sm);
  transform: rotate(7deg);
  background: color-mix(in srgb, #ffd966 70%, #fff);
  box-shadow: 0 16px 28px -10px rgba(204, 160, 30, .4), 0 4px 10px -4px rgb(var(--care-shadow-rgb) / .16);
}

.auth-blob--note::before {
  content: "";
  position: absolute;
  top: 24px;
  left: 16px;
  right: 18px;
  height: 6px;
  border-radius: 2px;
  background: color-mix(in srgb, #c9a227 45%, #fff);
  box-shadow:
    0 16px 0 color-mix(in srgb, #c9a227 45%, #fff),
    0 32px 0 color-mix(in srgb, #c9a227 45%, #fff);
}

.auth-blob--note::after {
  content: "";
  position: absolute;
  right: 0;
  bottom: 0;
  width: 22px;
  height: 22px;
  border-radius: var(--care-radius-sm) 0 22px 0;
  background: color-mix(in srgb, #c9a227 40%, #fff);
}

/* Four-point sparkles */
.auth-spark {
  position: absolute;
  width: 18px;
  height: 18px;
  background: color-mix(in srgb, var(--care-primary) 55%, #fff);
  clip-path: polygon(50% 0, 62% 38%, 100% 50%, 62% 62%, 50% 100%, 38% 62%, 0 50%, 38% 38%);
  opacity: .7;
}

.auth-spark--1 {
  top: 30vh;
  left: 16vw;
}

.auth-spark--2 {
  top: 6vh;
  left: 52vw;
  width: 12px;
  height: 12px;
}

.auth-spark--3 {
  right: 17vw;
  bottom: 30vh;
  width: 14px;
  height: 14px;
}

/* ---------- Dark theme ---------- */

html[data-bs-theme="dark"] .auth-blob {
  background: color-mix(in srgb, var(--care-accent) 32%, var(--bs-body-bg));
  box-shadow: 0 18px 32px -12px rgb(0 0 0 / .7);
}

html[data-bs-theme="dark"] .auth-blob--book::before,
html[data-bs-theme="dark"] .auth-blob--book::after,
html[data-bs-theme="dark"] .auth-blob--pen,
html[data-bs-theme="dark"] .auth-blob--pen::after {
  background: color-mix(in srgb, var(--care-accent) 55%, var(--bs-body-bg));
}

html[data-bs-theme="dark"] .auth-blob--book::after {
  box-shadow:
    0 16px 0 color-mix(in srgb, var(--care-accent) 55%, var(--bs-body-bg)),
    0 32px 0 color-mix(in srgb, var(--care-accent) 55%, var(--bs-body-bg));
}

html[data-bs-theme="dark"] .auth-blob--pen::before {
  border-top-color: color-mix(in srgb, var(--care-accent) 70%, #3a3424);
}

html[data-bs-theme="dark"] .auth-blob--note {
  background: color-mix(in srgb, var(--care-accent) 45%, var(--bs-body-bg));
}

html[data-bs-theme="dark"] .auth-blob--note::before,
html[data-bs-theme="dark"] .auth-blob--note::after {
  background: color-mix(in srgb, var(--care-accent) 70%, var(--bs-body-bg));
}

html[data-bs-theme="dark"] .auth-blob--note::before {
  box-shadow:
    0 16px 0 color-mix(in srgb, var(--care-accent) 70%, var(--bs-body-bg)),
    0 32px 0 color-mix(in srgb, var(--care-accent) 70%, var(--bs-body-bg));
}

html[data-bs-theme="dark"] .auth-spark {
  background: color-mix(in srgb, var(--care-accent) 70%, transparent);
}

/* ---------- Smaller screens ---------- */

/* Less room next to the box: objects move to the corners */
@media (max-width: 1240px) {
  .auth-blob--bubble,
  .auth-blob--pen {
    top: 2vh;
  }

  .auth-blob--book,
  .auth-blob--note {
    bottom: 2vh;
  }
}

/* Phones: no room next to the box */
@media (max-width: 760px) {
  .auth-scene {
    display: none;
  }
}
</style>
