# Parser output: `webserver/sockets/study_session.js`

Built by the parser on 2026-12-10, no AI. This file holds the structure only: situations, possible arrows, conditions, inputs. It says nothing about what the code allows.

## How it was made

- **Events**: read from `init()` (every `createSocket` call). **Inputs**: every `data.x` the handler (and helpers it calls) reads.
- **Following calls**: a symbolic interpreter runs each handler. It follows `this.method`, `this.models["t"].m`, `sequelize.models.t.m`, model statics and model hooks (`beforeCreate`, `beforeUpdate`, `afterUpdate`) into other files, 2 levels deep. When it can't decide a condition, it keeps both branches.
- **Base methods** (Socket.assertWriteAccess, Socket.checkUserAccess, Socket.isAdmin, MetaModel.getByKey, MetaModel.add, MetaModel.updateById, MetaModel.subselectFields, MetaModel.getAllByKey) are summarised by small contracts. Each contract is checked against a fingerprint of its source: all match.
- **Regions (Rule B)**: one per database field the events write. **Situations**: the values the code tells apart (tests against null, 0, or truthiness, in the code that ran or in reads named after the table).
- **State machine**: one per written table that has a region with 2 or more situations. States are that table's region combinations, plus "no row" and "deleted" when the table's rows are looked up by the request or created. Arrows: each event from each state.
- **Normal flow**: fixed rule, the shortest chain of working arrows from "no row" through a create to a state where every field changed by an update is set. These arrows are marked **normal** and not asked.

## Events

| Event | Inputs | Writes |
|---|---|---|
| studySessionSubscribe | `studyId` | nothing |
| studySessionUnsubscribe | `studyId` | nothing |
| studySessionStart | `studySessionId`, `studyId` | study_session.start, study_session.studyId, study_session.userId, study_session.studyStepId, study_session.numberSteps, study_session.studyStepIdMax |
| studySessionFinish | `studySessionId` | study_session.end |
| studySessionCopy | `studySession`, `userIds` | study_session.start, study_session.studyId, study_session.userId, study_session.studyStepId, study_session.numberSteps, study_session.studyStepIdMax, study_session.end, study_session.creatorId, study_session.parentStudySessionId, study.limitSessionsPerUser, study.limitSessions |

## Regions (Rule B)

| Region | Situations | Written by |
|---|---|---|
| `study_session.start` | empty, set | studySessionCopy, studySessionStart |
| `study_session.studyId` | (not told apart) | studySessionCopy, studySessionStart |
| `study_session.userId` | (not told apart) | studySessionCopy, studySessionStart |
| `study_session.studyStepId` | (not told apart) | studySessionCopy, studySessionStart |
| `study_session.numberSteps` | (not told apart) | studySessionCopy, studySessionStart |
| `study_session.studyStepIdMax` | (not told apart) | studySessionCopy, studySessionStart |
| `study_session.end` | empty, set | studySessionCopy, studySessionFinish |
| `study_session.creatorId` | (not told apart) | studySessionCopy |
| `study_session.parentStudySessionId` | empty, set | studySessionCopy |
| `study.limitSessionsPerUser` | empty, 0, above 0 | studySessionCopy |
| `study.limitSessions` | empty, 0, above 0 | studySessionCopy |

Regions with one situation are written but never told apart by the code, so they make no states.

## State machine: `study_session`

States (regions: start, end, parentStudySessionId):

- SS0 (no row)
- SS1 (deleted)
- SS2 (start empty, end empty, parentStudySessionId empty)
- SS3 (start empty, end empty, parentStudySessionId set)
- SS4 (start empty, end set, parentStudySessionId empty)
- SS5 (start empty, end set, parentStudySessionId set)
- SS6 (start set, end empty, parentStudySessionId empty)
- SS7 (start set, end empty, parentStudySessionId set)
- SS8 (start set, end set, parentStudySessionId empty)
- SS9 (start set, end set, parentStudySessionId set)

```mermaid
stateDiagram-v2
  SS0: no row
  SS1: deleted
  SS2: start empty, end empty, parentStudySessionId empty
  SS3: start empty, end empty, parentStudySessionId set
  SS4: start empty, end set, parentStudySessionId empty
  SS5: start empty, end set, parentStudySessionId set
  SS6: start set, end empty, parentStudySessionId empty
  SS7: start set, end empty, parentStudySessionId set
  SS8: start set, end set, parentStudySessionId empty
  SS9: start set, end set, parentStudySessionId set
  SS2 --> SS6: SS-3 Start ?
  SS3 --> SS7: SS-4 Start ?
  SS4 --> SS8: SS-5 Start ?
  SS5 --> SS9: SS-6 Start ?
  SS6 --> SS6: SS-7 Start ?
  SS7 --> SS7: SS-8 Start ?
  SS8 --> SS8: SS-9 Start ?
  SS9 --> SS9: SS-10 Start ?
  [*] --> SS6: SS-11 Start normal
  SS2 --> SS4: SS-15 Finish ?
  SS3 --> SS5: SS-16 Finish ?
  SS4 --> SS4: SS-17 Finish ?
  SS5 --> SS5: SS-18 Finish ?
  SS6 --> SS8: SS-19 Finish normal
  SS7 --> SS9: SS-20 Finish ?
  SS8 --> SS8: SS-21 Finish ?
  SS9 --> SS9: SS-22 Finish ?
  SS0 --> SS3: SS-24 Copy ?
  SS1 --> SS3: SS-25 Copy ?
  SS2 --> SS3: SS-26 Copy ?
  SS3 --> SS3: SS-27 Copy ?
  SS4 --> SS3: SS-28 Copy ?
  SS5 --> SS3: SS-29 Copy ?
  SS6 --> SS3: SS-30 Copy ?
  SS7 --> SS3: SS-31 Copy ?
  SS8 --> SS3: SS-32 Copy ?
  SS9 --> SS3: SS-33 Copy ?
```

| Arrow | Event | Input | From | If it goes through | Ask? |
|---|---|---|---|---|---|
| SS-1 | studySessionStart | with studySessionId | SS0 (no row) | (no row to change) | **yes** |
| SS-2 | studySessionStart | with studySessionId | SS1 (deleted) | (no row to change) | **yes** |
| SS-3 | studySessionStart | with studySessionId | SS2 (start empty, end empty, parentStudySessionId empty) | SS6 (start set, end empty, parentStudySessionId empty) | **yes** |
| SS-4 | studySessionStart | with studySessionId | SS3 (start empty, end empty, parentStudySessionId set) | SS7 (start set, end empty, parentStudySessionId set) | **yes** |
| SS-5 | studySessionStart | with studySessionId | SS4 (start empty, end set, parentStudySessionId empty) | SS8 (start set, end set, parentStudySessionId empty) | **yes** |
| SS-6 | studySessionStart | with studySessionId | SS5 (start empty, end set, parentStudySessionId set) | SS9 (start set, end set, parentStudySessionId set) | **yes** |
| SS-7 | studySessionStart | with studySessionId | SS6 (start set, end empty, parentStudySessionId empty) | SS6 (start set, end empty, parentStudySessionId empty) | **yes** |
| SS-8 | studySessionStart | with studySessionId | SS7 (start set, end empty, parentStudySessionId set) | SS7 (start set, end empty, parentStudySessionId set) | **yes** |
| SS-9 | studySessionStart | with studySessionId | SS8 (start set, end set, parentStudySessionId empty) | SS8 (start set, end set, parentStudySessionId empty) | **yes** |
| SS-10 | studySessionStart | with studySessionId | SS9 (start set, end set, parentStudySessionId set) | SS9 (start set, end set, parentStudySessionId set) | **yes** |
| SS-11 | studySessionStart | with studyId, without studySessionId | any | new SS6 (start set, end empty, parentStudySessionId empty) | no, normal flow |
| SS-12 | studySessionStart | without studyId, without studySessionId | any | changes nothing in this table | **yes** |
| SS-13 | studySessionFinish | with studySessionId | SS0 (no row) | (no row to change) | **yes** |
| SS-14 | studySessionFinish | with studySessionId | SS1 (deleted) | (no row to change) | **yes** |
| SS-15 | studySessionFinish | with studySessionId | SS2 (start empty, end empty, parentStudySessionId empty) | SS4 (start empty, end set, parentStudySessionId empty) | **yes** |
| SS-16 | studySessionFinish | with studySessionId | SS3 (start empty, end empty, parentStudySessionId set) | SS5 (start empty, end set, parentStudySessionId set) | **yes** |
| SS-17 | studySessionFinish | with studySessionId | SS4 (start empty, end set, parentStudySessionId empty) | SS4 (start empty, end set, parentStudySessionId empty) | **yes** |
| SS-18 | studySessionFinish | with studySessionId | SS5 (start empty, end set, parentStudySessionId set) | SS5 (start empty, end set, parentStudySessionId set) | **yes** |
| SS-19 | studySessionFinish | with studySessionId | SS6 (start set, end empty, parentStudySessionId empty) | SS8 (start set, end set, parentStudySessionId empty) | no, normal flow |
| SS-20 | studySessionFinish | with studySessionId | SS7 (start set, end empty, parentStudySessionId set) | SS9 (start set, end set, parentStudySessionId set) | **yes** |
| SS-21 | studySessionFinish | with studySessionId | SS8 (start set, end set, parentStudySessionId empty) | SS8 (start set, end set, parentStudySessionId empty) | **yes** |
| SS-22 | studySessionFinish | with studySessionId | SS9 (start set, end set, parentStudySessionId set) | SS9 (start set, end set, parentStudySessionId set) | **yes** |
| SS-23 | studySessionFinish | without studySessionId | any | changes nothing in this table | **yes** |
| SS-24 | studySessionCopy | any input | SS0 (no row) | new SS3 (start empty, end empty, parentStudySessionId set) | **yes** |
| SS-25 | studySessionCopy | any input | SS1 (deleted) | new SS3 (start empty, end empty, parentStudySessionId set) | **yes** |
| SS-26 | studySessionCopy | any input | SS2 (start empty, end empty, parentStudySessionId empty) | new SS3 (start empty, end empty, parentStudySessionId set) | **yes** |
| SS-27 | studySessionCopy | any input | SS3 (start empty, end empty, parentStudySessionId set) | new SS3 (start empty, end empty, parentStudySessionId set) | **yes** |
| SS-28 | studySessionCopy | any input | SS4 (start empty, end set, parentStudySessionId empty) | new SS3 (start empty, end empty, parentStudySessionId set) | **yes** |
| SS-29 | studySessionCopy | any input | SS5 (start empty, end set, parentStudySessionId set) | new SS3 (start empty, end empty, parentStudySessionId set) | **yes** |
| SS-30 | studySessionCopy | any input | SS6 (start set, end empty, parentStudySessionId empty) | new SS3 (start empty, end empty, parentStudySessionId set) | **yes** |
| SS-31 | studySessionCopy | any input | SS7 (start set, end empty, parentStudySessionId set) | new SS3 (start empty, end empty, parentStudySessionId set) | **yes** |
| SS-32 | studySessionCopy | any input | SS8 (start set, end set, parentStudySessionId empty) | new SS3 (start empty, end empty, parentStudySessionId set) | **yes** |
| SS-33 | studySessionCopy | any input | SS9 (start set, end set, parentStudySessionId set) | new SS3 (start empty, end empty, parentStudySessionId set) | **yes** |

## State machine: `study`

States (regions: limitSessionsPerUser, limitSessions):

- ST0 (no row)
- ST1 (deleted)
- ST2 (limitSessionsPerUser empty, limitSessions empty)
- ST3 (limitSessionsPerUser empty, limitSessions 0)
- ST4 (limitSessionsPerUser empty, limitSessions above 0)
- ST5 (limitSessionsPerUser 0, limitSessions empty)
- ST6 (limitSessionsPerUser 0, limitSessions 0)
- ST7 (limitSessionsPerUser 0, limitSessions above 0)
- ST8 (limitSessionsPerUser above 0, limitSessions empty)
- ST9 (limitSessionsPerUser above 0, limitSessions 0)
- ST10 (limitSessionsPerUser above 0, limitSessions above 0)

```mermaid
stateDiagram-v2
  ST0: no row
  ST1: deleted
  ST2: limitSessionsPerUser empty, limitSessions empty
  ST3: limitSessionsPerUser empty, limitSessions 0
  ST4: limitSessionsPerUser empty, limitSessions above 0
  ST5: limitSessionsPerUser 0, limitSessions empty
  ST6: limitSessionsPerUser 0, limitSessions 0
  ST7: limitSessionsPerUser 0, limitSessions above 0
  ST8: limitSessionsPerUser above 0, limitSessions empty
  ST9: limitSessionsPerUser above 0, limitSessions 0
  ST10: limitSessionsPerUser above 0, limitSessions above 0
  ST2 --> writes limitSessionsPerUser = study.limitSessionsPerUser + 1; limitSessions = study.limitSessions + data.userIds.length: ST-3 Copy ?
  ST3 --> writes limitSessionsPerUser = study.limitSessionsPerUser + 1; limitSessions = study.limitSessions + data.userIds.length: ST-4 Copy ?
  ST4 --> writes limitSessionsPerUser = study.limitSessionsPerUser + 1; limitSessions = study.limitSessions + data.userIds.length: ST-5 Copy ?
  ST5 --> writes limitSessionsPerUser = study.limitSessionsPerUser + 1; limitSessions = study.limitSessions + data.userIds.length: ST-6 Copy ?
  ST6 --> writes limitSessionsPerUser = study.limitSessionsPerUser + 1; limitSessions = study.limitSessions + data.userIds.length: ST-7 Copy ?
  ST7 --> writes limitSessionsPerUser = study.limitSessionsPerUser + 1; limitSessions = study.limitSessions + data.userIds.length: ST-8 Copy ?
  ST8 --> writes limitSessionsPerUser = study.limitSessionsPerUser + 1; limitSessions = study.limitSessions + data.userIds.length: ST-9 Copy ?
  ST9 --> writes limitSessionsPerUser = study.limitSessionsPerUser + 1; limitSessions = study.limitSessions + data.userIds.length: ST-10 Copy ?
  ST10 --> writes limitSessionsPerUser = study.limitSessionsPerUser + 1; limitSessions = study.limitSessions + data.userIds.length: ST-11 Copy ?
```

| Arrow | Event | Input | From | If it goes through | Ask? |
|---|---|---|---|---|---|
| ST-1 | studySessionCopy | any input | ST0 (no row) | (no row to change) | **yes** |
| ST-2 | studySessionCopy | any input | ST1 (deleted) | (no row to change) | **yes** |
| ST-3 | studySessionCopy | any input | ST2 (limitSessionsPerUser empty, limitSessions empty) | writes limitSessionsPerUser = study.limitSessionsPerUser + 1; limitSessions = study.limitSessions + data.userIds.length | **yes** |
| ST-4 | studySessionCopy | any input | ST3 (limitSessionsPerUser empty, limitSessions 0) | writes limitSessionsPerUser = study.limitSessionsPerUser + 1; limitSessions = study.limitSessions + data.userIds.length | **yes** |
| ST-5 | studySessionCopy | any input | ST4 (limitSessionsPerUser empty, limitSessions above 0) | writes limitSessionsPerUser = study.limitSessionsPerUser + 1; limitSessions = study.limitSessions + data.userIds.length | **yes** |
| ST-6 | studySessionCopy | any input | ST5 (limitSessionsPerUser 0, limitSessions empty) | writes limitSessionsPerUser = study.limitSessionsPerUser + 1; limitSessions = study.limitSessions + data.userIds.length | **yes** |
| ST-7 | studySessionCopy | any input | ST6 (limitSessionsPerUser 0, limitSessions 0) | writes limitSessionsPerUser = study.limitSessionsPerUser + 1; limitSessions = study.limitSessions + data.userIds.length | **yes** |
| ST-8 | studySessionCopy | any input | ST7 (limitSessionsPerUser 0, limitSessions above 0) | writes limitSessionsPerUser = study.limitSessionsPerUser + 1; limitSessions = study.limitSessions + data.userIds.length | **yes** |
| ST-9 | studySessionCopy | any input | ST8 (limitSessionsPerUser above 0, limitSessions empty) | writes limitSessionsPerUser = study.limitSessionsPerUser + 1; limitSessions = study.limitSessions + data.userIds.length | **yes** |
| ST-10 | studySessionCopy | any input | ST9 (limitSessionsPerUser above 0, limitSessions 0) | writes limitSessionsPerUser = study.limitSessionsPerUser + 1; limitSessions = study.limitSessions + data.userIds.length | **yes** |
| ST-11 | studySessionCopy | any input | ST10 (limitSessionsPerUser above 0, limitSessions above 0) | writes limitSessionsPerUser = study.limitSessionsPerUser + 1; limitSessions = study.limitSessions + data.userIds.length | **yes** |

## Events that write nothing

studySessionSubscribe, studySessionUnsubscribe: no state machine. Ask about who may use them and about their inputs.

## Conditions (facts outside the situations)

D14: ask each one alone, then show the pairs as one checklist. All combinations only if the developer asks.

- **C2**: caller may write the study_session row (admin, its own user, owner of the parent row, or a right)
- **C4**: study.closed
- **C5**: caller may write the study row (admin, its own user, owner of the parent row, or a right)
- **C11**: study.enableEmailNotifications
- **C13**: user.email
- **C16**: caller is admin or is user study.userId

Pairs (15): C2+C4, C2+C5, C2+C11, C2+C13, C2+C16, C4+C5, C4+C11, C4+C13, C4+C16, C5+C11, C5+C13, C5+C16, C11+C13, C11+C16, C13+C16.

Also met while running (rows that might be missing, values used inside other steps). Ask once, as one batch: "should any of these be handled specially?"

- C1: the study_step row exists (looked up by query on study_step)
- C3: the study row exists (looked up by the study_session.studyId)
- C6: data.userIds is empty
- C7: the study_session row exists (looked up by data.studySession.id)
- C8: the study_session row exists (looked up by session.id)
- C9: session.start == null
- C10: the study row exists (looked up by study_session.studyId)
- C12: the user row exists (looked up by study.userId)
- C14: the study row exists (looked up by updatedSession.studyId)
- C15: the study row exists (looked up by data.studyId)

## Inputs to vary (category "What input")

- **studySessionSubscribe**: `studyId`: missing, 0, wrong type (text, list, object), an id that belongs to someone else
- **studySessionUnsubscribe**: `studyId`: missing, 0, wrong type (text, list, object), an id that belongs to someone else
- **studySessionStart**: `studySessionId`, `studyId`: missing, 0, wrong type (text, list, object), an id that belongs to someone else
- **studySessionFinish**: `studySessionId`: missing, 0, wrong type (text, list, object), an id that belongs to someone else
- **studySessionCopy**: `studySession`, `userIds`: missing, 0, wrong type (text, list, object), an id that belongs to someone else

## Other doors (other code that writes the same tables)

- `webserver/sockets/app.js:91`: this.models[data.table].updateById (any table, any field)
- `webserver/sockets/app.js:137`: this.models[data.table].add (any table, any field)
- `webserver/sockets/app.js:142`: this.models[data.table].updateById (any table, any field)
- `webserver/sockets/assignment.js:116`: study.add (<whole object>)
- `webserver/sockets/assignment.js:211`: study.updateById (limitSessions)
- `webserver/sockets/assignment.js:218`: study_session.add (studyId, userId)
- `webserver/sockets/study.js:166`: study.add (<whole object>)

## Missing situations

The parser only sees what the code tells apart. Ask once per machine: "Is there a situation this can be in that is not in the list?"
