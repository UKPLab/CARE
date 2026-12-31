const {startCare} = require("../helpers/care.js");
const {createStudy, createSession} = require("../helpers/studies.js");

const HOUR = 60 * 60 * 1000;
const ago = (hours) => new Date(Date.now() - hours * HOUR);

// What the words in the table mean.
// who:     "student" is a normal user. "other student" is a second normal user.
//          The study always belongs to a third user, the study owner.
// study:   the study's settings at the moment of the click.
// already: the sessions that exist before the click. "none" = no session yet.
// does:    "new" = opens the study link (sends studyId).
//          "resume" = continues the student's own session (sends studySessionId).
// should:  what must happen. See RESULTS below.
const STUDIES = {
    "open": {},
    "closed": {closed: ago(1)},
    "starts tomorrow": {start: ago(-24)},
    "limit 1 per user": {limitSessionsPerUser: 1},
    "limit 1 in total": {limitSessions: 1},
};

const ALREADY = {
    "none": [],
    "student has 1": [{owner: "student", start: ago(1)}],
    "other has 1": [{owner: "other student", start: ago(1)}],
    "student's running": [{owner: "student", start: ago(1)}],
    "student's finished": [{owner: "student", start: ago(2), end: ago(1)}],
    "student's not started": [{owner: "student"}],
};

describe("studySessionStart", () => {
    let care;
    const users = {};
    const clients = {};

    beforeAll(async () => {
        care = await startCare();
        for (const who of ["student", "other student", "study owner"]) {
            users[who] = await care.createUser();
            clients[who] = await care.connect(users[who]);
        }
    });

    afterAll(() => care?.stop());

    // Intent written by Claude on 31 Dec as a stand-in for the developer. Source of each row on the right.
    test.each([
        // who             study               already                  does      should                   source
        ["student",       "open",             "none",                  "new",    "creates 1 session",     "story Start a Study Session"],
        ["student",       "open",             "student's not started", "resume", "sets the start time",   "story Assign a User to a Study Session"],
        ["other student", "open",             "student's running",     "resume", "refused",               "Ita 27 Dec: other-student"],
    ])("%s, %s study, already: %s, %s → %s", async (who, study, already, does, should) => {
        const {id: studyId} = await createStudy(care.models, {userId: users["study owner"].id, ...STUDIES[study]});
        const existing = [];
        for (const {owner, ...times} of ALREADY[already]) {
            existing.push(await createSession(care.models, {studyId, userId: users[owner].id, ...times}));
        }
        const readAll = () => care.models.study_session.findAll({where: {studyId}, order: [["id", "ASC"]], raw: true});

        const before = await readAll();
        const sentAt = Date.now();
        const data = does === "new" ? {studyId} : {studySessionId: existing[0].id};
        const reply = await clients[who].send("studySessionStart", data);
        const after = await readAll();
        const changed = (row) => after.find((r) => r.id === row.id);

        switch (should) {
            case "refused":
                expect(reply).toMatchObject({success: false});
                expect(reply.key).not.toBe("errors.server.unexpectedError"); // a crash is not a refusal
                expect(after).toEqual(before);
                break;
            case "creates 1 session": {
                expect(reply).toMatchObject({success: true});
                expect(after).toHaveLength(before.length + 1);
                const created = after[after.length - 1];
                expect(created).toMatchObject({userId: users[who].id, end: null, deleted: false});
                expect(created.start.getTime()).toBeGreaterThanOrEqual(sentAt);
                break;
            }
            case "sets the start time": {
                expect(reply).toMatchObject({success: true});
                const row = changed(before[0]);
                expect(row.start.getTime()).toBeGreaterThanOrEqual(sentAt);
                expect(row).toEqual({...before[0], start: row.start, updatedAt: row.updatedAt});
                break;
            }
            case "keeps the start time":
                expect(reply).toMatchObject({success: true});
                expect(changed(before[0])).toEqual({...before[0], updatedAt: changed(before[0]).updatedAt});
                break;
            default:
                throw new Error(`Unknown result in the table: ${should}`);
        }
        expect(after.filter((row) => !before.some((old) => old.id === row.id)).length)
            .toBe(should === "creates 1 session" ? 1 : 0);
    });

    // Open: these rows fail on dev today. The code owner decides if the code or the row is wrong.
    // Move each line back into the table when that is settled.
    test.todo("student, closed study, already: none, new → refused");
    test.todo("student, limit 1 in total study, already: other has 1, new → refused");
    test.todo("student, limit 1 per user study, already: student has 1, new → refused");
    test.todo("student, starts tomorrow study, already: none, new → refused");
    test.todo("student, open study, already: student's running, resume → keeps the start time");
    test.todo("student, open study, already: student's finished, resume → refused");
    // Not decided: continue a running session when the study is not resumable.
    test.todo("student, open study that is not resumable, already: student's running, resume");
    // Not decided: open the link after the study's end date, while the study is not closed.
    test.todo("student, study after its end date, already: none, new");
});
