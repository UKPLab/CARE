'use strict';
const MetaModel = require("../MetaModel.js");
const {literal} = require("sequelize");
const {positiveInt} = require("../../utils/helper/positiveInt.js");
const {includesCondition} = require("../../utils/helper/queryTableSearch.js");
const {NUMERIC_OPERATORS_NE} = require("../../utils/helper/queryTableColumnFilters.js");

/**
 * Owner shown in the Tags dashboard, as `creator_name` (UserSocket.resolveUserName):
 * the user name, "System" when there is no (live) user.
 */
const CREATOR_NAME_SQL = 'COALESCE((SELECT "creator"."userName" FROM "user" AS "creator"'
    + ' WHERE "creator"."id" = "tag_set"."userId" AND "creator"."deleted" = false), \'System\')';
/** "Public" column: published, or a system tag set (no owner). */
const IS_PUBLIC_SQL = '("tag_set"."public" IS TRUE OR "tag_set"."userId" IS NULL)';

module.exports = (sequelize, DataTypes) => {
    class TagSet extends MetaModel {
        static autoTable = true;

        /**
         * Viewer of a queryTable request, for the tag visibility in counts.
         * Without an admin check the viewer is treated as a regular user (fewer tags, never more).
         * @param {Object} ctx queryTable inject / scope context
         * @returns {Promise<{userId: number|null, isAdmin: boolean}>}
         */
        static async queryTableViewer(ctx = {}) {
            const isAdmin = typeof ctx.isAdmin === "function" ? !!(await ctx.isAdmin()) : false;
            return {userId: positiveInt(ctx.userId), isAdmin};
        }

        /**
         * Derived Tags dashboard columns as SQL on "tag_set". Tag count and names only include
         * tags the viewer may read (Tag.visibleSql), the rows the dashboard used to count from Vuex.
         * @param {{userId: number|null, isAdmin: boolean}} viewer
         * @returns {Object<string, string>} alias → SQL expression
         */
        static dashboardSql(viewer) {
            const visibleTag = sequelize.models.tag.visibleSql("tag", viewer);
            const tagsOfSet = `FROM "tag" WHERE "tag"."tagSetId" = "tag_set"."id" AND ${visibleTag}`;
            return {
                creator_name: CREATOR_NAME_SQL,
                isPublic: IS_PUBLIC_SQL,
                tagCount: `(SELECT COUNT(*)::int ${tagsOfSet})`,
                tagNames: `(SELECT COALESCE(STRING_AGG("tag"."name", '<br>' ORDER BY "tag"."id"), '') ${tagsOfSet})`,
            };
        }

        /**
         * Fields attached to queryTable rows and query-mode deltas (Tags dashboard).
         * @param {Object} ctx
         * @returns {Promise<Array<Object>>}
         */
        static async getQueryTableInjects(ctx) {
            return [{
                type: "sql",
                table: "tag_set",
                on: "id",
                fields: TagSet.dashboardSql(await TagSet.queryTableViewer(ctx)),
            }];
        }

        /**
         * queryTable ORDER BY for derived columns. NULL-free so the keyset cursor stays comparable.
         * @param {Object} [ctx]
         * @returns {Promise<Object<string, {sql: string}>>}
         */
        static async getQueryTableSortColumns(ctx = {}) {
            const columns = TagSet.dashboardSql(await TagSet.queryTableViewer(ctx));
            return {
                // Timestamps carry microseconds, the cursor goes through a JS Date (milliseconds).
                createdAt: {sql: 'date_trunc(\'milliseconds\', "tag_set"."createdAt")'},
                updatedAt: {sql: 'date_trunc(\'milliseconds\', "tag_set"."updatedAt")'},
                creator_name: {sql: columns.creator_name},
                isPublic: {sql: columns.isPublic},
                tagCount: {sql: columns.tagCount},
            };
        }

        /**
         * Free-text keys: the shown name and owner columns.
         * @returns {string[]}
         */
        static getQueryTableSearchColumns() {
            return ["name", "creator_name"];
        }

        /**
         * Free text on the owner name, which is not a tag_set column.
         * @param {string} needle already lowercased and length-capped
         * @param {Object} [ctx]
         * @param {function(string): boolean} [ctx.canSearch]
         * @returns {Array<Object>}
         */
        static getQueryTableSearchConditions(needle, ctx = {}) {
            if (typeof ctx.canSearch === "function" && !ctx.canSearch("creator_name")) {
                return [];
            }
            return [includesCondition(literal(CREATOR_NAME_SQL), needle)];
        }

        /**
         * Keys the Tags search bar may filter on. A token for anything else is dropped.
         * @param {Object} [ctx]
         * @returns {Promise<Object>}
         */
        static async getQueryTableFilterColumns(ctx = {}) {
            const columns = TagSet.dashboardSql(await TagSet.queryTableViewer(ctx));
            return {
                createdAt: {type: "date"},
                updatedAt: {type: "date"},
                isPublic: {type: "boolean", sql: columns.isPublic},
                tagCount: {type: "numeric", operators: NUMERIC_OPERATORS_NE, sql: columns.tagCount},
                creator_name: {type: "text", sql: columns.creator_name},
            };
        }

        static fields = [
            {
                key: "name",
                label: "tags.fields.name.label",
                placeholder: "tags.fields.name.placeholder",
                type: "text",
                required: true,
                default: "",
            },
            {
                key: "description",
                label: "tags.fields.description.label",
                placeholder: "tags.fields.description.placeholder",
                type: "text",
                required: true,
                default: "",
            },
            {
                key: "tags",
                label: "tags.fields.tags.label",
                type: "table",
                options: {
                    table: "tag", id: "tagSetId"
                },
                required: true,
            }
        ]

        /**
         * Delete all tags from a tag set
         * @param tagSet
         * @param options
         * @returns {Promise<void>}
         */
        static async deleteTags(tagSet, options) {
            const tags = await sequelize.models['tag'].getAllByKey("tagSetId", tagSet.id, {transaction: options.transaction});

            for (const tag of tags) {
                await sequelize.models['tag'].deleteById(tag.id, {transaction: options.transaction});
            }
        }

        /**
         * Publish all tags from a tag set
         * @param tagSet
         * @param options
         * @returns {Promise<void>}
         */
        static async puslishTags(tagSet, options) {
            const tags = await sequelize.models['tag'].getAllByKey("tagSetId", tagSet.id, {transaction: options.transaction});

            for (const tag of tags) {
                await sequelize.models['tag'].updateById(tag.id, {public:true}, {transaction: options.transaction});
            }
        }


        /**
         * Helper method for defining associations.
         * This method is not a part of Sequelize lifecycle.
         * The `models/index` file will call this method automatically.
         */
        static associate(models) {
            TagSet.belongsTo(models["project"], {
                foreignKey: "projectId",
                as: "project",
            });
            TagSet.belongsTo(models["user"], {
                foreignKey: "userId",
                as: "user",
            });
        }
    }

    TagSet.init({
        name: DataTypes.STRING,
        description: DataTypes.STRING,
        userId: DataTypes.INTEGER,
        public: DataTypes.BOOLEAN,
        updatedAt: DataTypes.DATE,
        deleted: DataTypes.BOOLEAN,
        deletedAt: DataTypes.DATE,
        createdAt: DataTypes.DATE,
        projectId: DataTypes.INTEGER

    }, {
        sequelize,
        modelName: 'tag_set',
        tableName: 'tag_set',
        hooks: {
            beforeCreate: async (tagSet, options) => {
                const userId = tagSet.dataValues.userId;
                const defaultProjectId = await sequelize.models.user_setting.get('projects.default', userId);
                if (defaultProjectId) {
                    tagSet.dataValues.projectId = parseInt(defaultProjectId);
                }
            },
            afterUpdate: async (tagSet, options) => {
                if (tagSet.deleted && !tagSet._previousDataValues.deleted) {
                    await TagSet.deleteTags(tagSet, options);
                }
                if (tagSet.public && !tagSet._previousDataValues.public) {
                    await TagSet.puslishTags(tagSet, options);
                }
            }
        }
    });
    return TagSet;
};