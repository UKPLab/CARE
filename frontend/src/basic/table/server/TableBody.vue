<template>
<tbody :ref="el => controller.setViewRef('tableBody', el)">
        <tr v-if="controller.isInfiniteMode && controller.topSpacerHeight > 0">
          <td
            :colspan="controller.emptyColspan"
            class="virtual-spacer-fill"
            :style="{ height: controller.topSpacerHeight + 'px' }"
          ></td>
        </tr>
        <!-- First load: show the loader from the very first paint. It used to appear only after
             600 ms (queryLoadingVisible), so a fast server answer followed by a slow render
             (weak CPU) left an empty table until the rows finally painted. Kept until the
             first result is applied, i.e. it is replaced by the rows in the same render. -->
        <template v-if="controller.initialLoadPending && !controller.isInfiniteMode">
          <tr class="table-initial-loading">
            <td
              :colspan="controller.emptyColspan"
              class="text-center"
            >
              <Loader
                :loading="true"
                :text="$t('common.loading')"
              />
            </td>
          </tr>
        </template>
        <template v-else-if="!controller.showPlaceholderRows && controller.total > 0 && controller.queryItems.length === 0">
          <tr>
            <td
              :colspan="controller.emptyColspan"
              class="text-center"
            >
              {{ $t('common.loadingFromServer') }}
            </td>
          </tr>
        </template>
        <template v-else-if="!controller.showPlaceholderRows && controller.queryItems.length === 0">
          <tr>
            <td
              :colspan="controller.emptyColspan"
              class="text-center"
            >
              <div class="table-empty-cell">
                <slot
                  name="empty"
                  :searching="controller.hasActiveSearch"
                  :search-text="controller.search.trim()"
                  :loading="controller.resultsLoading || controller.initialLoadPending"
                  :clear-search="controller.clearSearch"
                >
                  <!-- Hold the empty scene until the search results are in, so it does not flash.
                       Hidden, not removed: removing it collapsed the row while loading, so a modal
                       around the table shrank for a moment and cut off the search menu. -->
                  <TableEmptyState
                    :style="(!controller.resultsLoading && !controller.initialLoadPending) || controller.hasActiveSearch ? null : {visibility: 'hidden'}"
                    :aria-hidden="(!controller.resultsLoading && !controller.initialLoadPending) || controller.hasActiveSearch ? null : 'true'"
                    :searching="controller.hasActiveSearch"
                    :search-text="controller.search.trim()"
                    :action-label="controller.hasActiveSearch ? '' : controller.emptyAction?.label"
                    :action-icon="controller.emptyAction?.icon"
                    compact
                    @clear="controller.clearSearch"
                    @action="controller.emptyAction?.handler()"
                  />
                </slot>
              </div>
            </td>
          </tr>
        </template>
        <!-- v-else stays off the v-for. Sharing them made the first real row throw nextSibling. -->
        <template v-else>
          <!-- Per-row state as plain values: a change re-renders only the rows whose value changed
               (see TableRow.vue, "Performance") -->
          <TableRow
            v-for="(r, rowIndex) in controller.tableData"
            :key="r.__sid || r.id"
            :row="r"
            :row-index="rowIndex"
            :selected="controller.selectableRows && controller.isRowSelected(r)"
            :deleting="controller.isDeletingRow(r.id)"
            :placeholder="controller.isPlaceholderRow(r.id)"
            :updated="controller.isUpdatedRow(r.id)"
            :entering="controller.isEnteringRow(r.id)"
            :entering-bottom="controller.isEnteringBottomRow(r.id)"
            :stripe-odd="controller.isInfiniteMode && (controller.infiniteSliceStart + rowIndex) % 2 === 1"
          />
        </template>
        <tr v-if="controller.isInfiniteMode && controller.bottomSpacerHeight > 0">
          <td
            :colspan="controller.emptyColspan"
            class="virtual-spacer-fill"
            :style="{ height: controller.bottomSpacerHeight + 'px' }"
          ></td>
        </tr>
      </tbody>
</template>
<script>
import TableRow from "./TableRow.vue";
import TableEmptyState from "../EmptyState.vue";
import Loader from "@/basic/Loading.vue";

export default {
name:"BackendTableBody",
components: { TableRow, TableEmptyState, Loader },
inject: { controller: { from: "backendTableController" } },
methods: {

}
};
</script>

<style scoped>
.virtual-spacer-fill {
  padding: 0;
  border: 0;
  pointer-events: none;
}
/* This tbody is the root here; .table-wrapper (ScrollShell) carries the reload phase. */
.table-wrapper tbody {
  transition: opacity 0.22s ease, filter 0.22s ease;
}
/* Banner reload: the rows fade out, then in again. */
.table-wrapper.pending-load-out tbody {
  opacity: 0.28;
  filter: saturate(0.7);
}
.table-wrapper.pending-load-in tbody {
  opacity: 1;
  filter: none;
}
@media (prefers-reduced-motion: reduce) {
  .table-wrapper tbody {
    transition: none;
  }
}
/* Row states; the rows themselves are TableRow roots, so reach them below this tbody. */
:deep(.row-deleting td) {
  position: relative;
  z-index: 0;
  animation: row-delete-flash 0.75s ease forwards;
}
@keyframes row-delete-flash {
  0% {
    background-color: rgba(220, 53, 69, 0.55);
    box-shadow: inset 3px 0 0 #dc3545;
    opacity: 1;
  }
  45% {
    background-color: rgba(220, 53, 69, 0.32);
    box-shadow: inset 3px 0 0 #dc3545;
    opacity: 1;
  }
  100% {
    background-color: rgba(220, 53, 69, 0.08);
    box-shadow: inset 3px 0 0 transparent;
    opacity: 0;
  }
}
:deep(.row-placeholder) {
  pointer-events: none;
}
:deep(.row-placeholder td) {
  opacity: 1 !important;
  color: transparent !important;
  border-color: var(--bs-border-color-translucent) !important;
  background: linear-gradient(
    90deg,
    var(--bs-secondary-bg) 0%,
    var(--bs-tertiary-bg) 40%,
    var(--bs-secondary-bg) 80%
  ) !important;
  background-size: 200% 100% !important;
  animation: skeleton-shimmer 1.1s ease-in-out infinite !important;
  animation-play-state: var(--care-decor-state, running) !important;
  box-shadow: none !important;
}
:deep(.row-placeholder td *) {
  visibility: hidden;
}
@keyframes skeleton-shimmer {
  0% {
    background-position: 100% 0;
  }
  100% {
    background-position: -100% 0;
  }
}
:deep(.row-updated td) {
  position: relative;
  z-index: 0;
  animation: row-update-flash 1.4s ease;
}
@keyframes row-update-flash {
  0% {
    background-color: rgba(25, 135, 84, 0.5);
    box-shadow: inset 3px 0 0 #198754;
  }
  45% {
    background-color: rgba(25, 135, 84, 0.28);
    box-shadow: inset 3px 0 0 #198754;
  }
  100% {
    background-color: transparent;
    box-shadow: inset 0 0 0 transparent;
  }
}
:deep(.row-entering td),
:deep(.row-entering-bottom td) {
  position: relative;
  z-index: 0;
}
:deep(.row-entering td) {
  animation: row-enter-flash 1.15s ease;
}
:deep(.row-entering-bottom td) {
  animation: row-enter-from-bottom 0.95s ease;
}
@keyframes row-enter-flash {
  0% {
    background-color: rgba(var(--bs-primary-rgb), 0.42);
    box-shadow: inset 3px 0 0 var(--bs-primary);
  }
  45% {
    background-color: rgba(25, 135, 84, 0.22);
    box-shadow: inset 3px 0 0 #198754;
  }
  100% {
    background-color: transparent;
    box-shadow: inset 0 0 0 transparent;
  }
}
@keyframes row-enter-from-bottom {
  0% {
    background-color: rgba(var(--bs-primary-rgb), 0.4);
    box-shadow: inset 0 -3px 0 var(--bs-primary);
    opacity: 0.15;
  }
  40% {
    background-color: rgba(25, 135, 84, 0.22);
    box-shadow: inset 0 -3px 0 #198754;
    opacity: 1;
  }
  100% {
    background-color: transparent;
    box-shadow: inset 0 0 0 transparent;
    opacity: 1;
  }
}
@media (prefers-reduced-motion: reduce) {
  :deep(.row-entering td),
  :deep(.row-entering-bottom td) {
    animation: none;
    background-color: rgba(25, 135, 84, 0.18);
  }

  :deep(.row-updated td) {
    animation: none;
    background-color: rgba(25, 135, 84, 0.22);
  }

  :deep(.row-deleting td) {
    animation: none;
    background-color: rgba(220, 53, 69, 0.35);
    opacity: 0.4;
  }

  :deep(.row-placeholder td) {
    animation: none !important;
    background: #eceff1 !important;
  }
}
</style>

<style scoped src="../table.css"></style>
