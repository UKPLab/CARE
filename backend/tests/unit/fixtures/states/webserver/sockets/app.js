// Example only: a generic writer like CARE's appDataUpdate.
class AppSocket {
    async updateData(data, options) {
        if (data.data.id) return this.models[data.table].updateById(data.data.id, data.data, options);
        return this.models[data.table].add(data.data, options);
    }
    init() {
        this.createSocket("appDataUpdate", this.updateData, {}, true);
    }
}
module.exports = AppSocket;
