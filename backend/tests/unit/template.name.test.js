jest.mock("uuid", () => ({v4: jest.fn()}));
jest.mock(require.resolve("uuid", {paths: [require.resolve("sequelize")]}), () => ({v4: jest.fn()}));

const {Sequelize, DataTypes} = require("sequelize");
const sequelize = new Sequelize({dialect: "postgres", dialectModule: {}, logging: false});
const Template = require("../../db/models/template")(sequelize, DataTypes);

describe("template name validation", () => {
    const payload = {description: "Example", type: 8};

    test.each(["", "   ", "\t\u00a0"])("rejects a blank name %j on creation", name => {
        expect(() => Template.assertCreateAllowed({...payload, name}, false))
            .toThrow("errors.templates.missingCreateFields");
    });

    test("rejects renaming a template to spaces", async () => {
        const template = Template.build({name: "Example"}, {isNewRecord: false, raw: true});
        template.name = "   ";
        await expect(Template.runHooks("beforeUpdate", template, {}))
            .rejects.toThrow("errors.templates.missingCreateFields");
    });

    test("allows names containing spaces and text", () => {
        expect(Template.assertCreateAllowed({...payload, name: " My template "}, false)).toBe(8);
    });
});
