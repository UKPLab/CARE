// Example only: a tiny MetaModel with the same side effect as CARE's.
class MetaModel {
    static async updateById(id, data, options = {}) {
        if (data.deleted) {
            data.deletedAt = Date.now();
        }
        return this.update(data, {where: {id}});
    }
    static async deleteById(id, options = {}) {
        const {force = false, ...rest} = options;
        if (force) {
            return this.destroyById(id, rest);
        }
        return this.updateById(id, {deleted: true}, rest);
    }
}
module.exports = MetaModel;
