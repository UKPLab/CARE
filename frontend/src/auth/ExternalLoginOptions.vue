<template>
  <div v-if="showExternalLoginOptions" class="mt-3">
    <p class="auth-divider">
      {{ $t('auth.orSignInWith') }}
    </p>
    <div class="d-grid gap-2">
      <BasicButton
        v-if="showOrcidLogin"
        class="btn btn-outline-secondary"
        text="ORCID"
        @click="loginWithOrcid"
      />
      <BasicButton
        v-if="showLdapLogin"
        class="btn btn-outline-secondary"
        text="LDAP"
        @click="toLdapLogin"
      />
      <BasicButton
        v-if="showSamlLogin"
        class="btn btn-outline-secondary"
        text="SSO"
        @click="loginWithSaml"
      />
    </div>
  </div>
</template>

<script>
import BasicButton from "@/basic/Button.vue";
import getServerURL from "@/assets/serverUrl";

/**
 * Buttons of the external logins (ORCID, LDAP, SSO) that are enabled on this instance
 */
export default {
  name: "ExternalLoginOptions",
  components: {BasicButton},
  computed: {
    showOrcidLogin() {
      return window.config['system.auth.orcid.enabled'] === 'true';
    },
    showLdapLogin() {
      return window.config['system.auth.ldap.enabled'] === 'true';
    },
    showSamlLogin() {
      return window.config['system.auth.saml.enabled'] === 'true';
    },
    showExternalLoginOptions() {
      return this.showOrcidLogin || this.showLdapLogin || this.showSamlLogin;
    },
  },
  methods: {
    loginWithOrcid() {
      const redirectedFrom = this.$route.query.redirectedFrom;
      const query = redirectedFrom ? `?redirectedFrom=${encodeURIComponent(redirectedFrom)}`: "";
      window.location.href = getServerURL() + "/auth/login/orcid" + query;
    },
    loginWithSaml() {
      const redirectedFrom = this.$route.query.redirectedFrom;
      const query = redirectedFrom ? `?redirectedFrom=${encodeURIComponent(redirectedFrom)}`: "";
      window.location.href = getServerURL() + "/auth/login/saml" + query;
    },
    toLdapLogin() {
      this.$router.push({
        name: "login-ldap",
        query: { redirectedFrom: this.$route.query.redirectedFrom },
      });
    },
  },
};
</script>

<style scoped>
.auth-divider {
  display: flex;
  align-items: center;
  gap: .75rem;
  font-size: .8rem;
  color: var(--bs-secondary-color);
}

.auth-divider::before,
.auth-divider::after {
  content: "";
  flex: 1;
  border-top: 1px solid var(--bs-border-color);
}
</style>
