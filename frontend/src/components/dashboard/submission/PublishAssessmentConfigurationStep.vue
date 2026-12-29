<template>
  <div class="mb-3">
    <label class="form-label"><b>{{ $t("submission.publishAssessment.selectConfiguration") }}</b></label>
    <p class="small text-muted mb-3">
      {{ $t("submission.publishAssessment.selectConfigurationDescription") }}
    </p>
    <BasicTable
      :model-value="modelValue"
      :data="configurationsTable"
      :columns="columns"
      :options="tableOptions"
      :max-table-height="350"
      @update:model-value="$emit('update:modelValue', $event)"
    />
  </div>
</template>

<script>
import BasicTable from "@/basic/Table.vue";
import { versionRows } from "./helpers/publishAssessmentSources.js";

/**
 * First step of the publish-assessment stepper: pick the assessment version whose scores are published
 * (loaded with assessmentGetSelectable; the row id is the version id).
 *
 * @author: CARE Team
 */
export default {
  name: "PublishAssessmentConfigurationStep",
  components: { BasicTable },
  props: {
    modelValue: {
      type: Array,
      required: true,
    },
  },
  emits: ["update:modelValue"],
  data() {
    return {
      versions: [],
      tableOptions: {
        striped: true,
        hover: true,
        bordered: false,
        borderless: false,
        small: false,
        selectableRows: true,
        singleSelect: true,
        pagination: 10,
        search: true,
      },
    };
  },
  computed: {
    configurationsTable() {
      return versionRows({
        versions: this.versions,
        language: this.$i18n.locale,
        latestLabel: this.$t("submission.publishAssessment.latest"),
      });
    },
    columns() {
      return [
        { name: this.$t("common.name"), key: "name" },
        { name: this.$t("submission.publishAssessment.columns.version"), key: "version" },
        { name: this.$t("submission.publishAssessment.columns.created"), key: "createdAt" },
      ];
    },
  },
  mounted() {
    this.$socket.emit("assessmentGetSelectable", {}, (res) => {
      this.versions = res?.success && Array.isArray(res.data) ? res.data : [];
    });
  },
};
</script>
