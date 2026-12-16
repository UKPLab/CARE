<template>
  <li class="nav-item dropdown">
    <div
      class="dropdown"
      @click="toggleProfileDropdown($event)"
      @focusout="toggleProfileDropdown($event)"
    >
      <button
        id="dropdownMenuButton"
        aria-expanded="false"
        aria-haspopup="true"
        class="btn dropdown-toggle"
        type="button"
      >
        {{ firstLetterUsername }}
      </button>
      <div
        id="dropdown-show"
        aria-labelledby="dropdownMenuButton"
        class="dropdown-menu dropdown-menu-right"
        @mousedown="onProfileMenuMousedown"
      >
        <div class="profile-menu-header display-username">
          <span class="profile-menu-avatar" aria-hidden="true">{{ firstLetterUsername }}</span>
          <span class="profile-menu-text">
            <span class="profile-menu-name">{{ $t('navigation.topbar.signedInAs', { username }) }}</span>
          </span>
        </div>
        <div class="dropdown-divider" />
        <a
          class="dropdown-item"
          href="#"
          @click="$refs.preferencesModal.open()"
        >
          <LoadIcon icon-name="sliders" :size="14" />
          {{ $t('auth.preferences.title') }}
        </a>
        <a
          class="dropdown-item"
          href="#"
          @click="$refs.twoFactorSettingsModal.open()"
        >
          <LoadIcon icon-name="shield-lock" :size="14" />
          {{ $t('auth.twoFactor.configure') }}
        </a>
        <a
          class="dropdown-item"
          href="#"
          @click="$refs.passwordModal.open(userId)"
        >
          <LoadIcon icon-name="key" :size="14" />
          {{ $t('auth.changePassword') }}
        </a>
        <a
          class="dropdown-item"
          href="#"
          @click.prevent="toggleTheme()"
        >
          <LoadIcon :icon-name="isDarkMode ? 'sun' : 'moon-stars'" :size="14" />
          {{ isDarkMode ? $t('navigation.topbar.lightMode') : $t('navigation.topbar.darkMode') }}
        </a>
        <div class="dropdown-divider" />
        <a
          class="dropdown-item profile-menu-logout"
          href="#"
          @click="logout()"
        >
          <LoadIcon icon-name="box-arrow-right" :size="14" />
          {{ $t('auth.logout') }}
        </a>
        <div v-if="isAdmin" class="profile-menu-version" tabindex="-1">
          {{ $t('common.appVersion') }}: {{ version }}
        </div>
      </div>
    </div>
  </li>
  <PasswordModal ref="passwordModal" />
  <PreferencesModal ref="preferencesModal" />
  <TwoFactorSettingsModal ref="twoFactorSettingsModal" />
</template>

<script>
import LoadIcon from "@/basic/Icon.vue";
import { applyTheme, resolveTheme } from "@/assets/utils";
import axios from "axios";
import getServerURL from "@/assets/serverUrl";
import PasswordModal from "@/basic/modal/PasswordModal.vue";
import PreferencesModal from "@/basic/modal/PreferencesModal.vue";
import TwoFactorSettingsModal from "@/auth/TwoFactorSettingsModal.vue";

/**
 * Menu behind the user's initial in the top bar: preferences, two-factor login, password, theme and logout,
 * with the dialogs it opens.
 */
export default {
  name: "ProfileMenu",
  components: {LoadIcon, PasswordModal, PreferencesModal, TwoFactorSettingsModal},
  data() {
    return {
      version: APP_VERSION,
    };
  },
  computed: {
    username() {
      return this.$store.getters['auth/getUsername'];
    },
    firstLetterUsername() {
      return this.$store.getters['auth/getUsername'].charAt(0).toUpperCase();
    },
    userId() {
      return this.$store.getters["auth/getUserId"];
    },
    isAdmin() {
      return this.$store.getters["auth/isAdmin"];
    },
    isDarkMode() {
      return resolveTheme(this.$store.getters["settings/getValue"]("app.theme.mode")) === "dark";
    },
  },
  methods: {
    toggleTheme() {
      const next = this.isDarkMode ? "light" : "dark";
      applyTheme(next);
      this.$socket.emit("appSettingSet", {key: "app.theme.mode", value: next});
    },
    async logout() {
      await axios.get(getServerURL() + '/auth/logout', {withCredentials: true})
      await this.$router.push("/login");
    },
    /** Pressing the header or a divider must not pull focus off the menu, or focusout would close it. */
    onProfileMenuMousedown(event) {
      // The version line stays selectable (copyable): it takes focus itself, see toggleProfileDropdown
      if (!event.target.closest('.dropdown-item, .profile-menu-version')) {
        event.preventDefault();
      }
    },
    toggleProfileDropdown(event) {
      const dropdown = document.getElementById('dropdown-show');
      // Clicks inside the menu that are not on an item (header, dividers, padding) keep it open
      if (event.type === 'click' && event.target.closest('#dropdown-show')
          && !event.target.closest('.dropdown-item')) {
        return;
      }
      var close = false;
      if (event.type === 'focusout') {
        // Focus staying inside the menu (an item or the version line) keeps it open
        if (event.relatedTarget != null && event.relatedTarget.closest('#dropdown-show')) {
          return;
        }
        close = true;
      }
      this.actuallyToggle(dropdown, close);
    },
    actuallyToggle(dropdownElement, close) {
      if (close || dropdownElement.classList.contains("show")) {
        dropdownElement.classList.remove("show");
      } else {
        dropdownElement.classList.add("show");
      }
    },
  },
};
</script>

<style scoped>
#dropdownMenuButton::after {
  display: none;
}

#dropdownMenuButton {
  width: 34px;
  height: 34px;
  padding: 0;
  border-radius: 50%;
  border: none;
  font-weight: 600;
  color: var(--care-on-primary);
  background: var(--care-primary);
}

#dropdown-show {
  display: block;
  visibility: hidden;
  opacity: 0;
  transform: translateY(-6px) scale(.98);
  transform-origin: top right;
  pointer-events: none;
  margin-top: 10px;
  right: 0;
  position: absolute;
  min-width: 240px;
  padding: .375rem;
  border: 1px solid var(--bs-border-color-translucent);
  border-radius: var(--care-radius-lg);
  transition: opacity 140ms var(--care-ease),
              transform 140ms var(--care-ease),
              visibility 0s linear 140ms;
}

#dropdown-show.show {
  visibility: visible;
  opacity: 1;
  transform: none;
  pointer-events: auto;
  transition-delay: 0s;
}

#dropdown-show .dropdown-item {
  display: flex;
  align-items: center;
  gap: .65rem;
  padding: .5rem .65rem;
  font-size: .9rem;
  border-radius: var(--care-radius-sm);
}

#dropdown-show .dropdown-item :deep(svg) {
  flex: 0 0 auto;
  width: 1.1rem;
  color: var(--bs-secondary-color);
}

/* Icons follow the item colour on hover / active (accent background) */
#dropdown-show .dropdown-item:hover :deep(svg),
#dropdown-show .dropdown-item:focus-visible :deep(svg),
#dropdown-show .dropdown-item:active :deep(svg) {
  color: inherit;
}

#dropdown-show .dropdown-divider {
  margin: .375rem .25rem;
}

/* Header: avatar + "Signed in as" text. Not an action, but it can be clicked and selected
   without closing the menu (see onProfileMenuMousedown / toggleProfileDropdown). */
.display-username {
  cursor: default;
}

.profile-menu-header {
  display: flex;
  align-items: center;
  gap: .65rem;
  padding: .5rem .65rem;
}

.profile-menu-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 30px;
  height: 30px;
  font-size: .85rem;
  font-weight: 600;
  border-radius: 50%;
  color: var(--care-on-primary);
  background: var(--care-primary);
}

.profile-menu-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.profile-menu-name {
  min-width: 0;
  overflow: hidden;
  font-size: .85rem;
  color: var(--bs-secondary-color);
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Footer line below Logout. Wraps instead of being cut off, so the whole version is readable. */
.profile-menu-version {
  margin: .25rem .25rem 0;
  padding: .4rem .5rem;
  font-size: .72rem;
  line-height: 1.3;
  text-align: center;
  color: var(--bs-secondary-color);
  overflow-wrap: anywhere;
  user-select: text;
  cursor: text;
  outline: none;
  /* Does not count towards the menu width: it fills the width the other items already set */
  width: 0;
  min-width: 100%;
}

/* Logout is the destructive-ish action: red on hover instead of the accent */
#dropdown-show .profile-menu-logout:hover,
#dropdown-show .profile-menu-logout:focus-visible {
  color: var(--bs-danger-text-emphasis);
  background: var(--care-hover-danger);
}

#dropdown-show .profile-menu-logout:hover :deep(svg),
#dropdown-show .profile-menu-logout:focus-visible :deep(svg) {
  color: inherit;
}

@media (prefers-reduced-motion: reduce) {
  #dropdown-show {
    transition: none;
  }
}
</style>
