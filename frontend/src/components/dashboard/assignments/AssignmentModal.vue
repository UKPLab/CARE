<template>
  <StepperModal
    ref="stepperModal"
    :steps="steps"
    :validation="stepValidation"
    :submit-text="$t('assignments.dashboard.modal.submitText')"
    @submit="submit"
    @hide="isOpen = false"
  >
    <template #title>
      <h5 class="modal-title">{{ modalTitle }}</h5>
    </template>

	<template #step-1>
      <div class="p-3">
        <div class="d-flex align-items-center gap-3 mb-3">
          <span :class="assignByRole ? 'fw-bold' : 'text-muted'">{{ $t('assignments.dashboard.modal.assignMode.roles') }}</span>
          <div class="form-check form-switch mb-0">
            <input
              id="assignModeSwitch"
              v-model="assignByUser"
              class="form-check-input"
              type="checkbox"
              role="switch"
              @change="onModeSwitchChange"
            />
            <label class="form-check-label" for="assignModeSwitch" />
          </div>
          <span :class="assignByUser ? 'fw-bold' : 'text-muted'">{{ $t('assignments.dashboard.modal.assignMode.users') }}</span>
        </div>

        <div v-if="!assignByUser">
          <p class="text-muted mb-2">{{ $t('assignments.dashboard.modal.step1.rolesHint') }}</p>
          <BasicTable
            v-model="selectedRoles"
            :columns="roleColumns"
            :data="availableRoles"
            :options="selectionTableOptions"
            :max-table-height="300"
          />
        </div>

        <div v-else>
          <p class="text-muted mb-2">{{ $t('assignments.dashboard.modal.step1.usersHint') }}</p>
          <!-- Server-paged (queryTable on user), mounted only while the dialog is open. -->
          <BackendTable
            v-if="isOpen"
            ref="userTable"
            table="user"
            :columns="userColumns"
            :query-filter-schema="userFilterSchema"
            :query-search-columns="userSearchColumns"
            :options="userTableOptions"
            :max-table-height="300"
            @selection-change="onUserSelectionChange"
            @vue:mounted="restoreUserSelection"
          />
        </div>
      </div>
    </template>

		<template #step-2>
			<div class="p-3">
				<BasicForm
					ref="assignmentForm"
					v-model="formData"
					:fields="assignmentFields"
					:original-data="originalDates"
				/>
				<BasicButton
					type="button"
					class="btn btn-outline-secondary mt-3"
					:disabled="!submissionWarningPreview"
					@click="previewSubmissionWarning"
				>
					{{ $t('assignments.dashboard.modal.previewSubmissionWarning') }}
				</BasicButton>
				<ConfirmModal ref="warningPreviewModal" />
			</div>
		</template>
  </StepperModal>
</template>

<script>
import StepperModal from "@/basic/modal/StepperModal.vue";
import BasicForm from "@/basic/Form.vue";
import BasicTable from "@/basic/Table.vue";
import BackendTable from "@/basic/BackendTable.vue";
import BasicButton from "@/basic/Button.vue";
import ConfirmModal from "@/basic/modal/ConfirmModal.vue";
import { resolveApiMessage } from "@/assets/utils";
import { NUMERIC_OPERATORS } from "@/basic/table/searchTokens.js";
import { applySavedSelection, cloneSelection, emptySelection, selectionRestoreInfo } from "@/basic/table/emptySelection.js";

/**
 * Multi-step modal for creating and editing assignments.
 *
 * Step 1 lets the admin select which user roles are eligible for the assignment.
 * Step 2 presents the assignment configuration form (title, dates, revision
 * limit, validation configuration, re-upload policy, etc.).
 * Opens in create mode via open() or in edit mode via open(assignmentId).
 *
 * @author Karim Ouf
 */
export default {
	name: "AssignmentModal",
	components: { StepperModal, BasicForm, BasicTable, BackendTable, BasicButton, ConfirmModal },
	// Users are picked page by page from the server (queryTable), not loaded into Vuex.
	// The edited assignment and its shares are loaded by id in open(), not as whole tables.
	subscribeTable: ["user_role", "workflow", "configuration"],
	data() {
		return {
			assignmentId: 0,
			isCopy: false,
			formData: {},
			isOpen: false,
			selectedRoles: [],
			// Snapshot of the user table selection (getSelection); kept while step 2 is shown.
			userSelection: emptySelection(),
			// Mutable: BackendTable writes pagination.total.
			userTableOptions: {
				striped: true,
				hover: true,
				bordered: false,
				borderless: false,
				small: false,
				selectableRows: true,
				pagination: {
					serverSide: true,
					itemsPerPage: 10,
					total: 0,
				},
				search: true,
				sort: { column: "id", order: "ASC" },
			},
			selectionTableOptions: {
				striped: true,
				hover: true,
				bordered: false,
				borderless: false,
				small: false,
				selectableRows: true,
				scrollY: true,
				scrollX: true,
				search: true,
			},
			originalDates: null,
		};
	},
	computed: {
		steps() {
			return [
				{ title: this.$t("assignments.dashboard.modal.steps.userRoles") },
				{ title: this.$t("assignments.dashboard.modal.steps.assignment") },
			];
		},
		roleColumns() {
			return [
				{ name: this.$t("dashboard.uploadModal.columns.id"), key: "id", sortable: true },
				{ name: this.$t("assignments.dashboard.modal.columns.role"), key: "name", sortable: true },
			];
		},
		userColumns() {
			return [
				{ name: this.$t("dashboard.uploadModal.columns.id"), key: "id", sortable: true },
				{ name: this.$t("dashboard.uploadModal.columns.userName"), key: "userName", sortable: true },
				{ name: this.$t("dashboard.uploadModal.columns.firstName"), key: "firstName", sortable: true },
				{ name: this.$t("dashboard.uploadModal.columns.lastName"), key: "lastName", sortable: true },
			];
		},
		projectId() {
		return this.$store.getters["settings/getValueAsInt"]("projects.default");
		},
		currentUserId() {
			return this.$store.getters["auth/getUserId"];
		},
		assignmentFields() {
			return this.$store.getters["table/assignment/getFields"] || [];
		},
		/**
		 * Trims and nulls-out the submission warning the same way the student-facing upload
		 * modal does, so the Preview button is only enabled when a warning would actually
		 * be shown to students.
		 */
		submissionWarningPreview() {
			return (this.formData.submissionWarning || "").trim() || null;
		},
		availableRoles() {
			return (this.$store.getters["table/user_role/getAll"] || []).filter((role) => !role.deleted);
		},
		userFilterSchema() {
			return {
				id: { label: this.$t("dashboard.uploadModal.columns.id"), type: "numeric", operators: NUMERIC_OPERATORS },
				userName: { label: this.$t("dashboard.uploadModal.columns.userName"), type: "text" },
				firstName: { label: this.$t("dashboard.uploadModal.columns.firstName"), type: "text" },
				lastName: { label: this.$t("dashboard.uploadModal.columns.lastName"), type: "text" },
			};
		},
		userSearchColumns() {
			return ["id", "userName", "firstName", "lastName"];
		},
		existingAssignmentRoles() {
 			return this.$store.getters["table/assignment_share/getFiltered"]((e) => e.assignmentId === this.assignmentId) || [];
		},
		stepValidation() {
			return [
				this.selectedRoles.length > 0 || this.userSelection.count > 0,
				this.isAssignmentFormValid,
			];
		},
		isAssignmentFormValid() {
			return this.assignmentFields
				.filter((field) => field.required)
				.every((field) => {
					const value = this.formData[field.key];
					if (typeof value === "number") {
						return !Number.isNaN(value);
					}
					return value !== null && value !== undefined && value !== "";
				});
		},
		modalTitle() {
			if (this.isCopy) return this.$t("assignments.dashboard.modal.titles.copy");
			return this.assignmentId !== 0
				? this.$t("assignments.dashboard.modal.titles.edit")
				: this.$t("assignments.dashboard.modal.titles.new");
		},
	},
	methods: {
		onModeSwitchChange() {
			this.selectedRoles = [];
			this.userSelection = emptySelection();
		},
		onUserSelectionChange() {
			this.userSelection = cloneSelection(this.$refs.userTable?.getSelection());
		},
		/** The user table mounts again (back on step 1, or the mode switch): tick the saved picks. */
		restoreUserSelection() {
			const saved = this.userSelection;
			const restore = selectionRestoreInfo(saved);
			if (!restore) return;
			this.$nextTick(() => applySavedSelection(this.$refs.userTable, saved, restore));
		},
		/**
		 * The picked user ids, always resolved by the server (userSelectionIds): select-all has no
		 * ids on the client, and only users this viewer may list and that are not deleted come back.
		 * Before, the list held only such users, so a share with a deleted user was dropped on save.
		 * @returns {Promise<number[]>}
		 */
		resolveSelectedUserIds() {
			const selection = this.userSelection;
			if (!selection.allMatching && !(selection.ids || []).length) {
				return Promise.resolve([]);
			}
			const {allMatching, excludeIds, ids, filter, query, scope} = selection;
			return new Promise((resolve, reject) => {
				this.$socket.emit("userSelectionIds", {
					selection: {allMatching, excludeIds, ids, filter, query, scope},
				}, (res) => {
					if (res?.success) resolve((res.data || []).map(Number));
					else reject(res);
				});
			});
		},
		/**
		 * Opens the same ConfirmModal, with the same title and message, that
		 * AssignmentUploadModal.vue's uploadSubmission() shows to students — so instructors
		 * preview exactly what will be shown, not a re-styled approximation. Keep the title
		 * and message strings in sync with that method if either changes.
		 *
		 * ConfirmModal is declared inside this step's own slot content (not as a sibling of
		 * StepperModal), so it renders as a genuine descendant of the stepper's BasicModal —
		 * BasicModal's own parentModal/nested-suspended mechanism then greys out the stepper
		 * automatically while this dialog is open, with no manual wiring needed here.
		 */
		previewSubmissionWarning() {
			if (!this.submissionWarningPreview) return;
			this.$refs.warningPreviewModal.open(
				"Submission",
				"Please confirm before uploading:",
				this.submissionWarningPreview,
				() => {}
			);
		},
		getDefaultFormData() {
			const defaults = {};
			for (const field of this.assignmentFields) {
				if (Object.prototype.hasOwnProperty.call(field, "default")) {
					defaults[field.key] = field.default;
				}
			}
			return defaults;
		},
		async open(assignmentId = 0, copy = false) {
			if (assignmentId !== 0) {
				// The form and the share selection below read these rows from the store.
				await Promise.all([
					this.$subscribeAppDataByIds("assignment", [assignmentId]),
					this.$subscribeAppDataByIds("assignment_share", [assignmentId], "assignmentId"),
				]);
			}
			this.originalDates = null;
			this.assignmentId = assignmentId;
			this.isCopy = copy;
			this.assignByUser = false;
			this.formData = this.getDefaultFormData();
			this.selectedRoles = [];
			this.userSelection = emptySelection();

			if (assignmentId !== 0) {
				const assignment = this.$store.getters["table/assignment/get"](assignmentId);
				if (assignment) {
					this.formData = { ...this.formData, ...assignment };

					if (!copy) {
						this.originalDates = {
							start: assignment.start,
							end: assignment.end,
						};
					}

					const entries = (this.$store.getters["table/assignment_share/getAll"] || [])
						.filter(e => e.assignmentId === assignmentId && !e.deleted);

						const roleIds = new Set(entries.filter(e => e.roleId).map(e => e.roleId));
					const userIds = new Set(entries.filter(e => e.userId).map(e => e.userId));

					if (roleIds.size > 0) {
						this.assignByUser = false;
						this.selectedRoles = this.availableRoles.filter(r => roleIds.has(r.id));
					} else if (userIds.size > 0) {
						this.assignByUser = true;
						// Ticked once the user table mounts (restoreUserSelection).
						const picked = [...userIds];
						this.userSelection = {
							...emptySelection(),
							ids: picked,
							rows: picked.map((id) => ({ id })),
							count: picked.length,
						};
					}
				}
			}

			if (copy) {
				delete this.formData.id;
				this.formData.userId = this.currentUserId;
				this.formData.closed = null;
				this.formData.parentAssignmentId = assignmentId;
			}

			this.isOpen = true;
			this.$refs.stepperModal.open();
		},
		close() {
			this.$refs.stepperModal.close();
		},
		async submit() {
			const isValidated = this.$refs.assignmentForm?.validate?.() ?? false;
			if (!isValidated) return;

			this.$refs.stepperModal.setWaiting(true);

			// Resolved before anything is saved: a failure here leaves the assignment unchanged.
			let selectedUserIds = [];
			if (this.assignByUser) {
				try {
					selectedUserIds = await this.resolveSelectedUserIds();
				} catch (res) {
					this.$refs.stepperModal.setWaiting(false);
					this.eventBus.emit("toast", {
						title: this.$t("assignments.dashboard.modal.toasts.saveFailed"),
						message: resolveApiMessage(res),
						variant: "danger",
					});
					return;
				}
			}

			const payload = {
				...this.formData,
				userId: this.formData.userId || this.currentUserId,
				projectId: this.projectId,
			};

			// 1. Save the assignment itself
			this.$socket.emit("appDataUpdate", { table: "assignment", data: payload }, (assignmentResult) => {
				if (!assignmentResult.success) {
					this.$refs.stepperModal.setWaiting(false);
					this.eventBus.emit("toast", {
						title: this.$t("assignments.dashboard.modal.toasts.saveFailed"),
						message: resolveApiMessage(assignmentResult),
						variant: "danger",
					});
					return;
				}

				const savedAssignmentId = assignmentResult.data?.id || assignmentResult.data || payload.id || this.assignmentId;

				const existing = (this.$store.getters["table/assignment_share/getAll"] || [])
					.filter(e => e.assignmentId === savedAssignmentId && !e.deleted);

				// Diff existing entries against current selection
				const toDelete = this.assignByUser
					? existing.filter(e => !selectedUserIds.includes(e.userId))
					: existing.filter(e => !this.selectedRoles.some(r => Number(r.id) === e.roleId));

				const toCreate = this.assignByUser
					? selectedUserIds
						.filter(id => !existing.some(e => e.userId === id))
						.map(id => ({ assignmentId: savedAssignmentId, userId: id, roleId: null }))
					: this.selectedRoles
						.filter(r => !existing.some(e => e.roleId === Number(r.id)))
						.map(r => ({ assignmentId: savedAssignmentId, roleId: Number(r.id), userId: null }));

				for (const entry of toDelete) {
					this.$socket.emit("appDataUpdate", { table: "assignment_share", data: { id: entry.id, deleted: true } });
				}

				for (const entry of toCreate) {
					this.$socket.emit("appDataUpdate", { table: "assignment_share", data: entry });
				}

				this.$refs.stepperModal.setWaiting(false);
				this.assignmentId = savedAssignmentId;
				this.eventBus.emit("toast", {
					title: this.$t("assignments.dashboard.modal.toasts.saveSuccess.title"),
					message: payload.id
						? this.$t("assignments.dashboard.modal.toasts.saveSuccess.messageUpdated")
						: this.$t("assignments.dashboard.modal.toasts.saveSuccess.messageCreated"),
					variant: "success",
				});
				this.$refs.stepperModal.close();
			});
		},
	},
};
</script>
