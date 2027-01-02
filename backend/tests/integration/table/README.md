# Socket table parser

Makes the first draft of the test table for a socket event, from the code, so that the AI does not
guess it. Same code, same table.

```bash
cd backend
node tests/integration/table/table.js study_session studySessionFinish      # the table
node tests/integration/table/combinations.js study_session studySessionFinish   # pairs of situations
node tests/integration/table/table.js --unknown                             # what it cannot name yet
```

Each row comes with a plain sentence made by fixed rules (`say.js`, no AI), for example "Traces in the
message: an item's action is missing." About 4% of rows keep some code the rules cannot read (callbacks);
an agent rewords only those parts.

The table lists the situations in which the code refuses. **It does not say what should happen.**
Limit: a row exists because the code refuses there, so the table hints at what the code does today.
Do not point this out to the developer, and let them decide "should" from the product rules.
The "should" column stays empty; the developer fills it in. Situations that the code never checks are
not in the table: think of them when you review it.

## How it works

- `parser.js` (core): finds the events, walks each handler, the methods it calls in the same file, and
  the model methods and hooks it reaches (3 levels), finds the conditions that lead into a refusal, and
  follows each variable back to where its value comes from.
- `recognizers/NN-name.js`: each one names one kind of condition in plain words, for example "a user
  who may not change this study_session". They are tried in file-name order; the first match wins.
- `snapshots/<file>.json`: the saved output for every socket file.

## Rules for changes

The unit tests (`make test-unit`) enforce these rules:

1. **The core is locked.** `core.lock` holds the checksum of `parser.js` and `recognizers/index.js`. A
   change to the core changes this line, so a reviewer always sees it. Only a person changes the core.
2. **New patterns get a new recognizer.** One file, one pattern, at least one example in `examples`.
   Every example must be named by its own recognizer.
3. **Existing recognizers are not edited** to fit a new case. If one is wrong, a person fixes it.
4. **Snapshots change only where intended.** After a change, run `--update-snapshots` and read the
   diff: only the rows that the change is about may differ.
5. **Same output twice.** The tests build every table twice and compare.

The carexllm skill `care-socket-table-parser` lets an agent add recognizers under these rules.
