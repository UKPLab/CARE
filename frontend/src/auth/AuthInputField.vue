<template>
  <div class="row">
    <label
        class="col-md-4 col-form-label"
        :for="input.id"
    >{{ label }}</label>
    <div class="col-md-6">
      <div v-if="passwordHint || input.type === 'password'" class="password-field">
        <input
            v-bind="input"
            v-model="currentValue"
            class="form-control"
            :type="showPassword ? 'text' : 'password'"
            @blur="$emit('blur')"
        >
        <!-- mousedown.prevent keeps the focus in the input while toggling -->
        <BasicButton
            class="btn-icon password-toggle"
            :aria-label="showPassword ? $t('auth.hidePassword') : $t('auth.showPassword')"
            :aria-pressed="showPassword"
            :title="showPassword ? $t('auth.hidePassword') : $t('auth.showPassword')"
            @mousedown.prevent
            @click="showPassword = !showPassword"
        >
          <LoadIcon :icon-name="showPassword ? 'eye-slash' : 'eye'" />
        </BasicButton>
      </div>
      <input
          v-else
          v-bind="input"
          v-model="currentValue"
          class="form-control"
          @blur="$emit('blur')"
      >
      <div class="feedback-invalid" :class="{invalid, invisible: !passwordHint && !invalid}"><slot /></div>
    </div>
  </div>
</template>

<script>
import BasicButton from "@/basic/Button.vue";
import LoadIcon from "@/basic/Icon.vue";

/**
 * Label, input and validation message of one field on the login and register pages.
 * The slot holds the validation message.
 */
export default {
  name: "AuthInputField",
  components: {BasicButton, LoadIcon},
  props: {
    modelValue: {type: String, default: ""},
    label: {type: String, required: true},
    // Attributes of the input, e.g. id, type, autocomplete
    input: {type: Object, required: true},
    invalid: {type: Boolean, default: false},
    // New password: a button reveals it, and the message shows as a hint until it turns into an error
    passwordHint: {type: Boolean, default: false},
  },
  emits: ["update:modelValue", "blur"],
  data() {
    return {
      showPassword: false,
    };
  },
  computed: {
    currentValue: {
      get() {
        return this.modelValue;
      },
      set(value) {
        this.$emit("update:modelValue", value);
      },
    },
  },
};
</script>

<style scoped>
/* The password hint stays visible as a plain note until it turns into an error */
.password-field + .feedback-invalid:not(.invalid) {
  visibility: visible;
  color: var(--bs-secondary-color);
}

.password-field + .feedback-invalid:not(.invalid)::before {
  content: none;
}

.password-field {
  position: relative;
}

.password-field .form-control {
  padding-right: 2.5rem;
}

/* The global invalid-border rule needs the input next to the message; restore it here */
.password-field:has(+ .feedback-invalid.invalid) .form-control {
  border-color: var(--bs-form-invalid-border-color);
}

.password-field:has(+ .feedback-invalid.invalid) .form-control:focus {
  box-shadow: var(--care-focus-ring-invalid);
}

.password-toggle {
  position: absolute;
  top: 50%;
  right: .35rem;
  /* Centred with a margin, not a transform: .btn scales on press. */
  margin-top: -1rem;
}
</style>
