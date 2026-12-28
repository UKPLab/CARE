<template>
  <BasicModal
    ref="stepperModal"
    name="stepperModal"
    :size="size"
    scrollable-body
    @show="scrollToTop"
    @hide="$emit('hide')"
    @close-requested="handleCloseRequest"
  >
    <template #title>
      <slot name="title"/>
    </template>
    <template #body>
      <div v-if="!$slots['error']" class="stepper">
        <div
          v-for="(step, index) in steps"
          :key="index"
          :data-index="index + 1"
          :class="{ active: currentStep === index }"
        >
          {{ step.title }}
        </div>
      </div>
      <div ref="contentContainer" class="content-container">
        <div :key="'step-' + (currentStep + 1)">
          <template v-if="!!$slots['error']">
            <slot name="error"/>
          </template>
          <template v-else-if="$slots['step']">
            <slot name="step" :index="currentStep" :step="steps[currentStep]"/>
          </template>
          <template v-else-if="$slots['step-' + (currentStep + 1)]">
            <slot :name="'step-' + (currentStep + 1)"/>
          </template>
          <template v-else>
            <p>{{ $t('common.stepper.stepNotImplemented', { step: currentStep + 1 }) }}</p>
          </template>
        </div>
      </div>
    </template>
    <template #footer>
      <div v-if="!$slots['error']" class="btn-group">
        <slot name="buttons"/>
        <BasicButton
          v-if="currentStep !== 0"
          :title="$t('common.previous')"
          class="btn btn-secondary"
          @click="currentStep--"
        />
        <BasicButton
          v-if="currentStep === 0 && showClose"
          :title="$t('common.close')"
          class="btn btn-secondary"
          @click="close"
        />
        <BasicButton
          v-if="currentStep < steps.length - 1"
          :title="nextText || $t('common.nextText')"
          :class="['btn', currentStep === 0 && nextText && nextText.toLowerCase().includes('cancel') ? 'btn-danger' : 'btn-primary']"
          :disabled="disabled(currentStep)"
          @click="currentStep++"
        />
        <BasicButton
          v-if="currentStep === steps.length - 1"
          :title="submitText || $t('common.submitText')"
          class="btn btn-primary"
          :disabled="disabled(currentStep)"
          @click="submit"
        />
      </div>
      <div v-else class="btn-group">
        <BasicButton
          :title="$t('common.close')"
          class="btn btn-primary"
          @click="close"
        />
      </div>
    </template>
  </BasicModal>
</template>

<script>
import BasicModal from "@/basic/Modal.vue";
import BasicButton from "@/basic/Button.vue";

/**
 * Stepper Modal - Display multiple steps in a modal
 *
 * @author: Dennis Zyska, Linyin Huang
 */
export default {
  name: "StepperModal",
  components: {BasicButton, BasicModal},
  props: {
    steps: {
      type: Array,
      required: true
    },
    submitText: {
      type: String,
      default: null
    },
    nextText: {
      type: String,
      default: null
    },
    validation: {
      type: Array,
      default: () => []
    },
    showClose: {
      type: Boolean,
      default: false
    },
    size: {
      type: String,
      required: false,
      default: 'lg',
      validator: (value) => ['sm', 'md', 'lg', 'xl'].includes(value)
    }
  },
  emits: ["stepChange", "submit", 'hide', 'close-requested'],
  data() {
    return {
      currentStep: 0,
      closeRequestHandled: false,
    }
  },
  watch: {
    currentStep: {
      immediate: true,
      handler(value) {
        this.$emit("stepChange", value);
        this.scrollToTop();
      }
    }
  },
  methods: {
    scrollToTop() {
      this.$nextTick(() => {
        if (this.$refs.contentContainer) {
          this.$refs.contentContainer.scrollTop = 0;
        }
      });
    },
    /**
     * @param {number} [startStep=0] Index of the step to open on, e.g. to skip steps whose data is already known
     */
    open(startStep = 0) {
      this.reset();
      this.currentStep = startStep;
      this.$refs.stepperModal.open();
    },
    handleCloseRequest() {
      this.$refs.stepperModal.markCloseRequestHandled();
      this.closeRequestHandled = false;
      this.$emit('close-requested');
      this.$nextTick(() => {
        if (!this.closeRequestHandled) {
          this.close();
        }
      });
    },
    markCloseRequestHandled() {
      this.closeRequestHandled = true;
    },
    close() {
      this.$refs.stepperModal.hide();
    },
    show() {
      this.$refs.stepperModal.show();
    },
    reset() {
      this.currentStep = 0;
    },
    submit() {
      this.$emit("submit");
    },
    disabled(step) {
      // check validation has this step
      if (this.validation.length <= step) {
        return false;
      }
      return this.validation[step] === false;
    },
    setWaiting(value) {
      this.$refs.stepperModal.waiting = value;
    },
    getProgressId() {
      return this.$refs.stepperModal.getProgressId();
    },
    startProgress(){
      return this.$refs.stepperModal.startProgress();
    },
    stopProgress(){
      return this.$refs.stepperModal.stopProgress();
    },
  }
}

</script>


<style scoped>
/* Stepper */
.stepper {
  --stepper-pad-top: 1.25rem;
  --stepper-circle: 30px;
  flex-shrink: 0;
  position: relative;
  display: flex;
  justify-content: space-between;
  margin-bottom: 1.5rem;
  background-color: var(--bs-body-bg, #fff);
  padding-top: var(--stepper-pad-top);
  padding-bottom: 1rem;
  border-bottom: 1px solid var(--bs-border-color, #dee2e6);

  &:after {
    content: "";
    position: absolute;
    top: calc(var(--stepper-pad-top) + (var(--stepper-circle) / 2) - 1px);
    left: 0;
    right: 0;
    height: 2px;
    background-color: var(--bs-secondary-bg, #ccc);
  }
}

.stepper div {
  z-index: 1;
  background-color: var(--bs-body-bg, white);
  padding: 0 5px;

  &:before {
    content: attr(data-index);
    margin-right: 6px;
    display: inline-flex;
    width: var(--stepper-circle);
    height: var(--stepper-circle);
    border-radius: 50%;
    align-items: center;
    justify-content: center;
    border: 1px solid var(--bs-border-color, #6c6b6b);
  }

  &:first-child {
    padding-left: 0;
  }

  &:last-child {
    padding-right: 0;
  }
}

.stepper div.active {
  --btn-color: var(--care-primary);
  border-color: var(--btn-color);

  &:before {
    color: var(--care-on-primary);
    background-color: var(--btn-color);
    border-color: var(--btn-color);
  }
}


.content-container {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
}
</style>
