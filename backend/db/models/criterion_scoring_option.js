'use strict';
const MetaModel = require("../MetaModel.js");

module.exports = (sequelize, DataTypes) => {
    /**
     * One selectable score level of a criterion version, read in ascending order of points.
     */
    class CriterionScoringOption extends MetaModel {
        static autoTable = false;

        static associate(models) {
            CriterionScoringOption.belongsTo(models["criterion"], {foreignKey: "criterionId", as: "criterion"});
        }
    }

    CriterionScoringOption.init({
        criterionId: DataTypes.INTEGER,
        points: DataTypes.DECIMAL,
        description: DataTypes.JSONB,
        deleted: DataTypes.BOOLEAN,
        deletedAt: DataTypes.DATE,
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
    }, {
        sequelize,
        modelName: "criterion_scoring_option",
        tableName: "criterion_scoring_option",
    });

    return CriterionScoringOption;
};
