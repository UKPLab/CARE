<template>
  <div
    id="wrapper"
    class="nav-container"
  >
    <nav class="navbar fixed-top navbar-expand-lg bg-body border-bottom">
      <div class="container-fluid">
        <button
          id="backButton"
          class="btn"
          :title="$t('navigation.topbar.goBack')"
          @click="goBack()"
        >
          <LoadIcon
            :size="16"
            icon-name="arrow-left"
          />
        </button>
        <!-- Phones: the dashboard menu strip is replaced by this button and a drawer. -->
        <BasicButton
          v-if="isInDashboard && viewport.compact"
          class="btn-icon topbar-burger"
          :class="{ 'is-open': mobileNavOpen }"
          :title="mobileNavOpen ? $t('navigation.topbar.closeMenu') : $t('navigation.topbar.openMenu')"
          :aria-label="mobileNavOpen ? $t('navigation.topbar.closeMenu') : $t('navigation.topbar.openMenu')"
          :aria-expanded="mobileNavOpen ? 'true' : 'false'"
          aria-controls="dashboardDrawer"
          @click="mobileNavOpen = !mobileNavOpen"
        >
          <span class="topbar-burger-lines" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
        </BasicButton>
        <a
          class="navbar-brand"
          @click="toHome()"
        >
          <LogoSvg
            :style="{cursor: 'pointer'}"
            :height="30"
          />
        </a>
        <DashboardNav
          v-if="isInDashboard"
          :mobile-open="mobileNavOpen && viewport.compact"
          @close="mobileNavOpen = false"
        />

        <div id="topbarCustomPlaceholder"/>
        <div id="topbarCenterPlaceholder"/>
        <ul
          id="topBarNavItems"
          class="navbar-nav flex-row align-items-center ms-auto"
        />
        <ul class="navbar-nav flex-row align-items-center">
          <li
            v-if="showRecordingIcon"
            class="nav-item me-3 d-flex align-items-center"
          >
            <span
              class="recording-icon d-flex align-items-center gap-2"
              :class="{ 'cursor-pointer': isAdmin }"
              :title="recordingTooltip"
              @click="onRecordingIconClick"
            >
              <LoadIcon
                icon-name="record-circle"
                :size="18"
              />
              <span v-if="recordingElapsed" class="recording-timer">{{ recordingElapsed }}</span>
            </span>
          </li>
          <li v-if="!isProjectButtonHidden && isInDashboard" class="nav-item me-3">
            <div
              ref="projectMenu"
              style="
                position: relative;
                display: flex;
                align-items: center;
                height: 100%;
              "
            >
              <div
                class="project-box"
                :title="$t('navigation.topbar.projectTitle', { name: currentProjectName })"
                @click.stop="toggleProjectDropdown"
              >
                <span class="project-text">{{ $t('navigation.topbar.projectTitle', { name: currentProjectName }) }}</span>
              </div>
              <div
                v-if="showProjectDropdown"
                class="dropdown-menu show"
                style="position:absolute; min-width:100%; z-index:1000; right:0; top:100%; margin-top:8px;"
              >
                <a
                  v-for="project in allProjects"
                  :key="project.id"
                  class="dropdown-item"
                  @click.prevent="selectProject(project.id)"
                >
                  {{ project.name }}
                </a>
              </div>
            </div>
          </li>
          <ProfileMenu />
        </ul>
      </div>
    </nav>
  </div>
</template>

<script>
/**
 *  Topbar shown everywhere throughout the app
 *
 * This component provides both a topbar that is visible at any point in the app
 * after logging in. It includes standard utilities and navigation elements
 * appropriate for the context.
 *
 * @author: Carly Gettinger, Dennis Zyska, Nils Dycke, Linyin Huang
 */

import LoadIcon from "@/basic/Icon.vue";
import BasicButton from "@/basic/Button.vue";
import { returnToDashboard } from "@/assets/utils";
import { viewport } from "@/assets/viewport.js";
import LogoSvg from "@/basic/icon/LogoSvg.vue";
import ProfileMenu from "@/basic/navigation/ProfileMenu.vue";
import DashboardNav from "@/components/dashboard/navigation/Sidebar.vue";

export default {
  name: "TopBar",
  components: {LoadIcon, BasicButton, LogoSvg, ProfileMenu, DashboardNav},
  data() {
    return {
      showProjectDropdown: false,
      mobileNavOpen: false,
      // Shared reactive flag (< 768px): burger + drawer on phones, menu strip on desktop.
      viewport,
      now: Date.now(),
      tickHandle: null,
    }
  },
  subscribeTable: [{
    table: 'project',
  }, {
    table: 'recording',
  }],
  computed: {
    allProjects() {
      return this.$store.getters["table/project/getAll"] || [];
    },
    isProjectButtonHidden() {
      return this.$store.getters["settings/getValue"]("topBar.projects.hideProjectButton") === "true"
    },
    isInDashboard() {
      return this.$route.path.startsWith('/dashboard');
    },
    // Dashboard route the logo and the back button lead to when there is no history entry to return to.
    homeRoute() {
      return this.$route.path.startsWith('/template/') ? '/dashboard/templates' : '/dashboard';
    },
    currentProject() {
      return this.$store.getters["settings/getValueAsInt"]("projects.default");
    },
    currentProjectName() {
      const project = this.$store.getters["table/project/get"](this.currentProject);
      if (!project) {
        return "";
      }
      return project.name;
    },
    isAdmin() {
      return this.$store.getters["auth/isAdmin"];
    },
    activeRecording() {
      // This tab's active recording. There can be several concurrent
      // recordings (one per recorded socket), so match on THIS tab's socket
      // rather than picking the first active one.
      const recordings = this.$store.getters["table/recording/getAll"] || [];
      if (!this.$socket?.id) return null;
      return recordings.find(r =>
        r.status === "recording" &&
        (r.participantSocketIds || []).includes(this.$socket.id)
      ) || null;
    },
    isParticipant() {
      return this.activeRecording !== null;
    },
    showRecordingIcon() {
      // Session-based: only the sessions actually being recorded show the
      // icon, regardless of role. A tab that isn't a participant — even an
      // admin's — is not being captured, so it shouldn't display the icon.
      return this.isParticipant;
    },
    recordingElapsed() {
      const rec = this.activeRecording;
      if (!rec || !rec.startTime) return null;
      const ms = this.now - new Date(rec.startTime).getTime();
      if (ms < 0) return "00:00:00";
      const totalSeconds = Math.floor(ms / 1000);
      const hours = Math.floor(totalSeconds / 3600);
      const minutes = Math.floor((totalSeconds % 3600) / 60);
      const seconds = totalSeconds % 60;
      const pad = (n) => String(n).padStart(2, '0');
      return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
    },
    recordingTooltip() {
      if (this.isAdmin) {
        return "Recording in progress — open Socket Profiler to stop";
      }
      return "You're being recorded for testing purposes";
    },
  },
  watch: {
    // Any navigation (a drawer link, back button, logo) closes the phone menu.
    $route() {
      this.mobileNavOpen = false;
    },
    // Back on a wide screen: desktop has only the top bar strip, no drawer.
    "viewport.compact"(compact) {
      if (!compact) this.mobileNavOpen = false;
    },
  },
  mounted() {
    // Capture phase: many elements stop their click before it reaches the document
    document.addEventListener('click', this.handleClickOutside, true);
    // Tick once a second so the recording-elapsed display next to the
    // recording icon stays current. Cheap because it just updates a number.
    // Only tick while this tab is actually being recorded — the topbar is on
    // every page, so an unconditional 1Hz update would run for every user for
    // the whole session to power a timer that is usually not rendered.
    this.$watch(
      () => this.isParticipant,
      (recording) => {
        if (recording && !this.tickHandle) {
          this.tickHandle = setInterval(() => {
            this.now = Date.now();
          }, 1000);
        } else if (!recording && this.tickHandle) {
          clearInterval(this.tickHandle);
          this.tickHandle = null;
        }
      },
      { immediate: true }
    );
  },
  beforeUnmount() {
    document.removeEventListener('click', this.handleClickOutside, true);
    if (this.tickHandle) {
      clearInterval(this.tickHandle);
      this.tickHandle = null;
    }
  },
  methods: {
    selectProject(projectId) {
      this.$socket.emit("appSettingSet", { key: "projects.default", value: projectId });
      this.showProjectDropdown = false;
    },
    handleClickOutside(event) {
        if (!this.$refs.projectMenu?.contains(event.target)) {
          this.showProjectDropdown = false;
        }
    },
    toggleProjectDropdown() {
      this.showProjectDropdown = !this.showProjectDropdown;
    },
    removeSidebarFlag() {
      document.body.classList.remove('sidebar-exists');
    },
    async goBack() {
      await returnToDashboard(this.$router, this.homeRoute);
    },
    async toHome() {
      await this.$router.push(this.homeRoute);
    },
    onRecordingIconClick() {
      // Admins jump to the Socket Profiler dashboard. Non-admin participants
      // can't go there (the page is admin-gated), so the click is a no-op for them.
      if (this.isAdmin) {
        this.$router.push('/dashboard/socket_profiler');
      }
    },
  },
}

</script>

<style scoped>

#wrapper > .navbar > .container-fluid {
  flex-wrap: nowrap;
}

/* ----- Burger (phones, dashboard routes) -----
   Three lines that turn into a cross while the drawer is open. Hidden from 768px up,
   where the menu strip (DashboardNav) is shown instead. Same width as COMPACT_QUERY
   in assets/viewport.js. */
/* #wrapper: must beat Bootstrap's .btn { display: inline-block }, which loads later. */
#wrapper .topbar-burger {
  --bs-btn-color: var(--bs-body-color);
  display: none;
  flex: none;
  width: 38px;
  height: 38px;
  margin-right: 0.35rem;
}

.topbar-burger-lines {
  position: relative;
  display: block;
  width: 18px;
  height: 14px;
}

.topbar-burger-lines > span {
  position: absolute;
  left: 0;
  width: 100%;
  height: 2px;
  border-radius: 2px;
  background: currentColor;
  transition: transform 220ms var(--care-ease), opacity 160ms ease, top 220ms var(--care-ease);
}

.topbar-burger-lines > span:nth-child(1) { top: 0; }
.topbar-burger-lines > span:nth-child(2) { top: 6px; }
.topbar-burger-lines > span:nth-child(3) { top: 12px; }

.topbar-burger.is-open .topbar-burger-lines > span:nth-child(1) {
  top: 6px;
  transform: rotate(45deg);
}

.topbar-burger.is-open .topbar-burger-lines > span:nth-child(2) {
  opacity: 0;
}

.topbar-burger.is-open .topbar-burger-lines > span:nth-child(3) {
  top: 6px;
  transform: rotate(-45deg);
}

@media (max-width: 767.98px) {
  #wrapper .topbar-burger {
    display: inline-flex;
  }

  #wrapper .navbar-brand {
    margin-right: auto;
  }
}

@media (prefers-reduced-motion: reduce) {
  .topbar-burger-lines > span {
    transition: none;
  }
}

/* In light mode the bar sits on the blue-grey canvas: a soft shadow and a faint
   border instead of Bootstrap's hard grey line. The border utility uses
   !important, so the colour override needs it too. */
[data-bs-theme="light"] .navbar.fixed-top {
  border-bottom-color: rgb(var(--care-shadow-rgb) / .08) !important;
  box-shadow: 0 1px 2px rgb(var(--care-shadow-rgb) / .04), 0 6px 18px -12px rgb(var(--care-shadow-rgb) / .22);
}

body.sidebar-exists #backButton {
  display: none;
}

#topbarCenterPlaceholder {
  display: flex;
  justify-content: center;
  align-items: center;
  flex: 1;
}

.project-box {
  display: flex;
  align-items: center;
  height: 30px;
  padding: 0 12px;
  border: 1px solid color-mix(in srgb, var(--care-primary) 45%, transparent);
  color: var(--care-primary);
  border-radius: var(--care-radius-pill);
  font-size: .875rem;
  font-weight: 500;
  max-width: 200px;
  min-width: 0;
  flex-shrink: 1;
  cursor: pointer;
  transition: background-color var(--care-dur-fast) var(--care-ease), color var(--care-dur-fast) var(--care-ease);
}

.project-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
  min-width: 0;
}

.project-box:hover {
  background-color: var(--care-primary);
  color: var(--care-on-primary);
}

@media (max-width: 575.98px) {
  .project-box {
    max-width: 8.5rem;
  }
}

.recording-icon {
  display: inline-flex;
  align-items: center;
  color: #dc3545;
  animation: recording-pulse 1.6s ease-in-out infinite;
}

.recording-timer {
  font-variant-numeric: tabular-nums;
  font-size: 0.875rem;
  font-weight: 600;
}

.recording-icon.cursor-pointer {
  cursor: pointer;
}

@keyframes recording-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.4; }
}

</style>
