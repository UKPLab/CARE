"use strict";
/**
 * Findings in shared code (a function named in "via") that are the same for every map.
 * They are about how the code is written, not about what a person may do. Everything else needs its own reason.
 */
const REASONS = {
    "updateData: (data.data.id !== 0) never no": "the number 0 means a new row, the same as no number",
    "updateData: (data.data.id === 0) never yes": "the number 0 means a new row, the same as no number",
    'updateData: ("id" in data.data) no + (isExistingRow) yes never together': "both ask if the row already exists",
    'updateData: ("id" in data.data) yes + (isExistingRow) no never together': "both ask if the row already exists",
    'updateData: (isExistingRow) no + ("id" in data.data) yes never together': "both ask if the row already exists",
    'updateData: (isExistingRow) yes + ("id" in data.data) no never together': "both ask if the row already exists",
    'updateData: throw generateError("UPDATE_FAILED", "errors.database.failedToUpdateData");': "only when the database fails",
    'updateData: ("userId" in data.data) never yes': "a person who sends the own number, the same as no number",
    "updateData: (await this.checkUserAccess(data.data.userId)) never yes": "a person who sends the own number, the same as no number",
    "updateData: (newEntry) never no": "only when the database fails",
};

/** True if the finding asks for a field that no table of the map has: ('public' in data.data) for a table without "public". */
function asksForForeignField(key, models, tables) {
    const field = key.match(/^updateData: \(["'](\w+)["'] in data\.data\) never yes$/)?.[1];
    return Boolean(field) && tables.every((t) => !(field in models[t].getAttributes()));
}

module.exports = {isShared: (key, models, tables) => key in REASONS || asksForForeignField(key, models, tables)};
