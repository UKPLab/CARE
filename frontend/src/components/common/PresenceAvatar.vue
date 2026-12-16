<template>
  <span
    class="presence-avatar"
    :class="{ 'is-anonymous': person.anonymous }"
    :style="{ '--presence-hue': person.hue }"
  >
    <LoadIcon
      v-if="person.anonymous"
      :icon-name="person.icon"
      :size="12"
    />
    <template v-else>{{ person.initials }}</template>
  </span>
</template>

<script>
import LoadIcon from "@/basic/Icon.vue";

/**
 * Round avatar of a person in the live presence (see assets/presence.js): initials of a named person,
 * the role icon of an anonymous one ("Anonymous physicist" → lightning). The colour comes from the
 * person's key, so it is the same for everyone.
 */
export default {
  name: "PresenceAvatar",
  components: { LoadIcon },
  props: {
    /** A person from presencePeople() */
    person: { type: Object, required: true },
  },
};
</script>

<style scoped>
.presence-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: var(--presence-avatar, 24px);
  height: var(--presence-avatar, 24px);
  border-radius: 50%;
  background: hsl(var(--presence-hue, 220) 60% 90%);
  color: hsl(var(--presence-hue, 220) 45% 30%);
  font-size: .625rem;
  font-weight: 600;
  letter-spacing: .02em;
  line-height: 1;
}

[data-bs-theme="dark"] .presence-avatar {
  background: hsl(var(--presence-hue, 220) 30% 30%);
  color: hsl(var(--presence-hue, 220) 70% 86%);
}
</style>
