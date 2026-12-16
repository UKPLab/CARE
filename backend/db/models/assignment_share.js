'use strict';
const MetaModel = require("../MetaModel.js");

module.exports = (sequelize, DataTypes) => {
	class AssignmentShare extends MetaModel {
		static autoTable = true;
		// userId is the recipient, not the owner. Ownership of the parent assignment is
		// enforced in MetaModel.add / updateById via foreignOwner.
		static foreignOwner = {column: "assignmentId", table: "assignment"};
		static accessMap = [
			{
				right: "frontend.dashboard.assignments.viewAll",
				columns: this.getAttributes(),
			},
			// Owners of the referenced assignment may read and write its shares.
			{
				table: "assignment",
				by: "id",
				target: "assignmentId",
				columns: this.getAttributes(),
			},
		];

		/**
		 * The Assignments dashboard shows each assignment's shares ("Assigned to", built by the
		 * server). When shares change, their assignments are re-sent so an open table updates,
		 * as the Vuex share table did.
		 * @param {Object[]} rows changed share rows
		 * @returns {Array<{table: string, rows: Object[], operation: string}>}
		 */
		static getCompanionBroadcasts(rows) {
			const assignmentIds = [...new Set(rows.map((row) => row.assignmentId).filter((id) => id != null))];
			if (!assignmentIds.length) {
				return [];
			}
			return [{
				table: "assignment",
				rows: assignmentIds.map((id) => ({id})),
				operation: "update",
			}];
		}

		static associate(models) {
			AssignmentShare.belongsTo(models["assignment"], {
				foreignKey: "assignmentId",
				as: "assignment",
			});

			AssignmentShare.belongsTo(models["user_role"], {
				foreignKey: "roleId",
				as: "role",
			});

			AssignmentShare.belongsTo(models["user"], {
				foreignKey: "userId",
				as: "user",
			});
		}
	}

	AssignmentShare.init(
		{
			assignmentId: DataTypes.INTEGER,
			roleId: DataTypes.INTEGER,
			userId: DataTypes.INTEGER,
			deleted: DataTypes.BOOLEAN,
			createdAt: DataTypes.DATE,
			updatedAt: DataTypes.DATE,
		},
		{
			sequelize,
			modelName: 'assignment_share',
			tableName: 'assignment_share',
			hooks: {
				afterUpdate: async (assignmentShare, options) => {
					if (assignmentShare.deleted && !assignmentShare._previousDataValues.deleted) {
						await AssignmentShare.destroy({ where: { id: assignmentShare.id }, transaction: options.transaction });
					}
				},
			},
		}
	);

	return AssignmentShare;
};
