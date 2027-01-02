# State explorer

Draws the state diagram of a table by reading the code and running the real server. No AI and no
hand-drawn diagram. It shows what CARE does **today**, not what it should do. The developer answers
for each arrow whether it should exist, and CI then checks that the diagram stays as approved.

```
make test-states                                   # full run (about 30 min), writes results/<table>.{json,md,diagram.json}
make test-states SHARD=2/4                         # part 2 of 4 only (CI runs the 4 parts in parallel)
STATES_ONLY='^studySessionFinish( |$)' make test-states # one event (and its variants), to try it quickly
STATES_TABLES=recording make test-states           # any table, also one without its own recipe
node tests/integration/states/diagram.js study_session          # the report with the Mermaid diagram
node tests/integration/states/diagram.js study_session --json   # the arrows, for agents
node tests/integration/states/approve.js study_session answers.json --by "Name"   # save the answers
```

## How it works

1. **Candidates** (`lib/states.js`): every text column whose allowed values the model declares
   (`DataTypes.ENUM(...)` or `validate: {isIn: [...]}`, for example `recording.status`), with those values
   as its states, and every date or yes/no column of the table that some check reads
   (an `if`, `?:`, `while`, `switch`, comparison, `&&`/`||`/`!`, a `where` filter, or a key lookup such as
   `getAllByKey("deleted", ...)`), found in every socket event, the methods it reaches, model methods,
   MetaModel methods, model hooks, and helpers imported with `require`.
2. **Runs** (`lib/plan.js`, `explore.test.js`): for every candidate state and for "no row yet": **every
   socket event** and **every HTTP route** (read from `webserver/routes`), not only the ones the code reading links to the table, as every person in the scene
   (`seeds.js`: the row's owner, another student, the study owner as a teacher, an admin; fresh people
   for every event). A table without its own recipe gets one from the schema (`fromSchema` in `seeds.js`):
   the filler makes the row and its parents, the student owns it. CI and the nightly run explore the
   tables with their own recipe; any other table can be explored locally with `STATES_TABLES`. The generic writer `appDataUpdate` is also sent once per state column and value, once
   per column the table's hooks check (such as `studyStepId`), once to make a row, and once per state
   column and value of every table whose hooks write this table. Inputs are filled by fixed name rules
   (see `lib/plan.js`). Inputs are those the handler reads and those the frontend sends with the event
   (`lib/frontend.js` reads every `$socket.emit("event", {...})` in `frontend/src`). Every input without
   a rule is probed with the values the frontend sends with it and with each value the code compares it with
   (`data.mode === "reopen"`, `switch`, `[...].includes(...)`, also written as `data?.x`) and with `true`.
3. **What is recorded** (`lib/observe.js`): the row before and after (every column, JSON too), new rows,
   other rows changed or removed, and every other table with rows made, changed or removed. Changes are
   taken from a log that database triggers fill (test database only), so raw SQL and tables without
   `updatedAt` are seen too. Ids in new or changed rows are named by what they point at ("userId=student",
   "studyId=the study", "another row"), so a row given to the wrong person is a different arrow. Reads
   are plain SQL, around the model cache. The login-session table `Sessions` is not watched: the session
   store writes it at random moments.
   **Scene rows**: documents, submissions, annotations, comments, tags, templates, recordings and more are
   made for the runs whose inputs need them (`lib/filler.js`: from the database schema alone; a NOT NULL
   column gets a simple value, a `<table>Id` column points at that table's scene row, and an empty
   `<table>Id` of a scene row is linked to the new row, e.g. the study step to the new document).
   **Scene variants**: for every event whose code checks a state column of a parent row (study closed,
   study deleted), the runs are repeated with that parent in that state.
4. **States** (rule decided 1 Jan 2027): a candidate becomes a state column only if something changes it
   after the row was made, seen in the code or seen when the server ran (writes by the generic writer do
   not count). Every other column is listed in the report with its reason.
5. **Diagram** (`lib/diagram.js`): an arrow for every run that changed anything, including refused runs
   ("REFUSED BUT CHANGED") and crashes with every input filled, and for successful runs of an event about
   the explored row that changed nothing ("answers, no change": who may read it). The arrow says what happened (state,
   other columns, other rows, other tables) and who can do it. An arrow that happens the same way from
   every state is drawn once, from "(every state)".
   Reads are arrows too: when the reply, or a message the server pushes to any of the four people,
   carries a scene row or a person's user row, the arrow says so ("shows the study", "sends: admin gets
   study_sessionRefresh: the study_session"). A refused run that still showed a row is "REFUSED BUT
   SHOWED". So who may see what is approved like who may change what.

**Optional inputs.** Inputs filled by a name rule may be optional: an event can do something else without
them (`recorderDelete` with `traceIds` deletes those traces, without them the whole recording). Every event
is also sent once with each of them left out ("(without traceIds)").

**Memory.** Some state lives only in the server's memory (for example running recordings). The explorer
runs the server in its own process, so it looks at the server object directly: every field
(`server.activeRecordings`, `server.cache`, ...) is described before and after every run (keys, texts,
sizes; numbers and class objects are left out), and a changed field is part of the arrow
("server.activeRecordings changed"). Fields that change by themselves are dropped and listed. Also, read events of
the socket files that write the table, with no inputs and no writes (for `recording`:
`recordingGetOnlineSessions`, `recordingGetPerfHealth`, `recordingGetPerfStats`), are asked by an extra
admin before and after every run. If the answer changed, the arrow says "changes memory (... answers
differently)". A read event whose answer changes by itself (clocks, timers) is dropped and listed.

## What makes the run fail

- The server changed something the code reading did not predict: a column, a new row, a removed row,
  other rows of the table (for an event the code reading did not link to the table), or removed other
  rows. Then the code reading must be taught.
- `approved/<table>.json` exists and the diagram differs: a new arrow, an approved arrow that is gone, a
  person who gained or lost an arrow, or changed state columns. Someone must answer the new arrows with
  `approve.js`. Arrows answered "should not exist" or "not sure" are open rows: counted, not failing.
- `approved/<table>.json` exists and a refusal changed: a person is no longer refused, or refused for
  another reason (for example "not allowed" became "not found" because a check was removed). Refusals are
  saved without questions; after checking the report, save them again with
  `approve.js ... --accept-refusals <event>`.
- Until `approved/<table>.json` exists, only the first point fails (shadow mode).

The first approval of a table needs a full run (`approve.js` refuses a part). Approved files keep only
keys of events and labels (HMAC), never event names.

`approve.js` keeps earlier answers, saves arrows nobody answered yet as "not sure", and re-saves the
refusals only of the events that were answered. After a part of the run (`STATES_ONLY`, `SHARD`) it
replaces only the arrows of the events that ran, and keeps the approved state columns.

## Public repository

The whole diagram can be made by anyone from the public code, so only one thing is secret: which arrows
the maintainers think should not exist. Therefore:
- `results/` is git-ignored and never uploaded by CI.
- `approved/<table>.json` holds only ids and answers. The ids are HMAC-SHA256 with the secret
  `STATES_KEY` (a GitHub Actions secret), so they cannot be recomputed from the public code.
  `approve.js` refuses to save without the key, except with `--local` for a file that is never committed.
- CI logs print only ids, never the person or the state.
- Recommended: a CODEOWNERS rule so that only maintainers can approve changes to `approved/`.

A part (SHARD or STATES_ONLY) checks only the arrows and refusals of its own events. Whether the state
columns changed is checked only by a full run: locally before a pull request, and every night.

## Setting up the approval check (maintainers, once)

1. Make a key: `openssl rand -hex 32`. Keep it in the team's password manager.
2. Add it as the GitHub Actions secret `STATES_KEY` (Settings, Secrets and variables, Actions).
3. Give it to the people who may approve diagrams. They run `approve.js` with `STATES_KEY` set.
4. Add a CODEOWNERS line so that only maintainers can approve changes to the answers:
   `/backend/tests/integration/states/approved/ @<maintainer-handle>`, and turn on "Require review from
   Code Owners" for `dev`.

Pull requests from forks get no secrets. There the approval check is skipped with a notice (the
nightly run, which has the secret, still checks it); the check for unpredicted writes still runs.

## What the report lists (nothing is left out silently)

- Events that were not run, with the reason (the scene has no row their inputs need, no rule for a value).
- Inputs left out of each event, and events where no input was found.
- Crashes where the explorer left inputs out (not in the diagram, may be the explorer's fault).
- Places the code reading could not follow: the depth limit (12; 20 finds the same), write-like
  calls on objects whose table is not known, tables chosen at runtime, socket names that are not plain
  strings, and writes through objects.

## Limits

- CI explores only tables with their own recipe in `seeds.js` (now: `study_session`). Other tables are
  explored locally with a recipe from the schema, which knows no rules about parents (one plain row each).
- Text and number columns: their states are the declared values, or what the code compares them with
  (texts, numbers, and named model constants shown by name, for example `document.type` DOC_TYPE_PDF,
  DOC_TYPE_HTML, DOC_TYPE_MODAL), plus "(other value)" and "empty". Ids are never states.
- Memory kept outside the server object, in a variable of a module, is not watched. The code reading lists
  every such variable that the code changes in the report (in CARE today: `loopDelay` in `recorder.js`, the
  perf monitor's timer).
- Memory that only an earlier event sets up (for example stopping a recording that `recorderStart`
  started) is not reached: each run starts from the scene, not from another event's result.
- HTTP routes (`lib/routes.js`) are sent with a fresh login per run, with no code-reading prediction:
  any change they make to the explored table fails as "not predicted", changes elsewhere are arrows.
  Background jobs on a long timer, and checks in the frontend or in services, are not read or run.
- Scene rows made by the filler are plain: one row per table, simple values. Code that needs richer
  data (a document with content, several steps) is reached less deeply. Events that still cannot be
  filled are listed.
- Inputs without a name rule are probed only with the values the code compares them with, the values
  the frontend sends, and `true`. Values the frontend computes at runtime are not known.
- Values are abstract: a date is `empty` or `set`, so a rewrite of a set date shows as "rewrites start".
- Seeds write rows without hooks, so the rows can be in states the interface would not make.
- Global data changed by one event (settings) can affect later events; such events show "touches setting".
- Writes later than 25 ms after the reply are caught once per event: after its last run the explorer waits
  until the change log is quiet for 300 ms (at most 3 s) and makes them one arrow "writes later than the
  reply". Which person or state caused them is not known then. Jobs on a long timer (minutes) are not reached.
- It takes about 45 minutes for `study_session` (about 35,000 runs, plus pairs); each of the 4 CI parts about 11.
