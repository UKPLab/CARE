const {startCare} = require("../helpers/care.js");
const {createStudy, createSession} = require("../helpers/studies.js");

const HOUR = 60 * 60 * 1000;
const ago = (hours) => new Date(Date.now() - hours * HOUR);

// What the words in the table mean.
// who:     "student" owns the session. "other student" is a second normal user.
//          The study always belongs to a third user, the study owner.
// session: "running" = started 1 hour ago, no end time. "finished" = has an end time.
// study:   "open" = default settings. "closed" = the owner closed it 1 hour ago.
// should:  "allowed" = reply is success, the end time is set to now, nothing else changes.
//          "refused" = reply is an error (not a crash), the session row does not change.
const SESSIONS = {
    "running": () => ({start: ago(1)}),
    "finished": () => ({start: ago(2), end: ago(1)}),
};

const STUDIES = {
    "open": () => ({}),
    "closed": () => ({closed: ago(1)}),
};

describe("studySessionFinish", () => {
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

    test.each([
        // who             session     study     should      source
        ["student",       "running",  "open",   "allowed",  "Ita 27 Dec"],
        ["student",       "finished", "open",   "refused",  "Ita 27 Dec: finish-twice"],
        ["student",       "running",  "closed", "refused",  "Ita 27 Dec: study-closed"],
        ["other student", "running",  "open",   "refused",  "Ita 27 Dec: other-student"],
    ])("%s, %s session, %s study: %s", async (who, session, study, should) => {
        const {id: studyId} = await createStudy(care.models, {userId: users["study owner"].id, ...STUDIES[study]()});
        const {id} = await createSession(care.models, {studyId, userId: users["student"].id, ...SESSIONS[session]()});
        const read = () => care.models.study_session.findByPk(id, {raw: true});

        const before = await read();
        const sentAt = Date.now();
        const reply = await clients[who].send("studySessionFinish", {studySessionId: id});
        const after = await read();

        if (should === "allowed") {
            expect(reply).toMatchObject({success: true});
            expect(after.end.getTime()).toBeGreaterThanOrEqual(sentAt);
            expect(after.end.getTime()).toBeLessThanOrEqual(Date.now());
            expect(after).toEqual({...before, end: after.end, updatedAt: after.updatedAt});
        } else {
            expect(reply).toMatchObject({success: false});
            expect(reply.key).not.toBe("errors.server.unexpectedError"); // a crash is not a refusal
            expect(after).toEqual(before);
        }
    });

    // Open: not decided or not working yet. Move a line into the table when it is settled.
    test.todo("study owner, running session, open study");
    test.todo("student, session that was never started, open study");
    test.todo("student, running session, study that has not begun");
    test.todo("student, running session, study after its end date");
    test.todo("student, finished session, study that allows multiple submissions");
});
