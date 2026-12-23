<template>
  <!-- Right side of the top bar, next to the other page actions -->
  <Teleport to="#topBarNavItems">
    <Transition name="presence">
      <li
        v-if="people.length"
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
            <PresenceAvatar
              v-for="person in shownAvatars"
              :key="person.key"
              :person="person"
            />
            <span
              v-if="hiddenCount > 0"
              class="presence-avatar presence-more"
            >+{{ hiddenCount }}</span>
          </span>
          <span class="presence-text">{{ summary }}</span>

          <!-- Everyone, with what they are doing; opens on hover and keyboard focus -->
          <div class="presence-popover care-menu" aria-hidden="true">
            <div class="presence-popover-title">{{ $t('common.presence.title') }}</div>
            <PresenceList :people="people" />
          </div>
        </div>
      </li>
    </Transition>
  </Teleport>
</template>

<script>
import PresenceAvatar from "@/components/common/PresenceAvatar.vue";
import PresenceList from "@/components/common/PresenceList.vue";
import { presencePeople } from "@/assets/presence.js";

const MAX_AVATARS = 3;
/** Longer user names are cut in the badge text (the popover shows the full name). Pseudonyms are never cut. */
const MAX_NAME_LENGTH = 16;

/**
 * "John is viewing" badge in the top bar, for everyone working on the same thing:
 * - kind "session": one session of a collaborative study, opened by the study, session or review link
 *   (people in other sessions of the same study are not shown; non-collaborative studies have no badge)
 * - kind "document": a document link, also of a published document
 *
 * It sits on the page (Study.vue, Document.vue), not in a step, so it stays while the user moves between
 * steps. Only "is here" is shared, never which step someone has open (no tracking of a person's way
 * through a study). The server decides who is visible and sends anonymous people as a pseudonym only
 * ("Curious physicist"); the own user is never in the list.
 *
 * @author Andrii Nikitin
 */
export default {
  name: "PresenceBadge",
  components: { PresenceAvatar, PresenceList },
  props: {
    kind: {type: String, required: true},
    /** id of the study, study session or document of the link */
    targetId: {type: Number, required: true},
  },
  data() {
    return {room: null, users: []};
  },
  sockets: {
    presence(data) {
      if (!data?.room) return;
      const users = Array.isArray(data.users) ? data.users : [];
      // The server sends the list before it answers presenceJoin: keep it until the room is known
      this.latestByRoom[data.room] = users;
      if (data.room === this.room) this.users = users;
    },
    // The server's handlers are ready again after a reconnect: announce again
    ready() {
      this.join();
    },
  },
  computed: {
    people() {
      return presencePeople(this.users, this.$t);
    },
    shownAvatars() {
      return this.people.slice(0, MAX_AVATARS);
    },
    hiddenCount() {
      return Math.max(0, this.people.length - MAX_AVATARS);
    },
    /** Badge text: each name cut on its own, so a long first name does not hide the second */
    summary() {
      return this.buildSummary((person) => (person.anonymous ? person.label : this.shortName(person.label)));
    },
    /** Same sentence with full names, for screen readers */
    fullSummary() {
      return this.buildSummary((person) => person.label);
    },
  },
  watch: {
    kind() {
      this.rejoin();
    },
    targetId() {
      this.rejoin();
    },
  },
  created() {
    // Last list per room, not reactive: only the current room's list is shown
    this.latestByRoom = {};
  },
  mounted() {
    this.join();
  },
  beforeUnmount() {
    this.leave();
  },
  methods: {
    /**
     * "John is viewing" / "John and Anna are here" / "John and 3 others are here".
     * @param {function(Object): string} format How a person's name is written
     * @returns {string}
     */
    buildSummary(format) {
      const [first, second] = this.people;
      if (!first) return "";
      if (this.people.length === 1) {
        return this.$t("common.presence.oneViewing", {name: format(first)});
      }
      if (this.people.length === 2) {
        return this.$t("common.presence.two", {first: format(first), second: format(second)});
      }
      return this.$t("common.presence.many", {name: format(first), count: this.people.length - 1});
    },
    shortName(name) {
      const text = String(name || "");
      return text.length > MAX_NAME_LENGTH ? text.slice(0, MAX_NAME_LENGTH - 1).trimEnd() + "…" : text;
    },
    join() {
      if (!this.targetId) return;
      this.$socket.emit("presenceJoin", {kind: this.kind, id: this.targetId}, (res) => {
        this.room = res?.success ? res.data : null;
        this.users = (this.room && this.latestByRoom[this.room]) || [];
      });
    },
    leave() {
      if (this.room) this.$socket.emit("presenceLeave", {room: this.room});
      this.room = null;
      this.users = [];
      this.latestByRoom = {};
    },
    rejoin() {
      this.leave();
      this.join();
    },
  },
};
</script>

<style scoped>
.presence {
  --presence-avatar: 24px;
  --presence-bg: var(--bs-body-bg);

  position: relative;
  display: inline-flex;
  align-items: center;
  gap: .5rem;
  height: 32px;
  margin-right: .5rem;
  padding: 0 .75rem 0 .6rem;
  border: 1px solid var(--bs-border-color);
  border-radius: var(--care-radius-pill);
  background: var(--presence-bg);
  color: var(--bs-body-color);
  font-size: .8125rem;
  line-height: 1;
  white-space: nowrap;
  cursor: default;
  outline: none;
  transition: border-color var(--care-dur-fast) var(--care-ease), box-shadow var(--care-dur-fast) var(--care-ease);
}

[data-bs-theme="dark"] .presence {
  --presence-bg: var(--care-card-surface-raised);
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

/* Avatars overlap a little, without covering the initials */
.presence-avatars {
  display: inline-flex;
  align-items: center;
}

.presence-avatars .presence-avatar {
  box-shadow: 0 0 0 2px var(--presence-bg);
}

.presence-avatars .presence-avatar + .presence-avatar {
  margin-left: -2px;
}

.presence-more {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--presence-avatar);
  height: var(--presence-avatar);
  border-radius: 50%;
  background: var(--bs-border-color);
  color: var(--bs-body-color);
  font-size: .625rem;
  font-weight: 600;
  box-shadow: 0 0 0 2px var(--presence-bg);
}

/* Wide enough for two pseudonyms ("Meticulous neuroscientist and Observant computer scientist are here") */
.presence-text {
  max-width: 34rem;
  overflow: hidden;
  line-height: 1.4;
  text-overflow: ellipsis;
  color: var(--bs-secondary-color);
}

/* Popover with everyone: the shared menu box, placed below the badge */
.presence-popover {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  min-width: 220px;
  max-width: 360px;
  padding: .5rem;
  background: var(--presence-bg);
  opacity: 0;
  visibility: hidden;
  transform: translateY(-4px);
  transition: opacity var(--care-dur-fast) var(--care-ease), transform var(--care-dur-fast) var(--care-ease), visibility 0s linear var(--care-dur-fast);
}

.presence:hover .presence-popover,
.presence:focus-visible .presence-popover {
  opacity: 1;
  visibility: visible;
  transform: translateY(0);
  transition: opacity var(--care-dur-fast) var(--care-ease), transform var(--care-dur-fast) var(--care-ease), visibility 0s;
}

.presence-popover-title {
  padding: .25rem .5rem .4rem;
  color: var(--bs-secondary-color);
  font-size: .6875rem;
  font-weight: 600;
  letter-spacing: .04em;
  text-transform: uppercase;
}

/* Appear / disappear */
.presence-enter-active,
.presence-leave-active {
  transition: opacity var(--care-dur-fast) var(--care-ease), transform var(--care-dur-fast) var(--care-ease);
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
