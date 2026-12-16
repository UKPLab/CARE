<template>
  <BackendTable
    v-if="showTable"
    ref="sessionTable"
    table="study_session"
    :columns="tableColumns"
    :query-filter="queryFilter"
    :query-scope="queryScope"
    :buttons="buttons"
    :enrich-row="(row) => processSession(row)"
    :options="tableOptions"
    :max-table-height="currentUserOnly ? null : '50vh'"
    @action="action"
  />
  <ConfirmModal ref="deleteConf" />
  <AssignUserModal ref="assignUserModal"/>
</template>

<script>
import BackendTable from "@/basic/BackendTable.vue";
import ConfirmModal from "@/basic/modal/ConfirmModal.vue";
import AssignUserModal from "@/components/dashboard/study/AssignUserStudySessionModal.vue";
import { dashboardRowAction, confirmSoftDelete } from "@/basic/dashboard/actions.js";
import { DEFAULT_DASHBOARD_TABLE_OPTIONS } from "@/basic/dashboard/constants.js";
import { isStudyOpen, ownSessionActions } from "./studyCardHelpers.js";
import { markRaw } from "vue";
import { presencePeople } from "@/assets/presence.js";
import SessionPresenceIconComponent from "./SessionPresenceIcon.vue";

/** Rendered by the table cells; raw, so the column list does not make the component reactive */
const SessionPresenceIcon = markRaw(SessionPresenceIconComponent);

/**
 * Table of study session with management buttons
 *
 * Table of study sessions included in the study session dashboard component.
 *
 * @author: Nils Dycke, Linyin Huang
 */
export default {
  name: "StudySessionTable",
  components: { BackendTable, ConfirmModal, AssignUserModal },
  props: {
    studyId: {
      type: Number,
      required: true,
    },
    study: {
      type: Object,
      default: null,
    },
    currentUserOnly: {
      type: Boolean,
      default: false,
      description: "If true, only shows sessions for the current user",
    },
    showClosed: {
      type: Boolean,
      default: false,
      description: "If true, shows only closed sessions for the current user",
    },
    showAll: {
      type: Boolean,
      default: false,
      description: "If true, shows all sessions",
    },
    showCopy: {
      type: Boolean,
      default: true,
      description: "If true, show this button",
    },
  },
  emits: ["update", "session-deleted", "session-opened"],
  data() {
    return {
      tableOptions: {
        ...DEFAULT_DASHBOARD_TABLE_OPTIONS,
        pagination: {
          serverSide: true,
          itemsPerPage: 10,
          total: 0,
        },
      },
      hasCopiedSessions: false,
      /** People in each session right now, by session id (from the server) */
      sessionPresence: {},
      watchingSessions: false,
    };
  },
  sockets: {
    sessionPresence(data) {
      if (!this.watchingSessions || Number(data?.studyId) !== Number(this.studyId)) return;
      this.sessionPresence = data.sessions || {};
    },
    // After a reconnect the server forgot what this table watches
    ready() {
      if (this.watchingSessions) this.watchSessions();
    },
  },
  computed: {
    /** Inspect Sessions of a collaborative study, for its owner or an admin (the server checks it again) */
    watchesPresence() {
      if (this.currentUserOnly || !this.studyRecord?.collab) return false;
      return this.$store.getters["auth/isAdmin"] || this.studyRecord.userId === this.userId;
    },
    canReadPrivateInformation() {
      return this.$store.getters["auth/checkRight"]("frontend.dashboard.studies.view.userPrivateInfo");
    },
    tableColumns() {
      const yesNoBadge = {
        keyMapping: { true: this.$t('common.yes'), false: this.$t('common.no') },
        classMapping: { true: "bg-success", false: "bg-danger" },
      };
      const columns = [
        { name: this.$t('common.id'), key: "id" },
        { name: this.$t('studies.columns.started'), key: "startParsed" },
        { name: this.$t('studies.columns.finished'), key: "finished", type: "badge", typeOptions: yesNoBadge },
      ];

      if (this.hasCopiedSessions) {
        columns.push({ name: this.$t('studies.columns.parentSessionId'), key: "parentStudySessionId" });
      }

      // Who works in each session now: a count, hover lists everyone (owner and admins, collaborative)
      if (this.watchesPresence) {
        columns.push({
          name: this.$t('common.presence.workingNow'),
          key: "presence",
          type: "component",
          typeOptions: {
            component: SessionPresenceIcon,
            props: (row) => ({
              label: this.$t('common.presence.sessionLabel', { id: row.id }),
              people: presencePeople(this.sessionPresence[row.id], this.$t),
            }),
          },
        });
      }

      if (this.currentUserOnly) {
        columns.push({ name: this.$t('studies.columns.resumable'), key: "resumable", type: "badge", typeOptions: yesNoBadge });
      } else {
        columns.unshift({ name: this.$t('common.user'), key: "userName" });

        if (this.canReadPrivateInformation) {
          columns.splice(1, 0, { name: this.$t('common.firstName'), key: "firstName" }, { name: this.$t('common.lastName'), key: "lastName" });
        }
      }

      return columns;
    },
    buttons() {
      // Every session row button is small and reports the session id in its stats.
      const sessionAction = (kind, overrides) => dashboardRowAction(kind, {
        options: { specifiers: { "btn-sm": true } },
        stats: { studySessionId: "id" },
        ...overrides,
      });

      return [
        this.currentUserOnly
          ? sessionAction("resume", {
            filter: [{ key: "showResumeButton", value: true }],
            title: this.$t('studies.resumeSession'),
            action: "openSession",
          })
          : sessionAction("open", {
            title: this.$t('dashboard.study.openSession'),
            action: "openSession",
          }),
        sessionAction("start", {
          filter: [{ key: "showStartButton", value: true }],
          title: this.$t('studies.startSession'),
          action: "startStudySession",
        }),
        sessionAction("inspect", {
          filter: [{ key: "showInspectButton", value: true }],
          title: this.$t('dashboard.study.inspectSession'),
          action: "reviewSession",
        }),
        ...(this.currentUserOnly ? [] : [sessionAction("link", {
          title: this.$t('dashboard.study.copySessionLink'),
          action: "copyStudySessionLink",
        })]),
        ...(this.showCopy ? [sessionAction("copy", {
          title: this.$t('dashboard.study.copySession'),
          action: "copySession",
        })] : []),
        sessionAction("delete", {
          filter: [{ key: "showDeleteButton", value: true }],
          title: this.$t('dashboard.study.deleteSession'),
          action: "deleteStudySession",
        }),
      ];
    },
    userId() {
      return this.$store.getters["auth/getUserId"];
    },
    studyRecord() {
      if (this.study && Number(this.study.id) === Number(this.studyId)) {
        return this.study;
      }
      return null;
    },
    showTable() {
      if (!this.studyRecord) return false;
      if (this.showAll || this.currentUserOnly) {
        return !(this.studyClosed && !this.showClosed && !this.showAll);
      }
      return false;
    },
    queryFilter() {
      const filter = [{key: "studyId", value: this.studyId}];
      if (this.currentUserOnly) {
        filter.push({key: "userId", value: this.userId});
      }
      return filter;
    },
    queryScope() {
      if (this.currentUserOnly) return null;
      return {inspect: {studyId: this.studyId}};
    },
    studyResumable() {
      return this.studyRecord ? this.studyRecord.resumable : false;
    },
    studyClosed() {
      return !!this.studyRecord && !isStudyOpen(this.studyRecord);
    },
  },
  watch: {
    studyId() {
      this.refreshCopiedColumn();
    },
    watchesPresence() {
      this.watchSessions();
    },
  },
  mounted() {
    this.refreshCopiedColumn();
    this.watchSessions();
  },
  beforeUnmount() {
    this.stopWatchingSessions();
  },
  methods: {
    /** Asks the server who works in each session of this study now and keeps it up to date */
    watchSessions() {
      this.sessionPresence = {};
      if (!this.watchesPresence) {
        this.stopWatchingSessions();
        return;
      }
      this.watchingSessions = true;
      this.$socket.emit("presenceWatchSessions", { studyId: this.studyId });
    },
    /** Stops the live updates; only if this table started them, so other tables keep theirs */
    stopWatchingSessions() {
      if (!this.watchingSessions) return;
      this.watchingSessions = false;
      this.sessionPresence = {};
      this.$socket.emit("presenceWatchSessions", { studyId: 0 });
    },
    /**
     * Display fields and button flags for one session row.
     * @param {Object} session raw study_session row
     * @returns {Object}
     */
    processSession(session) {
      const processedSession = { ...session };

      processedSession.startParsed = this.formatDate(session.start);
      processedSession.finished = session.end !== null;
      processedSession.parentStudySessionId = session.parentStudySessionId ?? "-";
      // The presence cell shows live data (sessionPresence); the key only has to exist for the table
      processedSession.presence = session.id;
      if (this.currentUserOnly) {
        const actions = ownSessionActions(session, this.studyRecord, {
          studyClosed: this.studyClosed,
          showClosed: this.showClosed,
          userId: this.userId,
        });
        processedSession.resumable = this.studyResumable;
        processedSession.showResumeButton = actions.resume;
        processedSession.showDeleteButton = actions.delete;
        processedSession.showStartButton = actions.start;
        processedSession.showInspectButton = actions.inspect;
      } else {
        processedSession.showDeleteButton =
          this.userId === this.studyRecord.createdByUserId || this.$store.getters["auth/isAdmin"];
      }

      return processedSession;
    },
    formatDate(date) {
      return date ? new Date(date).toLocaleString() : this.$t('dashboard.study.notYet');
    },
    refetch() {
      this.$refs.sessionTable?.refetchCurrentWindow?.();
      this.refreshCopiedColumn();
    },
    refreshCopiedColumn() {
      if (!this.showTable || !this.$socket) {
        this.hasCopiedSessions = false;
        return;
      }
      const payload = {
        table: "study_session",
        filter: [
          ...this.queryFilter,
          {key: "parentStudySessionId", type: "not", value: null},
        ],
        query: {limit: 1, sort: {column: "id", direction: "ASC"}},
      };
      if (this.queryScope) {
        payload.scope = this.queryScope;
      }
      this.$socket.emit("queryTable", payload, (response) => {
        this.hasCopiedSessions = !!response?.success && (response.data?.meta?.total || 0) > 0;
      });
    },
    action(data) {
      switch (data.action) {
        case "openSession": {
          const prefix = this.currentUserOnly ? "session" : "review";
          this.$router.push(`/${prefix}/${data.params.hash}`);
          this.$emit("session-opened", data.params);
          break;
        }
        case "startStudySession":
          this.$router.push("/session/" + data.params.hash);
          break;
        case "reviewSession":
          this.$router.push("/review/" + data.params.hash);
          break;
        case "copyStudySessionLink":
          this.copyURL(data.params.hash);
          break;
        case "deleteStudySession":
          this.confirmDelete(data.params);
          break;
        case "copySession":
          this.copySession(data.params);
          break;
      }
    },
    confirmDelete(params) {
      confirmSoftDelete(
        {
          confirmRef: this.$refs.deleteConf,
          socket: this.$socket,
          eventBus: this.eventBus,
        },
        {
          table: "study_session",
          id: params.id,
          title: this.$t('dashboard.study.deleteSession'),
          message: this.$t('dashboard.study.deleteSessionNote'),
          failTitle: this.$t('dashboard.study.studySessionNotDeleted'),
          onSuccess: () => {
            this.toast(this.$t('dashboard.study.studySessionDeleted'), this.$t('dashboard.study.studySessionHasBeenDeleted'), "success");
            this.$emit("session-deleted", params.id);
          },
        }
      );
    },
    async copyURL(hash) {
      const link = `${window.location.origin}/review/${hash}`;
      try {
        await navigator.clipboard.writeText(link);
        this.toast(this.$t('studies.messages.linkCopied'), this.$t('dashboard.study.studySessionCopiedMessage'), "success");
      } catch (_error) {
        this.toast(this.$t('errors.clipboard.linkNotCopied'), this.$t('errors.clipboard.couldNotCopyStudySession'), "danger");
      }
    },
    async copySession(params) {
      this.$refs.assignUserModal.open(params);
    },
    toast(title, message, variant) {
      this.eventBus.emit("toast", { title, message, variant });
    },
  },
};
</script>
