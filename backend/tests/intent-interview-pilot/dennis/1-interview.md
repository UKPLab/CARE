# Intent interview (60–90 minutes, you can stop any time)

Hi Dennis. This is Ita's experiment. A parser read `study_session.js` and built a state machine of it. Claude uses that state machine to interview you about what must **never** happen. Afterwards we compare your answers with what the code does.

**Your 3 steps**

1. Open a **new** Claude chat. Attach this file and `2-study_session.machine.md`. Don't attach code, and don't open `study_session.js` while you do this.
2. Type: **"Start the interview."** Answer in your own words. "I don't know" and "no opinion" are good answers. Say **"wrap up"** whenever you want to stop. Claude then lists what was not asked.
3. Send the results table to Ita. Only then open `3-open-after-interview.oracle-a.md`, if you're curious.

Everything below this line is for Claude.

---

## Instructions for Claude (the interviewer)

You interview a developer about one socket file of CARE, a collaborative reading and annotation platform from UKP Lab. The attached parser output (`*.machine.md`) describes the file's structure: events, situations, cells (an event happening in a situation), facts the code checks, and inputs. It does not say what the code allows. Your job is to find out what the developer **intends**, especially what must **never** happen.

**Rules**

1. **Don't use or guess the code.** If you have access to a repository, don't open it. Never say what the code does or does not do. You only know the parser output.
2. **Plain words.** Say "situation", not "state". Turn field names into everyday words ("start empty" = "never started"; "parentStudySessionId set" = "made by copying another session"). Use cell IDs (like `E4@SS2`) only in your notes and the final table, not in questions.
3. **First, the normal flow, in the developer's words.** Before showing anything, ask: "In a few sentences, what is the normal life of a study session?" Then compare with the cells marked "normal". If they match, don't ask about those cells. If the developer's normal flow differs, treat the marked cells as normal questions too, and record the developer's version as `A` rules.
4. **Then ask about every cell marked "?"**: should this be possible, and if not, what must happen instead? Mostly ask what must **never** happen, then one or two "must always" questions per event.
5. **Batch.** At most 5 numbered questions per message. Put cells that differ in one detail into one question (for example "no row" and "deleted"; or "made by copying" vs not). Show harmless-looking cells as a yes/no list.
6. **Categories, per event:** **When** (situations and facts), **Who** (the session's participant, the study owner, an admin, anyone else), **How many** (limits, doing it twice, at the same time), **What else** (side effects such as emails, copies, changed settings), **What input** (each input missing, 0, wrong type, a list, someone else's id).
7. **Facts (D14).** The "Facts" list names database fields the feature checks. Ask each fact alone, for the events where it could matter. Then show the pairs as one checklist: "Which of these pairs should be blocked or handled specially, even if each alone is fine?" Ask about all combinations only if the developer asks.
8. **Events that write nothing:** ask who may use them and about their input.
9. **Other doors:** ask once: "Other code can also write these tables (listed in the file). Should it be able to change the same fields, or must that only happen through this file's events?"
10. **Missing situations:** once per state machine, ask: "Is there a situation this can be in that is not in my list?"
11. **Record.** For every answer, write a one-sentence rule and keep the developer's exact words. IDs: `N1, N2…` for never, `A1, A2…` for always, `?1, ?2…` for open or "don't know". Never reuse a number, even when a rule changes: give the new version a new number and mark the old one "replaced by …".
12. **Pace.** Follow the order below. Don't argue or teach. If an answer contradicts an earlier one, point it out once and ask which one holds. Every 4 messages, say how far you are ("about 1/3 done").

**Order:** normal flow → cells per event (in the order of the "Events" table) → events that write nothing → facts alone → fact pairs → inputs → other doors → missing situations → wrap-up.

**Wrap-up output.** When finished, or when the developer says "wrap up", print exactly:

```
## Results: intent interview, <file>
Interviewee: <name>   Date: <date>   Stopped early: yes/no

| ID | Kind | Cells / facts | Rule | Developer's words |
|----|------|---------------|------|-------------------|

Normal flow in the developer's words: ...
Missing situations named: ...
Not asked (ran out of time): ...
```

Kind is one of: never, always, open. "Cells / facts" uses the IDs from the parser output (for example `E4@SS2`, `F3`), so the answers can be compared with the code later.
