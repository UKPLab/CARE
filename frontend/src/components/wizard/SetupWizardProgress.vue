<template>
  <div v-if="displaySteps.length" class="stepper">
    <div
      v-for="(step, index) in displaySteps"
      :key="step.key"
      :class="{ active: currentStep === index }"
      :data-index="index + 1"
    >
      {{ step.title }}
    </div>
  </div>
</template>

<script>
/**
 * Steps at the top of the setup wizard
 */
export default {
  name: "SetupWizardProgress",
  props: {
    displaySteps: {type: Array, required: true},
    currentStep: {type: Number, required: true},
  },
};
</script>

<style scoped>
/* The look is the shared .stepper (global.css, section 8); here it stays in view while the page scrolls. */
.stepper {
  position: sticky;
  top: 0;
  z-index: 2;
  margin-bottom: 1.5rem;
  padding-top: 1rem;
  background: var(--bs-body-bg);
  border-bottom: 1px solid var(--bs-border-color-translucent);
}
</style>
