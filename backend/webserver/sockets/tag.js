const {Op} = require("sequelize");
const Socket = require("../Socket.js");
const {generateError} = require("../../utils/helper/generic.js");
const {positiveInt} = require("../../utils/helper/positiveInt.js");

/** Child fields left out of an export file (ExportFormatModal drops the same ones). */
const EXPORT_CHILD_OMIT = new Set(["id", "draft", "anonymous", "createdAt", "updatedAt", "deleted", "deletedAt", "userId"]);

/**
 * Tag sets over the websocket.
 *
 * @author Andrii Nikitin
 * @class TagSocket
 */
class TagSocket extends Socket {

    /**
     * Tag sets with their tags for an export file.
     *
     * The Tags dashboard pages its rows with queryTable, so the client no longer holds the tag
     * sets and tags it used to export. Same rows and file shape as that client export: every tag
     * set the viewer may read (all projects) or the one asked for, each without `id`, with the
     * readable, not deleted tags under `tags` (without id, userId and bookkeeping fields).
     *
     * @socketEvent tagSetExport
     * @param {Object} data
     * @param {number} [data.tagSetId] export only this tag set
     * @param {Object} options
     * @returns {Promise<Object[]>}
     * @throws {TranslatableError} when the requested tag set is not readable
     */
    async exportTagSets(data, options) {
        const requested = data?.tagSetId != null;
        const tagSetId = requested ? positiveInt(data.tagSetId) : null;
        if (requested && !tagSetId) {
            throw generateError("NOT_FOUND", "errors.common.resourceNotFound");
        }

        const setScope = await this.resolveQueryTableScope({table: "tag_set"});
        let tagSets = await this.models["tag_set"].findAll({
            where: tagSetId ? {[Op.and]: [setScope.where, {id: tagSetId}]} : setScope.where,
            attributes: setScope.allAttributes,
            order: [["id", "ASC"]],
            raw: true,
        });
        if (requested && tagSets.length === 0) {
            throw generateError("NOT_FOUND", "errors.common.resourceNotFound");
        }
        // Vuex rows carried the owner name as well (emit → updateCreatorName).
        tagSets = (await this.updateCreatorName(tagSets)) || tagSets;

        const ids = tagSets.map((tagSet) => tagSet.id);
        let tags = [];
        if (ids.length > 0) {
            const tagScope = await this.resolveQueryTableScope({table: "tag"});
            tags = await this.models["tag"].findAll({
                where: {[Op.and]: [tagScope.where, {tagSetId: {[Op.in]: ids}}]},
                attributes: tagScope.allAttributes,
                order: [["id", "ASC"]],
                raw: true,
            });
            tags = (await this.updateCreatorName(tags)) || tags;
        }
        const tagsBySet = new Map();
        for (const tag of tags) {
            if (!tagsBySet.has(tag.tagSetId)) {
                tagsBySet.set(tag.tagSetId, []);
            }
            tagsBySet.get(tag.tagSetId).push(
                Object.fromEntries(Object.entries(tag).filter(([key]) => !EXPORT_CHILD_OMIT.has(key)))
            );
        }

        return tagSets.map(({id, ...tagSet}) => ({...tagSet, tags: tagsBySet.get(id) || []}));
    }

    init() {
        this.createSocket("tagSetExport", this.exportTagSets, {}, false);
    }
}

module.exports = TagSocket;
