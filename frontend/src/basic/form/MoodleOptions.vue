<template>
  <BasicForm
    ref="form"
    v-model="moodleOptions"
    :fields="moodleOptionsFields"
  />
</template>

<script>
import { defineComponent } from "vue";
import BasicForm from "@/basic/Form.vue";
import deepEqual from "deep-equal";

export default defineComponent({
  components: { BasicForm },
  props: {
    withAssignmentId: {
      type: Boolean,
      default: false,
    },
    modelValue: {
      type: Object,
      required: false,
      default: () => {
        return {};
      },
    },
    // Assignments loaded earlier ([id, title, maxGrade]), so a re-created form keeps its dropdown
    initialAssignments: {
      type: Array,
      required: false,
      default: () => [],
    },
  },
  emits: ["update:modelValue", "select-assignment", "assignments-change"],
  data() {
    return {
      moodleOptions: {},
      assignments: [...this.initialAssignments],
      assignmentMaxGrades: {}, // Map of assignmentID -> maxGrade
    };
  },
  computed: {
    moodleCourseId() {
      return this.$store.getters["settings/getValue"]("rpc.moodleAPI.courseID");
    },
    showMoodleCourseId() {
      return this.$store.getters["settings/getValue"]("rpc.moodleAPI.showInput.courseID") === "true";
    },
    moodleAPIKey() {
      return this.$store.getters["settings/getValue"]("rpc.moodleAPI.apiKey");
    },
    showMoodleAPIKey() {
      return this.$store.getters["settings/getValue"]("rpc.moodleAPI.showInput.apiKey") === "true";
    },
    moodleAPIUrl() {
      return this.$store.getters["settings/getValue"]("rpc.moodleAPI.apiUrl");
    },
    showMoodleAPIUrl() {
      return this.$store.getters["settings/getValue"]("rpc.moodleAPI.showInput.apiUrl") === "true";
    },
    moodleOptionsFields() {
      if (this.withAssignmentId) {
        const assignmentField = {
          key: "assignmentID",
          label: this.$t('moodle.assignmentId'),
          required: true,
          suffix: {
            text: this.$t('moodle.refresh'),
            onClick: this.fetchAssignments,
            tooltip: this.$t('moodle.refreshTooltip'),
          },
        };

        if (this.assignments.length > 0) {
          assignmentField.type = "select";
          assignmentField.options = this.assignments.map(([id,title]) => ({
            value: id,
            name: title,
          }));
          assignmentField.icon = "list";
        } else {
          assignmentField.type = "text";
          // NOTE: This text field should be given a default value, so the parent component can have access to this field.
          // Please refer to commit#2c717d2.
          assignmentField.default = "";
          assignmentField.placeholder = this.$t('moodle.placeholders.assignmentId');
        }

        return [...this.basicMoodleOptionsFields, assignmentField];
      } else {
        return this.basicMoodleOptionsFields;
      }
    },
    basicMoodleOptionsFields() {
      const optionFields = [];
      if (this.showMoodleCourseId) {
        optionFields.push({
          key: "courseID",
          label: this.$t('moodle.courseId'),
          type: "text",
          required: true,
          default: this.moodleCourseId,
          placeholder: this.$t('moodle.placeholders.courseId'),
        });
      }

      if (this.showMoodleAPIKey) {
        optionFields.push({
          key: "apiKey",
          label: this.$t('moodle.apiKey'),
          type: "text",
          required: true,
          default: this.moodleAPIKey,
          placeholder: this.$t('moodle.placeholders.apiKey'),
        });
      }

      if (this.showMoodleAPIUrl) {
        optionFields.push({
          key: "apiUrl",
          label: this.$t('moodle.apiUrl'),
          type: "text",
          required: true,
          default: this.moodleAPIUrl,
          placeholder: this.$t('moodle.placeholders.apiUrl'),
        });
      }

      return optionFields;
    },
  },
  watch: {
    // Lets a parent keep the loaded list and check that the chosen assignment came from it
    assignments() {
      this.$emit("assignments-change", this.assignments);
    },
    moodleOptions: {
      handler() {

        if (this.moodleOptions.assignmentID && typeof this.moodleOptions.assignmentID === 'object') {
          this.moodleOptions.assignmentID = this.moodleOptions.assignmentID.value; 
        }
        if (typeof this.moodleOptions.assignmentID === 'string') {
          this.moodleOptions.assignmentID = Number(this.moodleOptions.assignmentID); // make sure it’s a number
        }

        if (!deepEqual(this.moodleOptions, this.modelValue)) {
          this.$emit("update:modelValue", this.moodleOptions);
        }
        
        // Emit max grade when assignment is selected
        if (this.moodleOptions.assignmentID && this.assignmentMaxGrades[this.moodleOptions.assignmentID] !== undefined) {
          this.$emit("select-assignment", {
            assignmentID: this.moodleOptions.assignmentID,
            maxGrade: this.assignmentMaxGrades[this.moodleOptions.assignmentID]
          });
        }

        if (this.withAssignmentId) {
          if (!this.moodleOptions.courseID || !this.moodleOptions.apiKey || !this.moodleOptions.apiUrl) {
            this.assignments = [];
            return;
          }
        }
      },
      deep: true,
    },
    modelValue: {
      handler() {
        this.moodleOptions = this.withSettingsDefaults(this.modelValue);
      },
      deep: true,
    },
  },
  mounted() {
    this.moodleOptions = this.withSettingsDefaults(this.modelValue);
  },
  methods: {
    withSettingsDefaults(value) {
      return {
        courseID: this.moodleCourseId,
        apiKey: this.moodleAPIKey,
        apiUrl: this.moodleAPIUrl,
        ...(value && typeof value === "object" ? value : {}),
      };
    },
    reset() {
      this.moodleOptions = this.withSettingsDefaults({});
    },
    validate() {
      return this.$refs.form.validate();
    },
    fetchAssignments() {
      this.$socket.emit(
        "assignmentGetInfo",
        {
          options: {
            courseID: this.moodleOptions.courseID,
            apiKey: this.moodleOptions.apiKey,
            apiUrl: this.moodleOptions.apiUrl,
          },
        },
        (res) => {
          this.assignments = res.success ? res["data"] : [];
          // Store max grades map when fetching assignments
          this.assignmentMaxGrades = {};
          this.assignments.forEach(([id, , maxGrade]) => {
            if (maxGrade !== undefined) {
              this.assignmentMaxGrades[id] = maxGrade;
            }
          });
        }
      );
    },
  },
});
</script>

<style scoped></style>
