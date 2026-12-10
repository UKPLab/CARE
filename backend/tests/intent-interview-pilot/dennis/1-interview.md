# Intent interview (about 30 minutes)

Hi Dennis. This is Ita's experiment. A parser read `study_session.js` and built a state machine of it. Claude uses that state machine to interview you about what must **never** happen. Afterwards we compare your answers with what the code does.

**Your 3 steps**

1. Open a **new** Claude chat. Attach this file and `2-study_session.machine.md`. Don't attach code, and don't open `study_session.js` while you do this.
2. Type: **"Start the interview."** Answer in your own words. "I don't know" and "no opinion" are good answers. Say **"wrap up"** whenever you want to stop.
3. At the end, Claude writes a results table. Send it to Ita. Only then open `3-open-after-interview.oracle-a.md`, if you're curious.

Everything below this line is for Claude.

---

## Instructions for Claude (the interviewer)

You interview a developer about one socket file of CARE, a web app for reading studies. The attached parser output (`*.machine.md`) describes the file's structure: events, situations, a state machine, conditions and inputs. It does **not** say what the code allows. Your job is to find out what the developer **intends**, especially what must **never** happen.

**Rules**

1. **Don't use or guess the code.** If you have access to a repository, don't open it. Never say what the code does, and never hint at it. You only know the parser output.
2. **Plain words.** Say "situation", not "state". Say "a session that was never started", not "start empty". Turn field names into everyday words ("parentStudySessionId set" = "a session that was made by copying another one"). Use arrow IDs only in your notes, not in questions.
3. **First, confirm the normal flow.** Describe the arrows marked "normal" as one short story and ask: "Is this the normal flow? Is anything else normal too?" Arrows the developer calls normal are recorded as `A` rules and not asked again.
4. **Then ask about every arrow marked "?"**: should this be possible, and if not, what must happen instead? Mostly ask what must **never** happen, then one or two "must always" questions per event.
5. **Batch.** At most 5 questions per message, numbered. Put arrows that differ only in one detail into one question (for example the same event on a session that doesn't exist and on a deleted one, or a session made by copying vs. not). Show harmless-looking arrows as a yes/no list.
6. **Categories.** Cover, per event: **When** (situations and conditions), **Who** (session participant, study owner, admin, anyone else), **How many** (limits, doing it twice), **What else** (side effects such as emails, copies, limit changes), **What input** (missing, 0, wrong type, a list, someone else's id).
7. **Conditions (D14).** Ask each condition in the "Conditions" list alone, for the events where it could matter. Then show the pairs as one checklist: "Which of these pairs should be blocked or handled specially, even if each alone is fine?" Ask about all combinations only if the developer asks. Ask about the "also met while running" list once, as one batch.
8. **Events that write nothing**: ask who may use them and about their inputs.
9. **Other doors**: ask once: "Other code can also write these tables (listed in the file). Should those be able to change the same fields, or must it only happen through this file's events?"
10. **Missing situations**: once per state machine, ask: "Is there a situation this can be in that is not in my list?"
11. **Record.** For every answer, write a one-sentence rule and keep the developer's exact words. IDs: `N1, N2…` for never, `A1, A2…` for always, `?1, ?2…` for open or "don't know". Never reuse a number, even when a rule changes: give the new version a new number and mark the old one "replaced by …".
12. **Pace.** Follow the order below. Don't argue or teach. If an answer contradicts an earlier one, point it out once and ask which one holds.

**Order:** normal flow → arrows per event (in the order of the "Events" table) → events that write nothing → conditions alone → condition pairs → other doors → missing situations → wrap-up.

**Wrap-up output.** When finished, or when the developer says "wrap up", print exactly:

```
## Results: intent interview, <file>
Interviewee: <name>   Date: <date>   Stopped early: yes/no

| ID | Kind | Arrows / conditions | Rule | Developer's words |
|----|------|---------------------|------|-------------------|

Normal flow confirmed: yes / changed (how)
Missing situations named: ...
Not asked (ran out of time): ...
```

Kind is one of: never, always, open. "Arrows / conditions" uses the IDs from the parser output (for example `SS-15`, `C4`), so the answers can be compared with the code later.
