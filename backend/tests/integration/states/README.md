# State explorer

Draws the state diagram of a table by reading the code and then running the real server. No AI, no
hand-drawn diagram. It shows what CARE does **today**, not what it should do: the developer answers for
each arrow whether it should exist.

## How it works

1. **States** (`lib/states.js`). A column is a state only if (a) something changes it after the row was
   made and (b) some check reads it (an `if`, a `?:` or a `where`). Only date and yes/no columns are
   looked at. Dates have the values `empty`/`set`, yes/no columns `no`/`yes`. Every other column is listed
   as dropped, with the reason.
2. **Events** (`lib/code.js`). Every socket event whose code can write the table: the handler, methods of
   the same file, model methods, and model hooks (depth 4). The generic writer `appDataUpdate` (table
   chosen at runtime) is listed once per state column and value, and once per parent table whose hooks
   write this table. Side effects of `MetaModel.updateById` (for example `deleted` also sets `deletedAt`)
   are read from its code.
3. **Plan** (`lib/plan.js`). Every state × every event × every person in the scene. Inputs are filled by
   fixed name rules (see the file). An event whose inputs need a row the scene does not have is not run
   and is listed.
4. **Run** (`explore.test.js`). For each run: make the row in that state (`seeds.js`), send the event,
   read the row again. Writes `results/<table>.json`.
5. **Diagram** (`diagram.js`). Mermaid diagram and one arrow per from, to, event. `--json` for agents.

## Checks

- The run fails if the server changed a column that the code reading did not predict (the code reading
  missed a write).
- `tests/unit/stateExplorer.test.js`: small example files with known answers, and same output twice.

## Limits

- Only tables with a recipe in `seeds.js` are explored (now: `study_session`).
- Events whose inputs need rows the scene does not have are not run (listed in the results).
- Checks in HTTP routes (not socket files) are not read, so a column checked only there is dropped.
- People in the scene are fixed per table (for `study_session`: the student and the study owner).
- `results/` can show who may do what. CARE is public: do not commit results with an arrow that the
  developer marked "should not exist" about access. Tell the maintainer first.
