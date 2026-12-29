const fs = require("fs");
const path = require("path");
const i18n = require("../utils/i18n");

/**
 * Issue #489, Stage 10: the "still used" message of an assessment version lists only the kinds of references that
 * exist. The backend sends them as translatable parts (`references: [{key, params}]`); the backend translator (English
 * fallback `message` of socket errors and the logs) translates the parts and joins them as sentences. The client does
 * the same in the user's language (frontend failureMessage.js).
 */
describe("translatable parts in i18n parameters", () => {
    const studies = {key: "errors.assessment.assessment.referenceCategories.studySteps", params: {list: "\"AA\" / \"Annotator\""}};
    const triggers = {key: "errors.assessment.assessment.referenceCategories.triggers", params: {list: "\"Nightly\""}};

    test("only the given categories are named", () => {
        expect(i18n.translateMaybeKey("errors.assessment.assessment.inUse", {name: "A2", version: 2, count: 1, references: [studies]}))
            .toBe("Cannot delete \"A2\" (version 2) because it is still used. Studies: \"AA\" / \"Annotator\".");
    });

    test("several categories are joined as sentences; plain values and plain arrays are unchanged", () => {
        expect(i18n.translateMaybeKey("errors.assessment.assessment.inUse", {name: "A2", version: 2, references: [studies, triggers]}))
            .toBe("Cannot delete \"A2\" (version 2) because it is still used. Studies: \"AA\" / \"Annotator\". Triggers: \"Nightly\".");
        expect(i18n.isTranslatableParts(["a", "b"])).toBe(false);
        expect(i18n.isTranslatableParts([])).toBe(false);
        expect(i18n.translateMaybeKey("errors.assessment.criterion.inUse", {name: "C", version: 1, count: 1, references: "\"R\" (v1)"}))
            .toBe("Cannot delete \"C\" (version 1) because it is used by 1 rubric version(s): \"R\" (v1).");
    });

    test("every category exists in English, German and French", () => {
        for (const lang of ["en", "de", "fr"]) {
            const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, `../../utils/modules/i18n/${lang}/errors.json`), "utf8"));
            expect(Object.keys(catalog.assessment.assessment.referenceCategories).sort())
                .toEqual(["queuedRuns", "studySteps", "templateSteps", "triggerActions", "triggers"]);
            expect(catalog.assessment.assessment.inUse).toContain("{references}");
        }
    });
});
