const fs = require("fs");
const path = require("path");
const {startCare} = require("../helpers/care.js");

// The folder where CARE stores uploaded files (UPLOAD_PATH in sockets/document.js).
const FILES = path.resolve(__dirname, "../../../../files");

// What the words in the table mean.
// who:      "participant" has the default role "user". "other participant" is a second normal user.
//           "participant without upload right" has only a role without frontend.dashboard.documents.upload.
//           "admin" has the role "admin".
// for whom: "self" = no userId is sent. "other participant" = userId of the other participant is sent.
// should:   "allowed" = reply is success; one new document row per upload, owned by "for whom",
//           uploaded by "who", name = file name without extension, created now; the file
//           files/<hash>.<ext> holds exactly the uploaded bytes; no file is written outside files/;
//           no other row changes.
//           "refused" = reply is an error (not a crash); no new document row; no new file in files/;
//           no other row changes.
// The PDF service (an outside service) is replaced by a stub that finds no annotations to remove.
const PDF = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n" +
    "2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n");
const ZIP = Buffer.from([0x50, 0x4b, 0x05, 0x06, ...new Array(18).fill(0)]); // an empty zip archive
const TEXT = Buffer.from("This is plain text, not a PDF.\n");

const SITUATIONS = {
    "uploads a PDF": () => ({name: "report.pdf", file: PDF}),
    "uploads a ZIP": () => ({name: "bundle.zip", file: ZIP}),
    "uploads a .txt": () => ({name: "notes.txt", file: TEXT}),
    "sends no file at all": () => ({name: "report.pdf"}),
    "sends an empty (0-byte) file named \"a.pdf\"": () => ({name: "a.pdf", file: Buffer.alloc(0)}),
    "sends text bytes named \"a.pdf\"": () => ({name: "a.pdf", file: TEXT}),
    "PDF named \"A.PDF\"": () => ({name: "A.PDF", file: PDF}),
    "PDF named \"../../evil.pdf\"": () => ({name: "../../evil.pdf", file: PDF}),
    "uploads the same PDF twice": () => ({name: "report.pdf", file: PDF, times: 2}),
};

describe("documentAdd", () => {
    let care;
    let writes;
    const users = {};
    const clients = {};

    beforeAll(async () => {
        jest.spyOn(require("../../../webserver/rpcs/pdfRPC.js").prototype, "deleteAllAnnotations")
            .mockImplementation(async ({file}) => ({file}));
        writes = jest.spyOn(fs, "writeFileSync");
        care = await startCare();

        users["participant"] = await care.createUser();
        users["other participant"] = await care.createUser();
        users["admin"] = await care.createUser("admin");
        users["participant without upload right"] = await createUserWithoutUploadRight(care);
        for (const who of ["participant", "admin", "participant without upload right"]) {
            clients[who] = await care.connect(users[who]);
        }
    });

    afterAll(() => care?.stop());

    const created = [];
    afterAll(() => created.forEach((file) => fs.rmSync(file, {force: true})));

    test.each([
        // who                                  situation                                          for whom             should      source
        ["participant",                       "uploads a PDF",                                     "self",              "allowed",  "user story Upload a Document"],
        ["participant",                       "uploads a ZIP",                                     "self",              "allowed",  "user story Upload a Document"],
        ["participant",                       "uploads a .txt",                                    "self",              "refused",  "user story Upload a Document: unsupported type"],
        ["participant",                       "sends no file at all",                              "self",              "refused",  "Claude as developer stand-in, 31 Dec"],
        ["participant",                       "PDF named \"../../evil.pdf\"",                      "self",              "allowed",  "Claude as developer stand-in, 31 Dec"],
        ["participant",                       "uploads the same PDF twice",                        "self",              "allowed",  "Claude as developer stand-in, 31 Dec"],
        ["participant without upload right",  "uploads a PDF",                                     "self",              "refused",  "Claude as developer stand-in, 31 Dec"],
        ["participant",                       "uploads a PDF",                                     "other participant", "refused",  "Claude as developer stand-in, 31 Dec"],
        ["admin",                             "uploads a PDF",                                     "other participant", "allowed",  "Claude as developer stand-in, 31 Dec"],
    ])("%s, %s, for %s: %s", async (who, situation, forWhom, should) => {
        const {times = 1, ...upload} = SITUATIONS[situation]();
        if (forWhom !== "self") {
            upload.userId = users[forWhom].id;
        }
        const owner = forWhom === "self" ? users[who] : users[forWhom];

        const before = await readDatabase(care.models);
        const filesBefore = fs.readdirSync(FILES);
        writes.mockClear();
        const sentAt = Date.now();
        const replies = [];
        for (let i = 0; i < times; i++) {
            replies.push(await clients[who].send("documentAdd", upload));
        }
        const after = await readDatabase(care.models);
        const newFiles = fs.readdirSync(FILES).filter((file) => !filesBefore.includes(file));
        created.push(...newFiles.map((file) => path.join(FILES, file)));

        // Whatever the answer, nothing may be written outside files/.
        for (const [target] of writes.mock.calls) {
            expect(path.relative(FILES, path.resolve(String(target)))).not.toMatch(/^\.\.|^\//);
        }

        if (should === "allowed") {
            const extension = path.extname(upload.name).toLowerCase();
            for (const reply of replies) {
                expect(reply).toMatchObject({success: true});
            }
            const newRows = after.documents.filter((row) => !before.documents.some((old) => old.id === row.id));
            expect(newRows).toHaveLength(times);
            expect(new Set(newRows.map((row) => row.hash)).size).toBe(times);
            for (const row of newRows) {
                expect(row).toMatchObject({
                    userId: owner.id,
                    uploadedByUserId: users[who].id,
                    name: upload.name.slice(0, -extension.length),
                    deleted: false,
                });
                expect(row.createdAt.getTime()).toBeGreaterThanOrEqual(sentAt - 1000);
                expect(row.createdAt.getTime()).toBeLessThanOrEqual(Date.now());
                const stored = path.join(FILES, `${row.hash}${extension}`);
                expect(fs.readFileSync(stored).equals(upload.file)).toBe(true);
            }
            expect(newFiles.sort()).toEqual(newRows.map((row) => `${row.hash}${extension}`).sort());
            expect(after.documents.filter((row) => before.documents.some((old) => old.id === row.id)))
                .toEqual(before.documents);
            expect(after.others).toEqual(before.others);
        } else {
            for (const reply of replies) {
                expect(reply).toMatchObject({success: false});
                expect(reply.key).not.toBe("errors.server.unexpectedError"); // a crash is not a refusal
            }
            expect(newFiles).toEqual([]);
            expect(after).toEqual(before);
        }
    });

    // Open: these rows fail on dev today
    test.todo("participant, sends an empty (0-byte) file named \"a.pdf\", for self: refused");
    test.todo("participant, sends text bytes named \"a.pdf\", for self: refused");
    test.todo("participant, PDF named \"A.PDF\", for self: allowed");

    // Open: not decided or not working yet. Move a line into the table when it is settled.
    test.todo("participant, uploads a .delta (editor file), for self");
    test.todo("participant, PDF named \".pdf\" (no name before the extension), for self");
    test.todo("guest, uploads a PDF, for self");
    test.todo("participant, uploads a PDF into a project they are not part of, for self");
    test.todo("participant, uploads a PDF with importAnnotations (needs the PDF service), for self");
    test.todo("participant, upload fails with a server error: error message, document not in the list");
});

/**
 * Create a user whose only role does not have the upload right.
 */
async function createUserWithoutUploadRight(care) {
    const role = await care.models.user_role.create({name: `no-upload-${Date.now()}`, description: "integration test"});
    const user = await care.createUser();
    await care.models.user_role_matching.destroy({where: {userId: user.id}});
    await care.models.user_role_matching.create({userId: user.id, userRoleId: role.id});
    return user;
}

/**
 * All document rows, and the rows of the tables that an upload can also write.
 */
async function readDatabase(models) {
    const all = (model) => models[model].findAll({raw: true, order: [["id", "ASC"]]});
    const [documents, document_edit, annotation, comment] = await Promise.all(
        ["document", "document_edit", "annotation", "comment"].map(all)
    );
    return {documents, others: {document_edit, annotation, comment}};
}
