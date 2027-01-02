// Example only. Expected states: on (changed by lampOn/lampOff, checked), brokenAt (changed by lampBreak
// and the helper, checked), boughtAt (checked, and changed by the beforeUpdate hook through an alias),
// deleted (changed by lampRemove, checked in a where). Not states: color (text), dusty (yes/no, changed
// but never checked), deletedAt (changed with deleted, never checked).
const MetaModel = require("../MetaModel.js");

// A text column with declared values (a candidate state with the values off, dim, bright).
const MODES = ["off", "dim", "bright"];
// Named constants a check compares a number column with (size: SMALL, BIG, plus other and empty).
const sizes = Object.freeze({SMALL: 1, BIG: 2});

function markDusty(lamp) {
    lamp.dusty = true;
}

module.exports = (sequelize, DataTypes) => {
    class Lamp extends MetaModel {
        static sizes = sizes;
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
        mode: {type: DataTypes.STRING, validate: {isIn: [MODES]}},
        size: DataTypes.INTEGER,
        deleted: DataTypes.BOOLEAN,
        deletedAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
    }, {
        sequelize, modelName: "lamp", tableName: "lamp", hooks: {
            // A hook given by name, and a hook that writes through an alias when the lamp is switched on.
            beforeCreate: markDusty,
            beforeUpdate: async (lamp, options) => {
                const same = lamp;
                if (same._previousDataValues.on !== same.on && same.on) {
                    same.boughtAt = same.boughtAt ?? new Date();
                }
            },
        },
    });
    return Lamp;
};
