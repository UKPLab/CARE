'use strict';
const MetaModel = require("../MetaModel.js");
const { Op } = require("sequelize");
const TranslatableError = require("../../utils/TranslatableError");
const { assertStartBeforeEnd } = require("../../utils/helper/assertStartBeforeEnd.js");

module.exports = (sequelize, DataTypes) => {
	class Assignment extends MetaModel {
		static autoTable = true;
		static accessMap = [
			{
				right: "frontend.dashboard.assignments.viewAll",
				columns: this.getAttributes(),
			},
		];
		static fields = [
			{
				key: "name",
				label: "assignments.fields.name.label",
				placeholder: "assignments.fields.name.placeholder",
				type: "text",
				required: true,
				default: "",
			},
			{
				key: "description",
				label: "assignments.fields.description.label",
				help: "assignments.fields.description.help",
				type: "textarea",
				required: false,
			},
			{
				key: "maxRevisions",
				label: "assignments.fields.maxRevisions.label",
				type: "slider",
				class: "custom-slider-class",
				min: 0,
				max: 20,
				step: 1,
				unit: "assignments.fields.maxRevisions.unit",
				unlimitedAtMax: true,
				unlimitedLabel: "assignments.fields.maxRevisions.unlimitedLabel",
				unlimitedStoredValue: -1,
				required: true,
				default: 0,
				help: "assignments.fields.maxRevisions.help",
			},
			{
				key: "start",
				label: "assignments.fields.start.label",
				type: "datetime",
				size: 6,
				default: null,
				required: false,
				disablePast: true,
				invalidText: "errors.element.pastDate",
			},
			{
				key: "end",
				label: "assignments.fields.end.label",
				type: "datetime",
				size: 6,
				default: null,
				required: false,
				disablePast: true,
				invalidText: "errors.element.pastDate",
			},
			{
				key: "validationConfigurationId",
				label: "assignments.fields.validationConfigurationId.label",
				type: "select",
				options: {
					table: "configuration",
					name: "name",
					value: "id",
					filter: [
						{ key: "type", value: 1 },
					],
				},
				required: true,
				help: "assignments.fields.validationConfigurationId.help",
			},
			{
				key: "allowReUpload",
				label: "assignments.fields.allowReUpload.label",
				type: "switch",
				default: false,
				required: false,
				help: "assignments.fields.allowReUpload.help",
			},
			{
				key: "notifyOnSubmissionUpload",
				label: "assignments.fields.notifyOnSubmissionUpload.label",
				type: "switch",
				default: false,
				required: false,
				help: "assignments.fields.notifyOnSubmissionUpload.help",
			},
			{
				key: "submissionWarning",
				label: "assignments.fields.submissionWarning.label",
				placeholder: "e.g. This assignment must be submitted in German.",
				type: "textarea",
				required: false,
				default: "",
				help: "assignments.fields.submissionWarning.help",
			},
		];

		/**
		 * Apply visibility filter for assignments based on assignment_share.
		 * A user can see an assignment if they are the owner (userId), or if the
		 * assignment's assignment_share entry has their userId or one of their roleIds.
		 *
		 * @param {number} userId - The ID of the user to build the filter for.
		 * @returns {Promise<{owned: object, shared: object|null}>} Shared rows are read-only.
		 */
		static async getUserFilter(userId) {
			const roleIds = await sequelize.models.user_role_matching.getUserRolesById(userId);

			// Step 1: build the assignment_share query — rows belonging to this user directly or via role
			const roleOrConditions = [{ userId }];
			if (Array.isArray(roleIds) && roleIds.length > 0) {
				roleOrConditions.push({ roleId: { [Op.in]: roleIds } });
			}
			// Step 2: find all assignmentIds this user is linked to
			const matchingEntries = await sequelize.models.assignment_share.findAll({
				attributes: ['assignmentId'],
				where: {
					deleted: { [Op.not]: true },
					[Op.or]: roleOrConditions,
				},
				raw: true,
			});
			const assignedIds = [...new Set(matchingEntries.map(e => e.assignmentId))];

			// Step 3: owned = the user's own assignments; shared = assignments shared with them
			return {
				owned: { userId },
				shared: assignedIds.length > 0 ? { id: { [Op.in]: assignedIds } } : null,
			};
		}

		/**
		 * Assignments the submissions dashboard lists: the viewer's own, and the others while
		 * not disabled. Narrows the read ACL. Same rule as `isListedAssignment` in
		 * frontend/src/assets/utils.js (`!disable` there also lists a NULL flag).
		 *
		 * @param {number} userId
		 * @returns {Object} WHERE fragment
		 */
		static listedFilter(userId) {
			return {
				[Op.or]: [
					{ userId },
					{ disable: { [Op.not]: true } },
				],
			};
		}

		/**
		 * Refuse replace and delete once the assignment is closed or its end time has passed.
		 * Same comparison the submissions dashboard uses for a closed assignment: a set `closed`
		 * timestamp, or `end` strictly before now. A missing assignment is ignored.
		 *
		 * @param {object|null} assignment - Assignment row already loaded by the caller.
		 * @param {string} errorKey - Caller-specific i18n key, the same one used for an explicit close.
		 * @returns {void}
		 * @throws {TranslatableError} When the assignment is closed or past `end`.
		 */
		static assertSubmissionChangesAllowed(assignment, errorKey) {
			if (!assignment) {
				return;
			}
			const pastDeadline = assignment.end && new Date() > new Date(assignment.end);
			if (assignment.closed || pastDeadline) {
				throw new TranslatableError(errorKey);
			}
		}

		static associate(models) {

			Assignment.belongsTo(models["configuration"], {
				foreignKey: "validationConfigurationId",
				as: "validationConfiguration",
			});

			Assignment.belongsTo(models["assignment"], {
				foreignKey: "parentAssignmentId",
				as: "parentAssignment",
			});
		}
	}

	Assignment.init(
		{
			name: DataTypes.STRING,
			description: DataTypes.TEXT,
			projectId: DataTypes.INTEGER,
			userId: DataTypes.INTEGER,
			disable: DataTypes.BOOLEAN,
			maxRevisions: DataTypes.INTEGER,
			start: DataTypes.DATE,
			end: DataTypes.DATE,
			validationConfigurationId: DataTypes.INTEGER,
			parentAssignmentId: DataTypes.INTEGER,
			allowReUpload: DataTypes.BOOLEAN,
			notifyOnSubmissionUpload: DataTypes.BOOLEAN,
			submissionWarning: DataTypes.TEXT,
			closed: DataTypes.DATE,
			deleted: DataTypes.BOOLEAN,
			deletedAt: DataTypes.DATE,
			createdAt: DataTypes.DATE,
			updatedAt: DataTypes.DATE,
		},
		{
			sequelize,
			modelName: 'assignment',
			tableName: 'assignment',
			hooks: {
				beforeCreate: (assignment) => {
					assertStartBeforeEnd(assignment, "errors.assignment.startAfterEnd");
				},
				beforeUpdate: (assignment) => {
					// Close/disable/delete omit start/end; skip so existing inverted rows can still be closed.
					if (assignment.changed("start") || assignment.changed("end")) {
						assertStartBeforeEnd(assignment, "errors.assignment.startAfterEnd");
					}
				},
			},
		}
	);

	return Assignment;
};
