<template>
  <div class="moodle-options-step">
    <MoodleOptions
      ref="moodleOptionsForm"
      :model-value="moodleOptions"
      with-assignment-id
      :initial-assignments="assignments"
      @update:model-value="$emit('update:moodleOptions', $event)"
      @assignments-change="$emit('update:assignments', $event)"
    />
    <ShareModeOptions
      class="mt-4 pt-3 border-top"
      :mode="mode"
      :expiry="expiry"
      @update:mode="$emit('update:mode', $event)"
      @update:expiry="$emit('update:expiry', $event)"
    />
  </div>
</template>

<script>
import MoodleOptions from "@/basic/form/MoodleOptions.vue";
import ShareModeOptions from "./ShareModeOptions.vue";

/**
 * Second step of Share Login via Moodle: Moodle course and assignment, what to share
 * (stored initial password or a link to set a password) and, for links, how long they stay valid.
 *
 * @author: Mélissa Loew
 */
export default {
  name: "MoodleOptionsStep",
  components: { MoodleOptions, ShareModeOptions },
  props: {
    moodleOptions: {
      type: Object,
      required: true,
    },
    mode: {
      type: String,
      required: true,
    },
    expiry: {
      type: Object,
      required: true,
    },
    // Assignment list from "Refresh", kept by the stepper so it survives going back and forth
    assignments: {
      type: Array,
      required: true,
    },
    // Load the course's assignments on open instead of waiting for a Refresh click
    autoLoadAssignments: {
      type: Boolean,
      default: false,
    },
  },
  emits: ["update:moodleOptions", "update:mode", "update:expiry", "update:assignments"],
  mounted() {
    if (this.autoLoadAssignments && this.assignments.length === 0) {
      this.$refs.moodleOptionsForm.fetchAssignments();
    }
  },
};
</script>
