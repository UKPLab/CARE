# intent-interview pilot (study_session.js)

Ita's tools. Dennis gets the three numbered files in dennis/.

    npm install
    B=~/CARE/backend
    node scripts/analyze.mjs $B study_session.js --fingerprints   # once, after reading the base-method contracts
    node scripts/analyze.mjs $B study_session.js                  # Phases 1-3: interpreter, Rule B, machines, Oracle A data
    node scripts/render.mjs out/study_session.analysis.json       # -> out/study_session.machine.md, out/study_session.oracle-a.md
    node scripts/paths.mjs $B/webserver/sockets/study_session.js > out/paths.json
    node scripts/crosscheck.mjs out/paths.json out/study_session.analysis.json   # every ESLint path reached?

scripts/
  interp.mjs      symbolic interpreter; follows this.method, this.models["t"].m, sequelize.models, statics, hooks (depth 2)
  contracts.mjs   contracts for base methods only (Socket.js, MetaModel.js), with fingerprints in contracts.fingerprints.json
  analyze.mjs     events, inputs, Rule B regions, one state machine per written table, outcomes, happy path, conditions, other doors
  render.mjs      machine.md (interview, no outcomes) and oracle-a.md (what the code does)
  paths.mjs       ESLint code path API path finder (used for the cross-check)
  crosscheck.mjs  soundness check: interpreter runs vs ESLint paths
A STALE contract means its source changed: re-read it, then run with --fingerprints.
