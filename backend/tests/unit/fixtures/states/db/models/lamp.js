// Example only. Expected states: on (changed by lampOn/lampOff, checked), brokenAt (changed by lampBreak,
// checked), deleted (changed by lampRemove, checked in a where). Not states: color (text),
// boughtAt (date, checked but only set when made), dusty (yes/no, changed but never checked).
const MetaModel = require("../MetaModel.js");
module.exports = (sequelize, DataTypes) => {
    class Lamp extends MetaModel {
        static async working(options) {
            return this.findAll({where: {deleted: false}, ...options});
        }
    }
    Lamp.init({
        on: DataTypes.BOOLEAN,
        brokenAt: DataTypes.DATE,
        boughtAt: DataTypes.DATE,
        dusty: DataTypes.BOOLEAN,
        color: DataTypes.STRING,
        deleted: DataTypes.BOOLEAN,
        deletedAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
    }, {sequelize, modelName: "lamp", tableName: "lamp"});
    return Lamp;
};
