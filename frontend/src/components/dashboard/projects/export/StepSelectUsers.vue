<template>
  <div>
    <h6>{{ $t('dashboard.projects.exportSelectUsers.title') }}</h6>

    <BasicTable
      v-if="userTableData.length > 0"
      v-model="selectedUsers"
      :columns="userTable.columns"
      :data="userTableData"
      :options="userTable.options"
    />

    <div v-else class="alert alert-warning">
      <span>{{ $t('dashboard.projects.exportSelectUsers.noUsersFound') }}</span>
    </div>

  </div>
</template>

<script>
import BasicTable from "@/basic/Table.vue";
import { localizedText } from "assessment-score";
import { assessmentToken, assessmentTokenLabel } from "@/components/study/helpers/assessmentSource.js";

/**
 * Resolves the "variable" column for the user-selection table based on export type
 * (submissions count / documents count / assessment version).
 * @param {(key: string, params?: Object) => string} t - Translation function ($t from the calling component).
 * @param {string} exportType - The current export type.
 * @param {Array<Object>} userTableData - Current table rows, used to build the grades filter options.
 * @param {function(string|number): string} assessmentLabel - Filter label of an assessment token (see assessmentToken).
 * @returns {Object} A column definition to slot into the table's columns array.
 */
function getExportTypeColumn(t, exportType, userTableData, assessmentLabel) {
    const columnsByExportType = {
        submissions: { name: t('dashboard.projects.exportSelectUsers.submissions'), key: "count", sortable: true },
        documents: { name: t('dashboard.projects.exportSelectUsers.documents'), key: "count", sortable: true },
        studies: { name: t('dashboard.projects.exportSelectUsers.studies'), key: "count", sortable: true },
        grades: {
            name: t('dashboard.projects.exportSelectUsers.assessments'),
            key: "assessmentName",
            sortable: true,
            filter: [...new Set(userTableData.flatMap(row => row.assessmentTokens))]
              .sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }))
              .map(token => ({
                  key: token,
                  name: assessmentLabel(token),
              })),
        },
    };
    return columnsByExportType[exportType] || columnsByExportType.documents;
}

/**
 * StepSelectUsers
 *
 * This component renders an interactive data table allowing the user to select 
 * specific users for download. It adjusts data visibility depending
 * on the user's rights to see the full names or not.
 *
 * @author Mélissa Loew
 */

export default {
  name: "StepSelectUsers",
  components: { BasicTable },
  props: {
    projectId: {
      type: [Number, String],
      required: true
    },
    modelValue: {
      type: Array,
      default: () => []
    },
    exportType: {
      type: String,
      default: 'documents'
    }
  },
  emits: ['update:modelValue'],
  data() {
    // assessment versions by id (assessmentGetSelectable), for the labels of steps that pin a version
    return { assessmentVersions: {} };
  },
  computed: {
    selectedUsers: {
      get() {
        return this.modelValue;
      },
      set(value) {
        this.$emit('update:modelValue', value);
      }
    },
    hasPrivateInfoRight() {
      return this.$store.getters["auth/checkRight"]('frontend.dashboard.studies.view.userPrivateInfo');
    },
    users() {
      return this.$store.getters["table/user/getAll"];
    },
    studies() {
        return this.$store.getters["table/study/getAll"];
    },
    documents() {
      return this.$store.getters["table/document/getAll"];
    },
    documentData() {
      // Same keys the backend grades export reads (buildGradeRecords in exportGrades.js).
      const isGradeKey = (key) => typeof key === "string" &&
        (key === "assessment_result" || key.startsWith("aiHook_") || key.endsWith("_assessment"));
      return this.$store.getters["table/document_data/getFiltered"](
        (d) => isGradeKey(d.key) && d.studySessionId !== null && !d.deleted
      );
    },
    studySteps() {
      return this.$store.getters["table/study_step/getAll"];
    },
    /** "A<id>: <name> (v<n>)" for an assessment version */
    assessmentLabel() {
      const params = { versions: this.assessmentVersions, localize: localizedText, language: this.$i18n.locale, unknown: this.$t('common.unknown') };
      return (token) => assessmentTokenLabel(token, params);
    },
    userTableData() {
      const currentUser = this.$store.getters["auth/getUser"];

      if (!this.documents || !this.users || !this.projectId) return [];

      const submissionsByUser = {};

      const getOrCreateRow = (uid) => {
        if (submissionsByUser[uid]) return submissionsByUser[uid];
        let student = this.users.find(u => u.id === uid);
        if (!student && currentUser && currentUser.id === uid) student = currentUser;
        if (!student) return null;
        submissionsByUser[uid] = {
          userId: uid,
          userName: `${student.userName}`,
          fullName: this.hasPrivateInfoRight ? `${student.firstName} ${student.lastName}` : "",
          count: 0,
          countedSubmissions: new Set(),
          acceptDataSharing: !!student.acceptDataSharing,
          acceptStatsSharing: !!student.acceptStats,
          assessmentName: this.gradeAssessments[uid]?.ids?.length
            ? this.gradeAssessments[uid].ids.join(", ")
            : this.$t('dashboard.projects.exportSelectUsers.noAssessment'),
          assessmentTokens: this.gradeAssessments[uid]?.ids ?? [],
          userRoleNames: this.userRolesByUserId[uid]?.length
            ? this.userRolesByUserId[uid].join(", ")
            : this.$t('dashboard.projects.exportSelectUsers.noRole'),
          userRoleIds: this.userRolesByUserId[uid] ?? [],
        };
        return submissionsByUser[uid];
      };

      const forEachUserRow = (items, getUserId, onRow) => {
        items.forEach(item => {
          const row = getOrCreateRow(getUserId(item));
          if (!row) return;
          onRow(row, item);
        });
      };

      if (this.exportType === 'submissions') {
        const submissionDocs = this.documents.filter(doc =>
          doc.projectId == this.projectId &&
          doc.submissionId &&
          !doc.parentDocumentId &&
          !doc.deleted
        );
        forEachUserRow(submissionDocs, doc => doc.userId, (row, doc) => {
          if (!row.countedSubmissions.has(doc.submissionId)) {
            row.countedSubmissions.add(doc.submissionId);
            row.count++;
          }
        });
      } else if (this.exportType === 'documents') {
        const exportableTypes = [0, 1, 2, 4];
        const exportDocs = this.documents.filter(doc =>
          doc.projectId == this.projectId &&
          !doc.parentDocumentId &&
          !doc.deleted &&
          exportableTypes.includes(doc.type)
        );
        forEachUserRow(exportDocs, doc => doc.userId, (row) => {
          row.count++;
        });
      } else if (this.exportType === 'studies') {
        const projectStudies = (this.studies || []).filter(s =>
          s.projectId == this.projectId && !s.deleted
        );
        forEachUserRow(projectStudies, study => study.userId, (row) => {
          row.count++;
        });
      } else if (this.exportType === 'grades') {
        const gradeDocs = this.documentData
          .map(d => this.documents.find(doc => doc.id === d.documentId))
          .filter(doc => doc && doc.projectId == this.projectId && !doc.deleted);
        forEachUserRow(gradeDocs, doc => doc.userId, (row) => {
          row.count++;
        });
      } else if (this.exportType === 'userBehaviour') {
        this.users.forEach(user => {
          getOrCreateRow(user.id);
        });
      }

      return Object.values(submissionsByUser).map(submission => ({
        ...submission,
        id: submission.userId,
      }));
    },
    userTable() {
      const cols = [
        { name: this.$t('dashboard.projects.columns.username'), key: "userName", sortable: true },
      ];

      if (this.exportType === 'userBehaviour') {
        cols.push({
          name: this.$t('dashboard.projects.exportSelectUsers.acceptBehaviourSharing'),
          key: "acceptStatsSharing",
          sortable: true,
          type: "badge",
          typeOptions: {
            keyMapping: { true: this.$t('common.yes'), false: this.$t('common.no') },
            classMapping: { true: "bg-success", false: "bg-danger" },
          },
          filter: [
            { key: true, name: this.$t('common.yes') },
            { key: false, name: this.$t('common.no') },
          ],
        });
      } else {
        cols.push(getExportTypeColumn((key, params) => this.$t(key, params), this.exportType, this.userTableData, this.assessmentLabel));
      }

      cols.push({
        name: this.$t('dashboard.projects.exportSelectUsers.roles'),
        key: "userRoleNames",
        sortable: true,
        filter: [...new Set(this.userTableData.flatMap(row => row.userRoleIds))]
            .sort((a, b) => a - b)
            .map(id => ({
                key: id,
                name: `${id}: ${this.userRolesById.get(id)?.name ?? this.$t('common.unknown')}`,
            })),
      });

      cols.push({
        name: this.$t('dashboard.projects.columns.acceptedDataSharing'),
        key: "acceptDataSharing",
        sortable: true,
        type: "badge",
        typeOptions: {
          keyMapping: { true: this.$t('common.yes'), false: this.$t('common.no') },
          classMapping: { true: "bg-success", false: "bg-danger" },
        },
        filter: [
          { key: true, name: this.$t('common.yes') },
          { key: false, name: this.$t('common.no') },
        ],
      });

      if (this.hasPrivateInfoRight) {
        cols.splice(1, 0, { name: this.$t('dashboard.projects.exportSelectUsers.fullName'), key: "fullName", sortable: true });
      }

      return {
        options: {
          selectableRows: true,
          selectMode: 'multi',
          pagination: 10,
          striped: true,
          hover: true,
          search: true
        },
        columns: cols
      };
    },
    gradeAssessments() {
      if (this.exportType !== 'grades') return {};

      const studyStepsById = new Map(this.studySteps.map(s => [s.id, s]));

      const tokensByUser = new Map();
      for (const row of this.documentData) {
        const document = this.documents.find(d => d.id === row.documentId);
        if (!document || document.projectId != this.projectId || document.deleted) continue;

        const studyStep = studyStepsById.get(row.studyStepId);
        // the assessment version ("A<id>")
        const token = assessmentToken(studyStep?.configuration);
        if (token === null) continue;

        if (!tokensByUser.has(document.userId)) tokensByUser.set(document.userId, new Set());
        tokensByUser.get(document.userId).add(token);
      }

      const result = {};
      for (const [userId, tokens] of tokensByUser.entries()) {
        const sortedIds = [...tokens].sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }));
        result[userId] = {
          ids: sortedIds,
        };
      }
      return result;
    },
    userRoles() {
      return this.$store.getters["table/user_role/getAll"];
    },
    userRolesById() {
      return new Map(this.userRoles.map(r => [r.id, r]));
    },
    userRoleMatchings() {
      return this.$store.getters["table/user_role_matching/getAll"];
    },
    userRolesByUserId() {
      const roleIdsByUser = new Map();
      for (const match of this.userRoleMatchings) {
        if (match.deleted) continue;
        if (!roleIdsByUser.has(match.userId)) roleIdsByUser.set(match.userId, new Set());
        roleIdsByUser.get(match.userId).add(match.userRoleId);
      }

      const result = {};
      for (const [userId, roleIds] of roleIdsByUser.entries()) {
        result[userId] = [...roleIds].sort((a, b) => a - b);
      }
      return result;
    },
  },
  mounted() {
    this.$socket.emit("assessmentGetSelectable", {}, (res) => {
      if (!res?.success || !Array.isArray(res.data)) return;
      this.assessmentVersions = Object.fromEntries(res.data.map((version) => [version.id, version]));
    });
  },
}
</script>