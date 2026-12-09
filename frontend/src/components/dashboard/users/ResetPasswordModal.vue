<template>
  <BasicModal
    ref="modal"
    name="ResetPasswordModal"
    @hide="reset"
  >
    <template #title>
      <span>{{ $t('auth.resetPassword') }}<template v-if="user">: {{ user.userName }}</template></span>
    </template>
    <template #body>
      <div class="d-flex justify-content-center mb-3">
        <div
          class="btn-group"
          role="group"
          :aria-label="$t('auth.resetPassword')"
        >
          <BasicButton
            v-for="option in modeOptions"
            :key="option.value"
            :class="['btn', option.value === mode ? 'btn-primary' : 'btn-outline-primary']"
            :icon="option.icon"
            :text="option.label"
            :title="option.label"
            :disabled="!!result"
            @click="mode = option.value"
          />
        </div>
      </div>

      <BasicForm
        v-if="mode === 'password'"
        ref="form"
        v-model="passwordData"
        :fields="passwordFields"
      />

      <LinkValidityInput
        v-else-if="!result"
        v-model="expiry"
      />

      <div v-else-if="result.link">
        <h5 class="fw-bold mb-2">{{ $t('users.resetLink.linkReady') }}</h5>
        <div class="input-group">
          <input
            class="form-control"
            type="text"
            readonly
            :value="result.link"
            :aria-label="$t('users.resetLink.linkReady')"
          />
          <BasicButton
            class="btn btn-outline-secondary"
            icon="clipboard"
            :text="$t('users.resetLink.copy')"
            :title="$t('users.resetLink.copy')"
            @click="copyLink"
          />
        </div>
        <p class="text-muted small mt-2 mb-0">
          {{ $t('users.resetLink.linkHint', { validity: result.validity }) }}
        </p>
        <p
          v-if="emailUnavailableReason"
          class="text-muted small mt-2 mb-0"
        >
          {{ emailUnavailableReason }}
        </p>
      </div>
    </template>
    <template #footer>
      <div class="btn-group">
        <BasicButton
          :title="result ? $t('common.close') : $t('common.cancel')"
          class="btn btn-secondary"
          @click="$refs.modal.close()"
        />
        <BasicButton
          v-if="mode === 'password'"
          :title="$t('common.confirm')"
          class="btn btn-primary"
          @click="setPassword"
        />
        <BasicButton
          v-else-if="!result"
          :title="$t('users.resetLink.generateLink')"
          class="btn btn-primary"
          :disabled="!linkValid || sending"
          :loading="sending"
          @click="createLink"
        />
        <BasicButton
          v-else
          :title="$t('users.resetLink.sendEmail')"
          class="btn btn-primary"
          :disabled="!!emailUnavailableReason || sending"
          :loading="sending"
          @click="sendLink"
        />
      </div>
    </template>
  </BasicModal>
</template>

<script>
import BasicModal from "@/basic/Modal.vue";
import BasicButton from "@/basic/Button.vue";
import BasicForm from "@/basic/Form.vue";
import LinkValidityInput from "./sharelogin/LinkValidityInput.vue";
import { resolveApiMessage } from "@/assets/utils";
import { newPasswordError } from "@/basic/modal/passwordValidation.js";
import { DEFAULT_LINK_EXPIRY, isValidLinkExpiry, linkExpiryPayload } from "./sharelogin/linkValidity.js";

/**
 * Reset another user's password from the Users dashboard: either type a new password,
 * or generate a link for the user to set one themselves, then copy it or send it by email.
 *
 * @author: Mélissa Loew
 */
export default {
  name: "ResetPasswordModal",
  components: { BasicModal, BasicButton, BasicForm, LinkValidityInput },
  data() {
    return {
      user: null,
      mode: "password",
      passwordData: {},
      expiry: { ...DEFAULT_LINK_EXPIRY },
      // Waiting for the server to generate or email the link
      sending: false,
      // Generated link: {link, validity}
      result: null,
    };
  },
  computed: {
    modeOptions() {
      return [
        { value: "password", icon: "key", label: this.$t('users.resetLink.setPassword') },
        { value: "link", icon: "link-45deg", label: this.$t('users.resetLink.createLink') },
      ];
    },
    passwordFields() {
      return [
        { key: "password", type: "password", label: this.$t('auth.newPassword'), required: true, placeholder: "", pattern: ".{8,}", default: "" },
        { key: "confirmPassword", type: "password", label: this.$t('auth.confirmPassword'), required: true, placeholder: "", pattern: ".{8,}", default: "" },
      ];
    },
    mailEnabled() {
      return this.$store.getters["settings/getValue"]("system.mailService.enabled") === "true";
    },
    linkValid() {
      return isValidLinkExpiry(this.expiry);
    },
    /** Why the link can't be sent by email to this user, or null */
    emailUnavailableReason() {
      if (!this.user?.email) {
        return this.$t('users.resetLink.noEmail');
      }
      if (!this.mailEnabled) {
        return this.$t('users.shareLogin.mailDisabled');
      }
      return null;
    },
  },
  methods: {
    /**
     * @param {Object} user Row from the Users table (id, userName, email, ...)
     */
    open(user) {
      this.reset();
      this.user = user;
      this.$refs.modal.open();
    },
    reset() {
      Object.assign(this.$data, this.$options.data.call(this));
    },
    toastError(title, res) {
      this.eventBus.emit("toast", { title, message: resolveApiMessage(res), variant: "danger" });
    },
    setPassword() {
      if (!this.$refs.form.validate()) {
        return;
      }
      const { password, confirmPassword } = this.passwordData;
      const error = newPasswordError(password, confirmPassword);
      if (error) {
        this.eventBus.emit("toast", {
          title: this.$t('errors.validation.validationError'),
          message: this.$t(error),
          variant: "danger",
        });
        return;
      }
      this.$socket.emit("userResetPwd", { userId: this.user.id, password }, (res) => {
        if (res.success) {
          this.$refs.modal.close();
          this.eventBus.emit("toast", {
            title: this.$t('modals.passwordUpdated'),
            message: this.$t('modals.passwordResetSuccess'),
            variant: "success",
          });
        } else {
          this.toastError(this.$t('errors.auth.passwordResetFailed'), res);
        }
      });
    },
    createLink() {
      this.sending = true;
      this.$socket.emit("userCreatePasswordLink", { userId: this.user.id, ...linkExpiryPayload(this.expiry) }, (res) => {
        this.sending = false;
        if (res.success) {
          this.result = res.data;
        } else {
          this.toastError(this.$t('users.resetLink.failed'), res);
        }
      });
    },
    sendLink() {
      this.sending = true;
      this.$socket.emit("userSendPasswordLink", { userId: this.user.id }, (res) => {
        this.sending = false;
        if (!res.success) {
          this.toastError(this.$t('users.resetLink.sendFailed'), res);
          return;
        }
        this.$refs.modal.close();
        this.eventBus.emit("toast", {
          title: this.$t('users.resetLink.sentTitle'),
          message: this.$t('users.resetLink.sentMessage', { email: this.user.email, validity: res.data.validity }),
          variant: "success",
        });
      });
    },
    async copyLink() {
      try {
        await navigator.clipboard.writeText(this.result.link);
        this.eventBus.emit("toast", { title: this.$t('users.resetLink.copied'), variant: "success" });
      } catch (_error) {
        this.eventBus.emit("toast", { title: this.$t('users.resetLink.copyFailed'), variant: "danger" });
      }
    },
  },
};
</script>
