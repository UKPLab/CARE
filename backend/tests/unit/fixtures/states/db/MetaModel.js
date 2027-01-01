// Example only: a tiny MetaModel with the same side effect as CARE's.
class MetaModel {
    static async updateById(id, data, options = {}) {
        if (data.deleted) {
            data.deletedAt = Date.now();
        }
        return this.update(data, {where: {id}});
    }
}
module.exports = MetaModel;
