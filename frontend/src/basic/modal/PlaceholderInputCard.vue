<template>
      <div class="border rounded bg-body p-3 mb-3">
        <div class="d-flex align-items-center gap-2 mb-2">
          <span class="badge text-white" :style="{ backgroundColor: color }">
            {{ placeholder.text }}
          </span>
          <span class="badge bg-secondary text-uppercase">{{ placeholder.type }}</span>
        </div>

        <!-- Comparison Type (requires 2 inputs) -->
        <div v-if="placeholder.type === 'comparison'">
          <div class="mb-2">
            <label class="form-label">{{ $t('modals.placeholders.firstDataSource') }}</label>
            <select
              :value="value?.dataInput?.[0]?.value || ''"
              class="form-select"
              @change="$emit('comparison-change',0,$event.target.value)"
            >
              <option value="">{{ $t('modals.placeholders.selectFirstDataSource') }}</option>
              <option
                v-for="source in availableDataSources"
                :key="`${source.stepId}-${source.value}-0`"
                :value="source.value"
                :data-step-id="source.stepId"
              >
                {{ source.name }}
              </option>
            </select>
          </div>

          <div class="mb-2">
            <label class="form-label">{{ $t('modals.placeholders.secondDataSource') }}</label>
            <select
              :value="value?.dataInput?.[1]?.value || ''"
              class="form-select"
              @change="$emit('comparison-change',1,$event.target.value)"
            >
              <option value="">{{ $t('modals.placeholders.selectSecondDataSource') }}</option>
              <option
                v-for="source in availableDataSources"
                :key="`${source.stepId}-${source.value}-1`"
                :value="source.value"
                :data-step-id="source.stepId"
              >
                {{ source.name }}
              </option>
            </select>
          </div>
        </div>

        <!-- Single Input Types (text, chart) -->
        <div v-else>
          <label class="form-label">{{ $t('modals.placeholders.dataSource') }}</label>
          <select
            :value="value?.dataInput?.value || ''"
            class="form-select"
            @change="$emit('single-change',$event.target.value)"
          >
            <option value="">{{ $t('modals.placeholders.selectDataSource') }}</option>
            <option
              v-for="source in availableDataSources"
              :key="`${source.stepId}-${source.value}`"
              :value="source.value"
              :data-step-id="source.stepId"
            >
              {{ source.name }}
            </option>
          </select>
        </div>
      </div>
</template>
<script>
export default {
  name:'PlaceholderInputCard',
  props:{placeholder:{type:Object,required:true},color:{type:String,required:true},value:{type:Object,default:null},availableDataSources:{type:Array,required:true}},
  emits:['comparison-change','single-change'],
};
</script>
