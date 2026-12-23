<template>
  <Card
    class="dashboard-page"
    :title="$t('tags.title')"
  >
    <template #headerElements>
      <HeaderActions :actions="headerActions">
        <BasicButton
          class="btn-primary btn-sm"
          :title="$t('tags.addNewTagSet')"
          icon="plus"
          @click="$refs.tagSetModal.open(0)"
        />
      </HeaderActions>
    </template>
    <template #body>
      <BackendTable
        ref="tagSetsBackendTable"
        table="tag_set"
        :columns="columns"
        :query-filter="tagSetQueryFilter"
        :query-filter-schema="tagSetFilterSchema"
        :query-search-columns="tagSetSearchColumns"
        :enrich-row="enrichTagSetRow"
        :options="options"
        :buttons="buttons"
        :max-table-height="tableHeight"
        :empty-action="emptyAction"
        @action="action"
      />
    </template>
  </Card>
  <TagSetModal
    ref="tagSetModal"
  />
  <ConfirmModal ref="confirm"/>
  <ExportFormatModal
    ref="exportFormatModal"
    :title="$t('modals.importExport.wiring.tags.exportTitle')"
    @format-selected="onExportFormat"
  />
  <ImportFormatModal ref="importFormatModal" :title="$t('modals.importExport.wiring.tags.importTitle')" />
</template>

<script>
/**
 * Tags list component
 *
 * This dashboard component provides a view to update/edit and add tags
 *
 * Tag sets come page by page from the server (queryTable on tag_set); nothing is loaded into
 * Vuex. Owner name, "public" flag, tag count and tag names are model SQL
 * (tag_set.getQueryTableInjects), counted over the tags the viewer may read, as the Vuex
 * tag table did. Row changes arrive as tag_set deltas; a tag change refreshes its set too
 * (tag.getCompanionBroadcasts).
 *
 * @author Dennis Zyska
 */
import BasicButton from "@/basic/Button.vue";
import Card from "@/basic/dashboard/card/Card.vue";
import HeaderActions from "@/basic/dashboard/HeaderActions.vue";
import BackendTable from "@/basic/BackendTable.vue";
import TagSetModal from "./coordinator/TagSet.vue";
import ExportFormatModal from "@/basic/modal/ExportFormatModal.vue";
import ImportFormatModal from "@/basic/modal/ImportFormatModal.vue";

import {mapGetters} from "vuex";
import ConfirmModal from "@/basic/modal/ConfirmModal.vue";
import {dashboardRowAction, DASHBOARD_BADGES, confirmSoftDelete} from "@/basic/dashboard/actions.js";
import {DEFAULT_DASHBOARD_TABLE_OPTIONS, DASHBOARD_TABLE_HEIGHT} from "@/basic/dashboard/constants.js";
import {NUMERIC_OPERATORS_NE} from "@/basic/table/searchTokens.js";
import { resolveApiMessage } from "@/assets/utils";

export default {
  name: "DashboardTags",
  components: {Card, HeaderActions, BackendTable, ConfirmModal, BasicButton, TagSetModal, ExportFormatModal, ImportFormatModal},
  props: {
    'admin': {
      type: Boolean,
      required: false,
      default: false
    },
  },
  data() {
    return {
      // Mutable: BackendTable writes pagination.total.
      options: {
        ...DEFAULT_DASHBOARD_TABLE_OPTIONS,
        pagination: {
          serverSide: true,
          itemsPerPage: DEFAULT_DASHBOARD_TABLE_OPTIONS.pagination,
          total: 0,
        },
        search: true,
      },
      tableHeight: DASHBOARD_TABLE_HEIGHT,
      // null = export all
      exportTagSetId: null,
    }
  },
  computed: {
    /** Secondary header buttons; collapse into "..." when the header is too narrow. */
    headerActions() {
      return [
        {key: "import", text: this.$t('common.import'), icon: "upload", onClick: () => this.$refs.importFormatModal.open('tag_set')},
        {key: "exportAll", text: this.$t('common.exportAll'), title: this.$t('modals.importExport.wiring.tags.exportAllTooltip'), icon: "download", onClick: () => this.openExport(null)},
      ];
    },
    /** Same as the header create button; offered while the table is empty. */
    emptyAction() {
      return {
        label: this.$t('tags.addNewTagSet'),
        icon: "plus-lg",
        handler: () => this.$refs.tagSetModal.open(0),
      };
    },
    ...mapGetters({
      userId: 'auth/getUserId',
      username: 'auth/getUsername',
    }),
    columns() {
      return [
        {name: "", key: "select", type: "icon-selector"},
        {name: this.$t('common.name'), key: "name", sortable: true},
        {name: this.$t('common.createdAt'), key: "createdAt", type: "datetime", sortable: true},
        {name: this.$t('tags.columns.lastChange'), key: "updatedAt", type: "datetime", sortable: true},
        // Badge cells are formatted copies; sort on the raw value the server sends.
        {name: this.$t('common.public'), key: "published", type: "badge", sortable: true, sortKey: "isPublic"},
        {name: this.$t('tags.columns.user'), key: "user", type: "badge", sortable: true, sortKey: "creator_name"},
        // Not "tags": the tag set form reads a `tags` key of the row as its nested tag table.
        {name: this.$t('tags.columns.tags'), key: "tagBadge", type: "badge", sortable: true, sortKey: "tagCount"},
      ];
    },
    /** Filter chips; mirrors tag_set.getQueryTableFilterColumns (the server drops other keys). */
    tagSetFilterSchema() {
      return {
        createdAt: {label: this.$t('common.createdAt'), type: "date"},
        updatedAt: {label: this.$t('tags.columns.lastChange'), type: "date"},
        isPublic: {label: this.$t('common.public'), type: "boolean"},
        creator_name: {label: this.$t('tags.columns.user'), type: "text"},
        tagCount: {label: this.$t('tags.columns.tags'), type: "numeric", operators: NUMERIC_OPERATORS_NE},
      };
    },
    tagSetSearchColumns() {
      return ["name", "creator_name"];
    },
    tagSetQueryFilter() {
      // Filter by selected project
      return [{key: "projectId", value: this.projectId}];
    },
    buttons() {
      return [
        dashboardRowAction("copy", {
          title: this.$t('tags.copyTagSet'),
          action: "copyTagSet",
          stats: {
            tagSetId: "id",
          }
        }),
        dashboardRowAction("edit", {
          filter: [
            {key: "userId", value: this.userId},
          ],
          title: this.$t('tags.editTagSet'),
          action: "editTagSet",
          stats: {
            tagSetId: "id",
          }
        }),
        dashboardRowAction("delete", {
          filter: [
            {key: "userId", value: this.userId},
          ],
          title: this.$t('tags.deleteTagSet'),
          action: "deleteTagSet",
          stats: {
            tagSetId: "id",
          }
        }),
        dashboardRowAction("share", {
          filter: [
            {key: "public", value: false},
            {key: "userId", value: this.userId},
          ],
          filterMode: "and",
          title: this.$t('tags.shareTagSet'),
          action: "publishTagSet",
          stats: {
            tagSetId: "id",
          }
        }),
        dashboardRowAction("download", {
          title: this.$t('tags.exportTagSet'),
          action: "exportTagSet",
        }),
      ];
    },
    projectId() {
      return this.$store.getters["settings/getValueAsInt"]("projects.default");
    },
    selectedTagset() {
      return this.$store.getters['settings/getValueAsInt']("tags.tagSet.default");
    },
  },
  watch: {
    // The star is part of the enriched row; re-enrich the page when the default changes.
    selectedTagset() {
      this.$refs.tagSetsBackendTable?.refetchCurrentWindow?.();
    },
  },
  methods: {
    /**
     * Owner shown in the User column. No creator_name stays blank.
     * A live row can arrive before that name, so a set you just added uses your name.
     */
    tagSetOwner(row) {
      if (row.creator_name) return row.creator_name;
      if (row.userId != null && row.userId === this.userId) return this.username;
      return "";
    },
    /**
     * Display cells of one row. Raw `userId` / `public` stay on the row for the button filters.
     * @param {Object} row tag_set row with the server-side creator_name, isPublic, tagCount, tagNames
     * @returns {Object}
     */
    enrichTagSetRow(row) {
      const newD = {...row};
      const isPublic = !!(newD.public || newD.userId === null);
      newD.published = {
        text: isPublic ? this.$t('common.yes') : this.$t('common.no'),
        class: DASHBOARD_BADGES.publicPrivate[isPublic],
      };
      const owner = this.tagSetOwner(newD);
      newD.user = owner
        ? { text: owner, class: "bg-secondary" }
        : "";
      newD.select = {
        icon: (newD.id === this.selectedTagset) ? "star-fill" : "star",
        title: this.$t('tags.selectAsDefault'),
        action: "defaultTagSet",
        selected: newD.id === this.selectedTagset,
      };
      newD.tagBadge = {
        class: "bg-primary",
        tooltip: newD.tagNames || "",
        text: Number(newD.tagCount) || 0,
      };
      return newD;
    },
    /**
     * The tag set fields of a table row, for the form (the store has no tag sets).
     * @param {Object} row enriched row
     * @returns {Object}
     */
    formRow(row) {
      const {id, name, description, userId, public: isPublic, projectId} = row;
      return {id, name, description, userId, public: isPublic, projectId};
    },
    action(data) {
      switch (data.action) {
        case "copyTagSet":
          this.$refs.tagSetModal.copy(data.params.id, {}, this.formRow(data.params));
          break;
        case "editTagSet":
          this.$refs.tagSetModal.open(data.params.id, {}, this.formRow(data.params));
          break;
        case "deleteTagSet":
          this.deleteTagSet(data.params);
          break;
        case "publishTagSet":
          this.publishTagset(data.params);
          break;
        case "defaultTagSet":
          this.selectAsDefault(data.params);
          break;
        case "exportTagSet":
          this.openExport(data.params.id);
          break;
      }
    },
    openExport(tagSetId) {
      this.exportTagSetId = tagSetId;
      this.$refs.exportFormatModal.open();
    },
    // Tag sets and tags are not in the store, so the export file comes from the server.
    onExportFormat(format) {
      const tagSetId = this.exportTagSetId;
      this.$socket.emit("tagSetExport", tagSetId ? {tagSetId} : {}, (result) => {
        if (!result?.success) {
          this.eventBus.emit("toast", {
            title: this.$t("errors.download.exportFailedTitle"),
            message: resolveApiMessage(result),
            variant: "danger",
          });
          return;
        }
        this.$refs.exportFormatModal.downloadItems(result.data, format, tagSetId, "tag_set");
      });
    },
    deleteTagSet(row) {
      confirmSoftDelete(
        {
          confirmRef: this.$refs.confirm,
          socket: this.$socket,
          eventBus: this.eventBus,
        },
        {
          table: "tag_set",
          id: row.id,
          title: this.$t('tags.messages.deleteTitle'),
          message: this.$t('tags.messages.deleteConfirm'),
          failTitle: this.$t('errors.tags.tagSetDeleteFailed'),
          onSuccess: () => {
            this.eventBus.emit('toast', {
              title: this.$t('tags.messages.tagSetDeleted'),
              message: this.$t('tags.messages.tagSetDeletedMessage'),
              variant: "success"
            });
          },
        }
      );
    },
    publishTagset(row) {
      this.$refs.confirm.open(
        this.$t('tags.messages.publishTitle'),
        this.$t('tags.messages.publishConfirm'),
        "",
        (val) => {
          if (val) {
            this.$socket.emit("appDataUpdate", {
              table: "tag_set",
              data: {
                id: row.id,
                public: true
              }
            }, (result) => {
              if (result.success) {
                this.eventBus.emit('toast', {
                  title: this.$t('tags.messages.tagSetPublished'),
                  message: this.$t('tags.messages.tagSetPublishedMessage'),
                  variant: "success"
                });
              } else {
                this.eventBus.emit('toast', {
                  title: this.$t('errors.tags.tagSetPublishFailed'),
                  message: resolveApiMessage(result),
                  variant: "danger"
                });
              }
            });
          }
        }
      );
    },
    /**
     * @param {Object} row table row; tagCount counts the tags the viewer can read
     */
    selectAsDefault(row) {
      if (Number(row.tagCount) > 0) {
        this.$socket.emit("appSettingSet", {key: "tags.tagSet.default", value: row.id});
      } else {
        this.eventBus.emit('toast', {
          variant: "danger",
          title: this.$t('errors.tags.tagSetEmpty'),
          message: this.$t('errors.tags.tagSetEmptyMessage'),
        });
      }
    },
  },
}
</script>

<style scoped>
/* Same padding as DashboardListPage. */
:deep(.card-body) {
  padding: 1rem;
}
</style>