# intent-interview parser v2 (generic)

No app knowledge in the code. The only app input is care.config.json.

Tools used: espree (ESLint's parser), ESLint code path analysis (cross-check), Jelly call graph
(@cs-au-dk/jelly, one local patch: skip constructing Blob/File with proxy args, Node 22 aborts there),
Z3 (z3-solver), plus a Sequelize library model (engine/sequelize.mjs).

    npm install                       # @cs-au-dk/jelly z3-solver eslint espree
    # 1. call graph (needs the app's node_modules installed)
    node node_modules/@cs-au-dk/jelly/lib/main.js --approx-only hints.json --include-packages CAREBackend --ignore-unresolved -b care/backend care/backend/db/index.js
    node node_modules/@cs-au-dk/jelly/lib/main.js --approx-load hints.json --include-packages CAREBackend --ignore-unresolved -b care/backend -j cg.json care/backend/webserver/sockets care/backend/db/models care/backend/db/index.js care/backend/webserver/Socket.js care/backend/db/MetaModel.js
    # 2. model registry, loaded for real (no database query)
    node engine/registry-dump.cjs care/backend db/index.js models > registry.json
    # 3. analysis (about 30–50 min for study_session.js), output, cross-check
    node --expose-gc --max-old-space-size=6000 analyze.mjs care.config.json study_session.js
    node render.mjs out/study_session.analysis.json
    node engine/paths.mjs care.config.json care/backend/webserver/sockets/study_session.js > out/paths.json
    node crosscheck.mjs care.config.json out/paths.json out/study_session.analysis.json > out/crosscheck.txt

Analyzed commit: 57fab8ee (origin/dev as of 2026-11-30).
