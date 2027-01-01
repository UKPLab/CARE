# State explorer

Draws the state diagram of a table by reading the code and running the real server. No AI and no
hand-drawn diagram. It shows what CARE does **today**, not what it should do. The developer answers
for each arrow whether it should exist, and CI then checks that the diagram stays as approved.

```
make test-states                                   # runs it, writes results/<table>.{json,md,diagram.json}
node tests/integration/states/diagram.js study_session          # the report with the Mermaid diagram
node tests/integration/states/diagram.js study_session --json   # the arrows, for agents
node tests/integration/states/approve.js study_session answers.json --by "Name"   # save the answers
```

## How it works

1. **Candidates** (`lib/states.js`): every date or yes/no column of the table that some check reads
   (an `if`, `?:`, `while`, `switch`, comparison, `&&`/`||`/`!`, a `where` filter, or a key lookup such as
   `getAllByKey("deleted", ...)`), found in every socket event, the methods it reaches, model methods,
   MetaModel methods, model hooks, and helpers imported with `require`.
2. **Runs** (`lib/plan.js`, `explore.test.js`): for every candidate state and for "no row yet": **every
   socket event**, not only the ones the code reading links to the table, as every person in the scene
   (`seeds.js`: the row's owner, another student, the study owner, an admin). The generic writer
   `appDataUpdate` is also sent once per state column and value, once per column the table's hooks check
   (such as `studyStepId`), once to make a row, and once per state column and value of every table whose
   hooks write this table. Inputs are filled by fixed name rules (see `lib/plan.js`).
3. **States** (rule decided 1 Jan 2027): a candidate becomes a state column only if something changes it
   after the row was made, seen in the code or seen when the server ran (writes by the generic writer do
   not count). Every other column is listed in the report with its reason.
4. **Diagram** (`lib/diagram.js`): one arrow per from, to, event, kind and set of people. Arrow ids are
   hashes, so an id does not change when other arrows change.

## What makes the run fail

- The server changed something the code reading did not predict: a column, a new row, a removed row, or
  other rows of the table for an event the code reading did not link to the table. Then the code reading
  must be taught (`care-socket-table-parser` skill rules apply).
- `approved/<table>.json` exists and the diagram differs: a new arrow, an approved arrow that is gone, a
  person who gained or lost an arrow, or changed state columns. Someone must answer the new arrows.
  Arrows answered "should not exist" are open rows for the code owner: they are saved as a hash only and
  do not fail the run.

## What the report lists (nothing is left out silently)

- Events that were not run, with the reason (the scene has no row their inputs need, no rule for a value).
- Inputs left out of each run, and events where no input was found.
- Crashes and timeouts, split into "every input filled" and "the explorer left inputs out or found none".
- Runs that were refused but still changed something.
- Places the code reading could not follow: the depth limit (12; 20 finds the same), and write-like calls
  on objects whose table is not known.

## Limits

- Only tables with a recipe in `seeds.js` are explored (now: `study_session`).
- Only socket events are sent. HTTP routes, background jobs, and checks in the frontend or in services
  are not read or run.
- The scene is fixed per table: rows other than those in the recipe (documents, submissions, templates)
  do not exist, so events that need them are not run (they are listed).
- Values are abstract: a date is `empty` or `set`, so a rewrite of a set date shows as "rewrites start".
- Seeds write rows without hooks, so the rows can be in states the interface would not make.
- `results/` shows who may do what. CARE is public: do not commit `results/` or the words of an arrow
  answered "should not exist". Tell the maintainer first.
