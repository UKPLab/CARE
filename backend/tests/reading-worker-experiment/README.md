# Reliable code-reading worker — experiment

Written **before** the real runs (30 Nov 2026). Change it only on purpose, and log what changed and why.

## Question

Can a small local AI model describe the `if` conditions in CARE socket handlers
**the same way every time** (consistency) and **correctly** (accuracy)
— in its **own words**, without a fixed list of labels?

## Two conditions

| Condition | Prompt | The model answers | Role |
|---|---|---|---|
| **Open** (main) | `v2-open` | its own 2–4 word name for the check + one sentence explaining it | the real question |
| **Fixed** (baseline) | `v1` | one label from a fixed list of 10 | for comparison: how much consistency is lost when the model is free |

## Hypothesis

A small model at temperature 0, given one item at a time, gives the same answer on every run.
With a fixed list this should be near 100%. In its own words, the exact text may vary,
but the **meaning** should stay the same. The open question is how much accuracy small models lose.

## What is measured

| Metric | Definition | Conditions |
|---|---|---|
| Exact consistency | share of items whose answer text is identical in all runs | both |
| Normalised consistency | same, after lowercasing and removing punctuation | both |
| Meaning consistency | share of items whose answers are all similar ≥ **0.90** (cosine similarity, embedding model `text-embedding-nomic-embed-text-v1.5`) | open |
| Agreement rate | share of all answers equal to their item's most common answer | both |
| Accuracy | fixed: model label = your blind label · open: you mark the model's answer right or wrong next to your blind description | both |

## Decided in advance

- 10 runs per item, model and condition. Temperature 0, seed 42, 5 lines of context.
- Models: qwen2.5-coder 0.5B, 1.5B, 3B, 7B — all MLX, 4bit, Instruct. Only the size changes.
- Meaning threshold: 0.90. Changing it later counts as a change and gets logged.
- **Accuracy target: 95% on the test rows.** The smallest model that reaches it wins.
- `template.js` is split into **tune** rows (prompts may be improved on them) and **test** rows (scored once, at the end).

## Rules

1. **Frozen inputs.** The model only ever sees the copies in `inputs/`, never the live CARE repo.
   `inputs/source.json` records the CARE commit and git blob of each copy.
2. **Blind labels.** For an input file, you write your hand labels **before any model run on that file**:
   a **Label** (from the fixed list, for the baseline) and a **Description** (your own words, for the open condition).
   `study_session.js` broke this rule (its model output was seen first), so it is used for **consistency only**.
3. **Every run is kept.** `run.js` writes a new folder under `runs/` with `answers.jsonl` and `setup.json`
   (model, quantization, LM Studio version, prompt and mode, prompt hash, input hash, machine). Runs are never edited or deleted.
4. **Fresh model per run.** Before each real run: eject and reload the model in LM Studio.
5. **Prompt changes = new prompt version.** Never edit a prompt file; copy it to a new version.

## Folder

```
config.json            settings for every run
prompts/v2-open.json   open condition (main)
prompts/v1.json        fixed-label condition (baseline)
inputs/                frozen socket files + item lists + source.json
labels/                your blind hand labels as CSV (exported from the sheet)
runs/                  one folder per run: answers.jsonl + setup.json (+ review.csv)
tools/                 socket-conveyor.js (makes the item lists, no AI)
run.js                 runs the model only
report.js              computes the numbers from a saved run only
old/                   the first smoke test files (before this setup existed)
```

## How to run

1. LM Studio: server on, model loaded (eject + reload first). The embedding model must be available for meaning consistency.
2. Open condition: `node run.js --input study_session`
3. Baseline: `node run.js --input study_session --prompt v1`
4. `node report.js runs/<folder it printed>`
5. Accuracy, open: `node report.js runs/<folder> --labels labels/template.csv` writes `review.csv`; mark each row y/n; then `node report.js runs/<folder> --review runs/<folder>/review.csv`
6. Accuracy, baseline: `node report.js runs/<folder> --labels labels/template.csv`

Other models: add `--model qwen2.5-coder-0.5b-instruct-mlx`. Shuffled order (seeded, repeatable): add `--shuffle`.

## Log

| Date | What | Result |
|---|---|---|
| 30 Nov 2026 | Smoke test (old setup, see `old/`): 3B, fixed labels, study_session, 10 runs, run twice in separate sessions | 11/11 items fully consistent in both sessions, identical labels. Some labels look wrong (lines 58, 65) |
| 30 Nov 2026 | Design change before any real run: open condition (own words) made the main experiment, fixed labels kept as baseline | — |
| 30 Nov 2026 | Open condition (v2-open), 3B, study_session, 10 runs (`runs/20261130-175827_…_v2-open`) | 11/11 identical in all runs (exact, normalised, meaning all 100%). Answers are vague in places: "id check" for a not-found check (L188), "email check" for a branch that sends an email (L65) |
| 30 Nov 2026 | Labelling started on template.js tune rows | Labels are Ita's choices **with Claude's help**: Claude explains each line in plain words and checked the first 5 picks against the label definitions. Read accuracy as "model vs Ita + Claude", not "model vs an independent human". A CARE developer should label a sample later for a second opinion |
