'use strict';
const MetaModel = require("../MetaModel.js");

module.exports = (sequelize, DataTypes) => {
    /**
     * One immutable version of a rubric; versions of the same rubric share `rubricGroupId`.
     * `settings` holds free key/value pairs; NULL bounds mean the bound is not active.
     */
    class Rubric extends MetaModel {
        static autoTable = false;

        static associate(models) {
            Rubric.hasMany(models["assessment_rubric"], {foreignKey: "rubricId", as: "assessmentRubrics"});
            Rubric.hasMany(models["rubric_criterion"], {foreignKey: "rubricId", as: "rubricCriteria"});
        }
    }

    Rubric.init({
        rubricGroupId: {
            type: DataTypes.INTEGER,
            defaultValue: sequelize.literal(`nextval('"rubric_group_id_seq"')`),
        },
        versionNumber: DataTypes.INTEGER,
        name: DataTypes.JSONB,
        description: DataTypes.JSONB,
        minPoints: DataTypes.DECIMAL,
        maxPoints: DataTypes.DECIMAL,
        calculation: DataTypes.STRING,
        defaultPoints: DataTypes.DECIMAL,
        isBonus: DataTypes.BOOLEAN,
        settings: DataTypes.JSONB,
        deleted: DataTypes.BOOLEAN,
        deletedAt: DataTypes.DATE,
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
    }, {
        sequelize,
        modelName: "rubric",
        tableName: "rubric",
    });

    return Rubric;
};
