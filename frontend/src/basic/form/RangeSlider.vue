<template>
  <div
    class="care-range-slider w-100"
    :class="{
      'is-disabled': isDisabled,
      'is-inactive': !ends.low && !ends.high,
      'is-open-start': ends.high && !ends.low,
      'is-open-end': ends.low && !ends.high,
    }"
    :style="trackStyle"
    :data-ends="`${ends.low ? 'low' : ''}${ends.high ? 'high' : ''}` || 'none'"
  >
    <div class="care-range-slider__control">
      <div
        class="care-range-slider__track"
        aria-hidden="true"
      >
        <div
          v-if="interval"
          class="care-range-slider__fill"
        />
      </div>
      <input
        v-for="thumb in shownThumbs"
        :id="`${options.key}-${thumb}`"
        :key="thumb"
        :ref="`thumb-${thumb}`"
        class="care-range-slider__input"
        :class="{ 'is-top': thumb === top }"
        type="range"
        :data-thumb="thumb"
        :min="min"
        :max="max"
        :step="step"
        :value="thumbs[thumb]"
        :disabled="isDisabled"
        :aria-label="thumbLabel(thumb)"
        :aria-valuetext="String(thumbs[thumb])"
        @pointerdown="top = thumb"
        @focus="top = thumb"
        @input="onInput(thumb, $event)"
      >
    </div>
  </div>
</template>

<script>
/**
 * Range mode of the form slider (Slider.vue with `options.range: true`): one track with up to two thumbs.
 *
 * `modelValue` is `[low, high]`; a `null` end is not active and has no thumb: both ends give two thumbs and the part
 * between them is coloured, one end gives one thumb and the part towards the open side is coloured, no end shows
 * only the track (dimmed). The thumbs may pass each other: the model is always the ordered pair, so dragging the
 * left thumb of [-3, 5] to 7 gives [5, 7] and the drag continues smoothly. After every move the thumbs are set
 * from the model again, so they never show a value the model does not have. Arrow keys move the focused thumb
 * (native range inputs). Values outside `options.min`/`options.max` sit at the end of the track.
 *
 * Options: `key`, `min`, `max`, `step`, `thumbLabels: [lowLabel, highLabel]` (i18n keys or text; a thumb is named
 * after the end it stands for at the moment), `disabled` / `readOnly`.
 *
 * Design adapted from the slider restyle in UKPLab/CARE commit 2a98a59 (separate track and fill positioned by CSS
 * variables, transparent native inputs that only draw their thumbs, light and dark colours).
 *
 * @author Eyad Mohamed
 */
import { translateMaybeKey } from "@/assets/utils";
import { activeEnds, modelFromThumbs, selectedInterval, thumbEnd, thumbsFromModel } from "@/basic/form/rangeSlider.js";

export default {
  name: "FormRangeSlider",
  props: {
    options: { type: Object, required: true },
    /** `[low, high]`, `null` for an end that is not active */
    modelValue: { type: Array, required: false, default: () => [null, null] },
  },
  emits: ["update:modelValue"],
  data() {
    return {
      thumbs: thumbsFromModel(this.modelValue),
      /** Thumb drawn on top (the one used last), so it can always be grabbed when both are on the same spot */
      top: "b",
    };
  },
  computed: {
    ends() {
      return activeEnds(this.modelValue);
    },
    shownThumbs() {
      return ["a", "b"].filter((thumb) => this.thumbs[thumb] !== null);
    },
    isDisabled() {
      return Boolean(this.options.disabled) || Boolean(this.options.readOnly);
    },
    min() {
      return Number(this.options.min ?? 0);
    },
    max() {
      return Number(this.options.max ?? 100);
    },
    step() {
      return this.options.step ?? 1;
    },
    interval() {
      return selectedInterval(this.modelValue, this.min, this.max);
    },
    trackStyle() {
      return this.interval ? { "--range-from": this.interval.from, "--range-to": this.interval.to } : {};
    },
  },
  watch: {
    modelValue: {
      handler() {
        this.reconcile();
      },
      deep: true,
    },
  },
  methods: {
    thumbLabel(thumb) {
      const label = this.options.thumbLabels?.[thumbEnd(thumb, this.thumbs, this.ends) === "low" ? 0 : 1];
      return label ? translateMaybeKey(label) : undefined;
    },
    onInput(thumb, event) {
      const value = Number(event.target.value);
      if (!Number.isFinite(value)) {
        return;
      }
      this.top = thumb;
      this.thumbs = { ...this.thumbs, [thumb]: value };
      this.$emit("update:modelValue", modelFromThumbs(this.thumbs, this.ends));
      // the parent may change or refuse the value: show what the model holds afterwards
      this.$nextTick(() => this.reconcile());
    },
    /** Thumbs from the model (keeping the dragged thumb's identity) and the native inputs on the same values. */
    reconcile() {
      this.thumbs = thumbsFromModel(this.modelValue, this.thumbs);
      this.$nextTick(() => {
        for (const thumb of this.shownThumbs) {
          const ref = this.$refs[`thumb-${thumb}`];
          const input = Array.isArray(ref) ? ref[0] : ref;
          if (input && Number(input.value) !== this.thumbs[thumb]) {
            input.value = String(this.thumbs[thumb]);
          }
        }
      });
    },
  },
};
</script>

<style scoped>
/* The thumb centre travels from thumb/2 to 100% - thumb/2; the fill uses the same formula, so it always ends exactly
   under a thumb. */
.care-range-slider {
  --range-thumb: 18px;
  --range-track-height: 6px;
  --range-track-bg: var(--bs-secondary-bg);
  --range-fill: var(--bs-primary);
  --range-thumb-bg: var(--bs-body-bg);
}

:global([data-bs-theme="dark"]) .care-range-slider {
  --range-track-bg: rgba(255, 255, 255, 0.16);
  --range-thumb-bg: var(--bs-tertiary-bg);
}

.care-range-slider__control {
  position: relative;
  height: calc(var(--range-thumb) + 6px);
}

.care-range-slider__track {
  position: absolute;
  top: 50%;
  left: 0;
  right: 0;
  height: var(--range-track-height);
  transform: translateY(-50%);
  border-radius: 999px;
  background: var(--range-track-bg);
  overflow: hidden;
}

.care-range-slider__fill {
  position: absolute;
  top: 0;
  bottom: 0;
  left: calc(var(--range-thumb) / 2 + var(--range-from) * (100% - var(--range-thumb)));
  right: calc(100% - (var(--range-thumb) / 2 + var(--range-to) * (100% - var(--range-thumb))));
  border-radius: inherit;
  background: var(--range-fill);
}

/* an end that is not active is open: the coloured part runs to the end of the track */
.care-range-slider.is-open-start .care-range-slider__fill {
  left: 0;
}

.care-range-slider.is-open-end .care-range-slider__fill {
  right: 0;
}

/* Native inputs stay for the pointer, the keyboard and screen readers; only their thumbs are drawn. */
.care-range-slider__input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  padding: 0;
  background: transparent;
  appearance: none;
  -webkit-appearance: none;
  pointer-events: none;
  outline: none;
  z-index: 2;
}

.care-range-slider__input.is-top {
  z-index: 3;
}

.care-range-slider__input::-webkit-slider-runnable-track {
  height: 100%;
  background: transparent;
  border: 0;
}

.care-range-slider__input::-moz-range-track {
  height: 100%;
  background: transparent;
  border: 0;
}

.care-range-slider__input::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: var(--range-thumb);
  height: var(--range-thumb);
  margin-top: 3px; /* (control height - thumb) / 2 */
  border: 2px solid var(--range-fill);
  border-radius: 50%;
  background: var(--range-thumb-bg);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
  cursor: grab;
  pointer-events: auto;
}

.care-range-slider__input::-moz-range-thumb {
  box-sizing: border-box;
  width: var(--range-thumb);
  height: var(--range-thumb);
  border: 2px solid var(--range-fill);
  border-radius: 50%;
  background: var(--range-thumb-bg);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
  cursor: grab;
  pointer-events: auto;
}

.care-range-slider__input:not(:disabled):active::-webkit-slider-thumb {
  cursor: grabbing;
}

.care-range-slider__input:not(:disabled):active::-moz-range-thumb {
  cursor: grabbing;
}

.care-range-slider__input:focus-visible::-webkit-slider-thumb {
  box-shadow: 0 0 0 0.25rem rgba(var(--bs-primary-rgb), 0.25);
}

.care-range-slider__input:focus-visible::-moz-range-thumb {
  box-shadow: 0 0 0 0.25rem rgba(var(--bs-primary-rgb), 0.25);
}

.care-range-slider.is-disabled,
.care-range-slider.is-inactive {
  opacity: 0.55;
}

.care-range-slider.is-disabled .care-range-slider__input::-webkit-slider-thumb {
  cursor: not-allowed;
}

.care-range-slider.is-disabled .care-range-slider__input::-moz-range-thumb {
  cursor: not-allowed;
}
</style>
