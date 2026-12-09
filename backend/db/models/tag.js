'use strict';
const MetaModel = require("../MetaModel.js");

module.exports = (sequelize, DataTypes) => {
    class Tag extends MetaModel {
        static autoTable = true;
        static fields = [
            {
                key: "name",
                label: "common.name",
                placeholder: "tags.fields.tag.name.placeholder",
                type: "text",
                required: true,
                default: "",
            },
            {
                key: "colorCode",
                label: "tags.fields.tag.colorCode.label",
                type: "select",
                default: "info",
                options: [
                    {
                        name: "tags.fields.tag.colorCode.options.info",
                        value: "info",
                        class: "bg-info-subtle text-info-emphasis border border-info"
                    },
                    {
                        name: "tags.fields.tag.colorCode.options.warning",
                        value: "warning",
                        class: "bg-warning-subtle text-warning-emphasis border border-warning"
                    },
                    {
                        name: "tags.fields.tag.colorCode.options.success",
                        value: "success",
                        class: "bg-success-subtle text-success-emphasis border border-success"
                    },
                    {
                        name: "tags.fields.tag.colorCode.options.danger",
                        value: "danger",
                        class: "bg-danger-subtle text-danger-emphasis border border-danger"
                    },
                ],
                required: true,
            },
            {
                key: "description",
                label: "common.description",
                placeholder: "tags.fields.tag.description.placeholder",
                type: "text",
                required: true,
                default: "",
            },

        ]

        /**
         * SQL condition for the tags a viewer may read, for correlated subqueries on another
         * table (tag set counts). Tag has no accessMap, so this is the default read ACL of
         * Socket#buildAccessFilter for a table with userId and public: admins every row,
         * everyone else their own rows and public ones. Deleted tags never count.
         *
         * @param {string} alias table alias of tag in the surrounding SQL
         * @param {{userId: number|null, isAdmin: boolean}} viewer
         * @returns {string} SQL boolean expression
         */
        static visibleSql(alias, {userId, isAdmin}) {
            const deleted = `"${alias}"."deleted" = false`;
            if (isAdmin) {
                return deleted;
            }
            const own = Number.isSafeInteger(userId) && userId > 0
                ? `"${alias}"."userId" = ${userId} OR `
                : "";
            return `${deleted} AND (${own}"${alias}"."public" = true)`;
        }

        /**
         * Tag counts and names are shown on the tag set rows (Tags dashboard), so a tag change
         * also refreshes its tag set in query-mode tables.
         * @param {Object[]} rows changed tag rows
         * @returns {Array<{table: string, rows: Object[], operation: string}>}
         */
        static getCompanionBroadcasts(rows) {
            const tagSetIds = [...new Set(rows.map((row) => row.tagSetId).filter((id) => id != null))];
            if (!tagSetIds.length) {
                return [];
            }
            return [{
                table: "tag_set",
                rows: tagSetIds.map((id) => ({id})),
                operation: "update",
            }];
        }

        /**
         * Helper method for defining associations.
         * This method is not a part of Sequelize lifecycle.
         * The `models/index` file will call this method automatically.
         */
        static associate(models) {
            Tag.belongsTo(models["user"], {
                foreignKey: "userId",
                as: "user",
            });
        }
    }

    Tag.init({
        name: DataTypes.STRING,
        description: DataTypes.STRING,
        colorCode: {
            type: DataTypes.STRING,
            validate: {
                isIn: [["info", "warning", "success", "danger"]],
            },
        },
        userId: DataTypes.INTEGER,
        public: DataTypes.BOOLEAN,
        updatedAt: DataTypes.DATE,
        tagSetId: DataTypes.INTEGER,
        deleted: DataTypes.BOOLEAN,
        deletedAt: DataTypes.DATE,
        createdAt: DataTypes.DATE
    }, {
        sequelize,
        modelName: 'tag',
        tableName: 'tag'
    });
    return Tag;
};