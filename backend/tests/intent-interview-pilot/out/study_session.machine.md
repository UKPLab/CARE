# Parser output: `webserver/sockets/study_session.js`

Built by the parser on 2026-12-10, no AI. Structure only: situations, possible arrows, conditions, inputs. It does not say what the code allows.

## How it was made

- **Parsing**: espree (ESLint's parser). **Events**: calls to the registration function named in the config; the input is the handler's first parameter.
- **Following calls**: the Jelly call graph (Aarhus University), plus the app's model registry loaded for real (no database query) for lookups like `models["x"]`, including every model hook, also those added by plugins. Depth: 3 levels below the handler; deeper calls return unknown values.
- **Library calls**: Sequelize is described by a library model (what `findOne`, `create`, `update` and the hooks do in any Sequelize app). Other libraries return unknown values.
- **Which paths are possible**: symbolic execution of the real code; the Z3 solver checks every branch against the path so far (78582 checks in this run). Unknown values keep both branches open.
- **Facts (D14)**: database fields the feature's own code compares, other than the regions. Listed by field name only.
- **Regions (Rule B)**: one per database field the events write. **Situations**: the values the code tells apart in the code that ran (tests against null/undefined, 0, or truthiness).
- **State machine**: one per written model with a region of 2 or more situations; states are that model's region combinations, plus "no row" and "deleted" when the model's rows are looked up by the request or created. Each event is run in each state.
- **Normal flow (D15)**: the shortest chain of working arrows from "no row" through a create to a state where every region changed by an update is set. Marked **normal**, not asked.
- **The only app-specific input** is a small config file: the registration function's name, the registry module, and the access paths that point to the registry.

## Events

| No. | Event | Input | Writes |
|---|---|---|---|
| E1 | studySessionSubscribe | `data` (`data.studyId`) | nothing |
| E2 | studySessionUnsubscribe | `data` | nothing |
| E3 | studySessionStart | `data` (`data.studySessionId`, `data.studyId`) | study_session.start, study_session.studyId, study_session.userId, study_session.hash, study_session.studyStepId, study_session.numberSteps, study_session.studyStepIdMax |
| E4 | studySessionFinish | `data` (`data.studySessionId`) | study_session.end |
| E5 | studySessionCopy | `data` (`data.studySession`, `data.studySession.id`, `data.userIds`) | study_session.start, study_session.studyId, study_session.userId, study_session.hash, study_session.studyStepId, study_session.numberSteps, study_session.studyStepIdMax, study_session.end, study_session.parentStudySessionId, study.limitSessionsPerUser, study.limitSessions |

## Regions (Rule B)

| Region | Situations | Written by |
|---|---|---|
| `study_session.start` | empty, set | studySessionCopy, studySessionStart |
| `study_session.studyId` | (not told apart) | studySessionCopy, studySessionStart |
| `study_session.userId` | (not told apart) | studySessionCopy, studySessionStart |
| `study_session.hash` | (not told apart) | studySessionCopy, studySessionStart |
| `study_session.studyStepId` | (not told apart) | studySessionCopy, studySessionStart |
| `study_session.numberSteps` | (not told apart) | studySessionCopy, studySessionStart |
| `study_session.studyStepIdMax` | (not told apart) | studySessionCopy, studySessionStart |
| `study_session.end` | empty, set | studySessionCopy, studySessionFinish |
| `study_session.parentStudySessionId` | empty, set | studySessionCopy |
| `study.limitSessionsPerUser` | empty, set | studySessionCopy |
| `study.limitSessions` | empty, set | studySessionCopy |

Regions with one situation are written but never told apart by the code that ran, so they make no states.

## State machine: `study_session`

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
  SS0 --> SS0: E3@SS0 ?
  SS1 --> SS1: E3@SS1 ?
  SS2 --> SS2: E3@SS2 ?
  SS3 --> SS3: E3@SS3 ?
  SS4 --> SS4: E3@SS4 ?
  SS5 --> SS5: E3@SS5 ?
  SS6 --> SS6: E3@SS6 ?
  SS7 --> SS7: E3@SS7 ?
  SS8 --> SS8: E3@SS8 ?
  SS9 --> SS9: E3@SS9 ?
  [*] --> [*]: E3@any normal
  SS0 --> SS0: E4@SS0 ?
  SS1 --> SS1: E4@SS1 ?
  SS2 --> SS2: E4@SS2 ?
  SS3 --> SS3: E4@SS3 ?
  SS4 --> SS4: E4@SS4 ?
  SS5 --> SS5: E4@SS5 ?
  SS6 --> SS6: E4@SS6 normal
  SS7 --> SS7: E4@SS7 ?
  SS8 --> SS8: E4@SS8 ?
  SS9 --> SS9: E4@SS9 ?
  SS0 --> SS0: E5@SS0 ?
  SS1 --> SS1: E5@SS1 ?
  SS2 --> SS2: E5@SS2 ?
  SS3 --> SS3: E5@SS3 ?
  SS4 --> SS4: E5@SS4 ?
  SS5 --> SS5: E5@SS5 ?
  SS6 --> SS6: E5@SS6 ?
  SS7 --> SS7: E5@SS7 ?
  SS8 --> SS8: E5@SS8 ?
  SS9 --> SS9: E5@SS9 ?
```

| Cell | Event | Situation | If it goes through | Ask? |
|---|---|---|---|---|
| E3@SS0 | studySessionStart | SS0 (no row) | (no row to change) | **yes** |
| E3@SS1 | studySessionStart | SS1 (deleted) | (no row to change) | **yes** |
| E3@SS2 | studySessionStart | SS2 (start empty, end empty, parentStudySessionId empty) | writes start | **yes** |
| E3@SS3 | studySessionStart | SS3 (start empty, end empty, parentStudySessionId set) | writes start | **yes** |
| E3@SS4 | studySessionStart | SS4 (start empty, end set, parentStudySessionId empty) | writes start | **yes** |
| E3@SS5 | studySessionStart | SS5 (start empty, end set, parentStudySessionId set) | writes start | **yes** |
| E3@SS6 | studySessionStart | SS6 (start set, end empty, parentStudySessionId empty) | writes start | **yes** |
| E3@SS7 | studySessionStart | SS7 (start set, end empty, parentStudySessionId set) | writes start | **yes** |
| E3@SS8 | studySessionStart | SS8 (start set, end set, parentStudySessionId empty) | writes start | **yes** |
| E3@SS9 | studySessionStart | SS9 (start set, end set, parentStudySessionId set) | writes start | **yes** |
| E3@any | studySessionStart | any (creates a new row) | creates a row (sets start) | no, normal flow |
| E4@SS0 | studySessionFinish | SS0 (no row) | (no row to change) | **yes** |
| E4@SS1 | studySessionFinish | SS1 (deleted) | (no row to change) | **yes** |
| E4@SS2 | studySessionFinish | SS2 (start empty, end empty, parentStudySessionId empty) | writes end | **yes** |
| E4@SS3 | studySessionFinish | SS3 (start empty, end empty, parentStudySessionId set) | writes end | **yes** |
| E4@SS4 | studySessionFinish | SS4 (start empty, end set, parentStudySessionId empty) | writes end | **yes** |
| E4@SS5 | studySessionFinish | SS5 (start empty, end set, parentStudySessionId set) | writes end | **yes** |
| E4@SS6 | studySessionFinish | SS6 (start set, end empty, parentStudySessionId empty) | writes end | no, normal flow |
| E4@SS7 | studySessionFinish | SS7 (start set, end empty, parentStudySessionId set) | writes end | **yes** |
| E4@SS8 | studySessionFinish | SS8 (start set, end set, parentStudySessionId empty) | writes end | **yes** |
| E4@SS9 | studySessionFinish | SS9 (start set, end set, parentStudySessionId set) | writes end | **yes** |
| E5@SS0 | studySessionCopy | SS0 (no row) | changes nothing in this model | **yes** |
| E5@SS1 | studySessionCopy | SS1 (deleted) | changes nothing in this model | **yes** |
| E5@SS* | studySessionCopy | an existing row, any values | creates a row (sets parentStudySessionId, start, end) | **yes** |

## State machine: `study`

- ST0 (no row)
- ST1 (deleted)
- ST2 (limitSessionsPerUser empty, limitSessions empty)
- ST3 (limitSessionsPerUser empty, limitSessions set)
- ST4 (limitSessionsPerUser set, limitSessions empty)
- ST5 (limitSessionsPerUser set, limitSessions set)

```mermaid
stateDiagram-v2
  ST0: no row
  ST1: deleted
  ST2: limitSessionsPerUser empty, limitSessions empty
  ST3: limitSessionsPerUser empty, limitSessions set
  ST4: limitSessionsPerUser set, limitSessions empty
  ST5: limitSessionsPerUser set, limitSessions set
  ST0 --> ST0: E5@ST0 ?
  ST1 --> ST1: E5@ST1 ?
  ST2 --> ST2: E5@ST2 ?
  ST3 --> ST3: E5@ST3 ?
  ST4 --> ST4: E5@ST4 ?
  ST5 --> ST5: E5@ST5 ?
```

| Cell | Event | Situation | If it goes through | Ask? |
|---|---|---|---|---|
| E5@ST0 | studySessionCopy | ST0 (no row) | changes nothing in this model | **yes** |
| E5@ST1 | studySessionCopy | ST1 (deleted) | changes nothing in this model | **yes** |
| E5@ST2 | studySessionCopy | ST2 (limitSessionsPerUser empty, limitSessions empty) | writes limitSessionsPerUser; writes limitSessionsPerUser, limitSessions | **yes** |
| E5@ST3 | studySessionCopy | ST3 (limitSessionsPerUser empty, limitSessions set) | writes limitSessionsPerUser; writes limitSessionsPerUser, limitSessions | **yes** |
| E5@ST4 | studySessionCopy | ST4 (limitSessionsPerUser set, limitSessions empty) | writes limitSessionsPerUser; writes limitSessionsPerUser, limitSessions | **yes** |
| E5@ST5 | studySessionCopy | ST5 (limitSessionsPerUser set, limitSessions set) | writes limitSessionsPerUser; writes limitSessionsPerUser, limitSessions | **yes** |

## Events that write nothing

studySessionSubscribe, studySessionUnsubscribe: no state machine. Ask who may use them and about their input.

## Facts the feature checks (D14)

Database fields, other than the situations above, that the feature's own code compares. Ask each one alone, then the pairs as one checklist. All combinations only if the developer asks.

- **F1**: `study_session.studyStepId`
- **F2**: `study.closed`

Pairs (1): F1+F2.

## Inputs to vary (category "What input")

- **studySessionSubscribe**: `data` and its fields: missing, 0, wrong type (text, list, object), an id that belongs to someone else
- **studySessionUnsubscribe**: `data` and its fields: missing, 0, wrong type (text, list, object), an id that belongs to someone else
- **studySessionStart**: `data` and its fields: missing, 0, wrong type (text, list, object), an id that belongs to someone else
- **studySessionFinish**: `data` and its fields: missing, 0, wrong type (text, list, object), an id that belongs to someone else
- **studySessionCopy**: `data` and its fields: missing, 0, wrong type (text, list, object), an id that belongs to someone else

## Other doors (other code that writes the same models)

- `webserver/sockets/app.js`: this.models[data.table].updateById (any model, any field)
- `webserver/sockets/app.js`: this.models[data.table].add (any model, any field)
- `webserver/sockets/assignment.js`: study.add (same model)
- `webserver/sockets/assignment.js`: study.updateById (same model)
- `webserver/sockets/assignment.js`: study_session.add (same model)
- `webserver/sockets/study.js`: study.add (same model)
- `webserver/sockets/study.js`: study.updateById (same model)

## Missing situations

The parser only sees what the code tells apart. Ask once per machine: "Is there a situation this can be in that is not in the list?"
