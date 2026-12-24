const Socket = require("../Socket.js");

/**
 * Handle collaboration through sockets
 *
 * @author Dennis Zyska
 * @type {CollabSocket}
 * @class CollabSocket
 */
class CollabSocket extends Socket {

    /**
     * Updates the collaboration status in the database. 
     * If there is non existent on the given entity, it will create one, otherwise it will be updated.
     *
     * @socketEvent collabUpdate
     * @param {Object} data the input collab object
     * @param {number} data.collabId the id of the collaboration if existent
     * @param {number} data.documentId The ID of the document being collaborated on. Required when creating a new record.
     * @param {Object} options Additional configuration, primarily for database transactions.
     * @param {Object} options.transaction A Sequelize DB transaction object to ensure atomicity.
     * @returns {Promise<void>} A promise that resolves once the database operation is complete and events have been emitted.
     * @throws {Error} Throws an error if the database `updateById` or `add` operations fail.
     */
    async updateCollab(data, options) {
        if (data.collabId && data.collabId !== 0) {
            await this.assertWriteAccess("collab", data.collabId, options);
            const collabUpdate = await this.models["collab"].updateById(data.collabId, {timestamp: Date.now()}, {transaction: options.transaction});
            this.emitCollab(collabUpdate); //fixme, sent twice due to collab
        } else {
            const newCollab = await this.models["collab"].add(
                Object.assign(data, {
                    userId: this.userId,
                    timestamp: Date.now()
                }), {transaction:options.transaction});


            //todo change this to a callback return (in the frontend and then here)
            this.emit("collabStart", {
                    collabId: newCollab.id,
                    collabHash: newCollab.collabHash
                },
                false
            );

            this.emitCollab(newCollab); //fixme, sent twice due to collab
        }
    }


    /**
     * Tell everyone on the document that an entry is being edited, but not by whom.
     * The frontend only shows a pencil icon, and in anonymous studies the editor must stay hidden.
     *
     * @param {Object} collab The collab entry
     * @returns {void}
     */
    emitCollab(collab) {
        const {userId, ...collabWithoutUser} = collab;
        this.emitDoc(collab.documentId, "collabRefresh", collabWithoutUser, false);
    }

    init() {

        this.createSocket("collabUpdate", this.updateCollab, {}, true);
    }
}

module.exports = CollabSocket;