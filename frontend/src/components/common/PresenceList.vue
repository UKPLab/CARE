<template>
  <ul
    class="presence-list"
    :class="{ 'is-compact': compact }"
  >
    <li
      v-for="person in shown"
      :key="person.key"
    >
      <PresenceAvatar :person="person" />
      <span
        class="presence-name"
        :title="person.label"
      >{{ person.label }}</span>
      <span class="presence-mode">{{ $t('common.presence.viewing') }}</span>
    </li>
    <li
      v-if="hiddenCount > 0"
      class="presence-more-line"
    >
      {{ $t('common.presence.andMore', { count: hiddenCount }) }}
    </li>
  </ul>
</template>

<script>
import PresenceAvatar from "@/components/common/PresenceAvatar.vue";

/** Everyone after this many people is summed up as "and N more" */
const MAX_LISTED = 5;

/**
 * Who is in the live presence and what they are doing, for the popovers of the top-bar badge
 * and the study cards: the first five, then "and N more".
 */
export default {
  name: "PresenceList",
  components: { PresenceAvatar },
  props: {
    /** People from presencePeople() */
    people: { type: Array, required: true },
    /** Smaller rows, for the popover on a study card */
    compact: { type: Boolean, default: false },
    /** Everyone, no "and N more" (Inspect Sessions; the caller makes the list scroll) */
    all: { type: Boolean, default: false },
  },
  computed: {
    shown() {
      return this.all ? this.people : this.people.slice(0, MAX_LISTED);
    },
    hiddenCount() {
      return this.all ? 0 : Math.max(0, this.people.length - MAX_LISTED);
    },
  },
};
</script>

<style scoped>
.presence-list {
  margin: 0;
  padding: 0;
  list-style: none;
  white-space: nowrap;
}

.presence-list li {
  display: flex;
  align-items: center;
  gap: .6rem;
  padding: .35rem .5rem;
  border-radius: var(--care-radius-sm);
}

.presence-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  line-height: 1.4;
  text-overflow: ellipsis;
  color: var(--bs-emphasis-color);
  font-weight: 500;
}

.presence-mode {
  color: var(--bs-tertiary-color);
  font-size: .75rem;
}


.presence-list li.presence-more-line {
  color: var(--bs-secondary-color);
  font-size: .75rem;
}

/* Study card popover: smaller text, avatars and spacing */
.presence-list.is-compact {
  --presence-avatar: 20px;

  font-size: .8125rem;
}

.presence-list.is-compact li {
  gap: .45rem;
  padding: .2rem .35rem;
}

.presence-list.is-compact .presence-mode,
.presence-list.is-compact li.presence-more-line {
  font-size: .6875rem;
}
</style>
