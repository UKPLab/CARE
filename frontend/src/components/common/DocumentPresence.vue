<template>
  <!-- Right side of the top bar, next to the other document actions -->
  <Teleport to="#topBarNavItems">
    <Transition name="presence">
      <li
        v-if="others.length"
        class="nav-item d-flex align-items-center"
      >
        <div
          class="presence"
          role="status"
          tabindex="0"
          :aria-label="fullSummary"
        >
          <span class="presence-live" aria-hidden="true" />
          <span class="presence-avatars" aria-hidden="true">
            <span
              v-for="user in shownAvatars"
              :key="user.id"
              class="presence-avatar"
              :class="{ 'is-editing': user.mode === 'edit' }"
              :style="{ '--presence-hue': hue(user.id) }"
            >{{ initials(user.name) }}</span>
            <span
              v-if="hiddenCount > 0"
              class="presence-avatar presence-more"
            >+{{ hiddenCount }}</span>
          </span>
          <span class="presence-text">{{ summary }}</span>

          <!-- Everyone, with what they are doing; opens on hover and keyboard focus -->
          <div class="presence-popover" aria-hidden="true">
            <div class="presence-popover-title">{{ $t('common.presence.title') }}</div>
            <ul class="presence-list">
              <li
                v-for="user in others"
                :key="user.id"
              >
                <span
                  class="presence-avatar"
                  :style="{ '--presence-hue': hue(user.id) }"
                >{{ initials(user.name) }}</span>
                <span
                  class="presence-name"
                  :title="user.name"
                >{{ user.name }}</span>
                <span class="presence-mode">{{ user.mode === 'edit' ? $t('common.presence.editing') : $t('common.presence.viewing') }}</span>
              </li>
            </ul>
          </div>
        </div>
      </li>
    </Transition>
  </Teleport>
</template>

<script>
/**
 * "John is viewing" badge in the top bar of the annotator and the editor.
 *
 * Announces this user on the document (`documentPresenceJoin`) and shows everyone else the server reports
 * (`documentPresence`). The server decides who is visible: only people in the same study (collaborative) or
 * session, and never users of an anonymized study. The own user is filtered out here.
 *
 * @author Andrii Nikitin
 */
const MAX_AVATARS = 3;
/** Longer names are cut in the badge text (the popover shows the full name on hover) */
const MAX_NAME_LENGTH = 16;

export default {
  name: "DocumentPresence",
  props: {
    documentId: {type: Number, required: true},
    studySessionId: {type: Number, default: null},
    /** "view" (annotator) or "edit" (editor) */
    mode: {type: String, default: "view"},
  },
  data() {
    return {users: []};
  },
  sockets: {
    documentPresence(data) {
      if (Number(data?.documentId) === this.documentId) {
        this.users = Array.isArray(data.users) ? data.users : [];
      }
    },
    // The server's handlers are ready again after a reconnect: announce again
    ready() {
      this.join();
    },
  },
  computed: {
    userId() {
      return this.$store.getters["auth/getUserId"];
    },
    others() {
      return this.users
        .filter((user) => user.id !== this.userId)
        .sort((a, b) => String(a.name).localeCompare(String(b.name)));
    },
    shownAvatars() {
      return this.others.slice(0, MAX_AVATARS);
    },
    hiddenCount() {
      return Math.max(0, this.others.length - MAX_AVATARS);
    },
    /** Badge text: each name cut on its own, so a long first name does not hide the second */
    summary() {
      return this.buildSummary(this.shortName);
    },
    /** Same sentence with full names, for screen readers */
    fullSummary() {
      return this.buildSummary((name) => name);
    },
  },
  watch: {
    documentId(newId, oldId) {
      if (oldId) this.leave(oldId);
      this.users = [];
      this.join();
    },
    studySessionId() {
      this.join();
    },
    // e.g. the editor switches to read-only (history view): "editing" becomes "viewing"
    mode() {
      this.join();
    },
  },
  mounted() {
    this.join();
  },
  beforeUnmount() {
    this.leave(this.documentId);
  },
  methods: {
    /**
     * "John is viewing" / "John and Anna are here" / "John and 3 others are here".
     * @param {function(string): string} format How a name is written
     * @returns {string}
     */
    buildSummary(format) {
      const [first, second] = this.others;
      if (!first) return "";
      if (this.others.length === 1) {
        return first.mode === "edit"
          ? this.$t("common.presence.oneEditing", {name: format(first.name)})
          : this.$t("common.presence.oneViewing", {name: format(first.name)});
      }
      if (this.others.length === 2) {
        return this.$t("common.presence.two", {first: format(first.name), second: format(second.name)});
      }
      return this.$t("common.presence.many", {name: format(first.name), count: this.others.length - 1});
    },
    shortName(name) {
      const text = String(name || "");
      return text.length > MAX_NAME_LENGTH ? text.slice(0, MAX_NAME_LENGTH - 1).trimEnd() + "…" : text;
    },
    join() {
      if (!this.documentId) return;
      this.$socket.emit("documentPresenceJoin", {
        documentId: this.documentId,
        studySessionId: this.studySessionId || null,
        mode: this.mode,
      });
    },
    leave(documentId) {
      if (!documentId) return;
      this.$socket.emit("documentPresenceLeave", {documentId});
    },
    initials(name) {
      const parts = String(name || "?").trim().split(/[\s._-]+/).filter(Boolean);
      const letters = parts.length > 1 ? parts[0][0] + parts[1][0] : (parts[0] || "?").slice(0, 2);
      return letters.toUpperCase();
    },
    /** Stable colour per user: the same person has the same avatar colour for everyone. */
    hue(id) {
      return (Number(id) * 137) % 360;
    },
  },
};
</script>

<style scoped>
.presence {
  --presence-avatar: 24px;

  position: relative;
  display: inline-flex;
  align-items: center;
  gap: .5rem;
  height: 32px;
  margin-right: .5rem;
  padding: 0 .75rem 0 .6rem;
  border: 1px solid var(--bs-border-color);
  border-radius: var(--care-radius-pill);
  background: var(--bs-body-bg);
  color: var(--bs-body-color);
  font-size: .8125rem;
  line-height: 1;
  white-space: nowrap;
  cursor: default;
  outline: none;
  transition: border-color var(--care-dur-fast) var(--care-ease), box-shadow var(--care-dur-fast) var(--care-ease);
}

[data-bs-theme="dark"] .presence {
  background: color-mix(in srgb, var(--bs-body-bg) 88%, #ffffff 12%);
}

.presence:hover,
.presence:focus-visible {
  border-color: color-mix(in srgb, var(--care-primary) 45%, var(--bs-border-color));
}

.presence:focus-visible {
  box-shadow: var(--care-focus-ring);
}

/* Small "live" dot */
.presence-live {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--bs-success);
}

/* Overlapping avatars */
.presence-avatars {
  display: inline-flex;
  align-items: center;
}

.presence-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: var(--presence-avatar);
  height: var(--presence-avatar);
  border-radius: 50%;
  background: hsl(var(--presence-hue, 220) 60% 90%);
  color: hsl(var(--presence-hue, 220) 45% 30%);
  font-size: .625rem;
  font-weight: 600;
  letter-spacing: .02em;
  box-shadow: 0 0 0 2px var(--bs-body-bg);
}

[data-bs-theme="dark"] .presence-avatar {
  background: hsl(var(--presence-hue, 220) 30% 30%);
  color: hsl(var(--presence-hue, 220) 70% 86%);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--bs-body-bg) 88%, #ffffff 12%);
}

.presence-avatars .presence-avatar + .presence-avatar {
  margin-left: -7px;
}

/* Someone typing in the editor: a ring in the primary colour */
.presence-avatar.is-editing {
  box-shadow: 0 0 0 2px var(--bs-body-bg), 0 0 0 3.5px var(--care-primary);
}

.presence-more {
  background: var(--bs-secondary-bg);
  color: var(--bs-secondary-color);
}

[data-bs-theme="dark"] .presence-more {
  background: var(--bs-secondary-bg);
  color: var(--bs-secondary-color);
}

.presence-text {
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--bs-secondary-color);
}

/* Popover with everyone */
.presence-popover {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  z-index: 1060;
  min-width: 220px;
  max-width: 300px;
  padding: .5rem;
  border: 1px solid var(--bs-border-color);
  border-radius: var(--care-radius-lg);
  background: var(--bs-body-bg);
  box-shadow: 0 12px 24px -6px rgb(var(--care-shadow-rgb) / .16), 0 4px 8px -4px rgb(var(--care-shadow-rgb) / .08);
  opacity: 0;
  visibility: hidden;
  transform: translateY(-4px);
  transition: opacity 120ms ease, transform 160ms var(--care-ease), visibility 0s linear 160ms;
}

[data-bs-theme="dark"] .presence-popover {
  background: color-mix(in srgb, var(--bs-body-bg) 90%, #ffffff 10%);
}

.presence:hover .presence-popover,
.presence:focus-visible .presence-popover {
  opacity: 1;
  visibility: visible;
  transform: translateY(0);
  transition: opacity 120ms ease, transform 160ms var(--care-ease), visibility 0s;
}

.presence-popover-title {
  padding: .25rem .5rem .4rem;
  color: var(--bs-secondary-color);
  font-size: .6875rem;
  font-weight: 600;
  letter-spacing: .04em;
  text-transform: uppercase;
}

/* Many people: the list scrolls instead of running off the screen */
.presence-list {
  max-height: 16rem;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
  scrollbar-width: thin;
}

.presence-list li {
  display: flex;
  align-items: center;
  gap: .6rem;
  padding: .35rem .5rem;
  border-radius: var(--care-radius-sm);
}

.presence-list .presence-avatar {
  box-shadow: none;
}

.presence-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--bs-emphasis-color);
  font-weight: 500;
}

.presence-mode {
  color: var(--bs-tertiary-color);
  font-size: .75rem;
}

/* Appear / disappear */
.presence-enter-active,
.presence-leave-active {
  transition: opacity 160ms ease, transform 200ms var(--care-ease);
}

.presence-enter-from,
.presence-leave-to {
  opacity: 0;
  transform: translateY(-3px);
}

/* Phones: avatars only, the names are in the popover */
@media (max-width: 767.98px) {
  .presence-text {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .presence,
  .presence-popover,
  .presence-enter-active,
  .presence-leave-active {
    transition: none;
  }
}
</style>
