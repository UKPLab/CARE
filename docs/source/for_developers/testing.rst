Testing
=======

Run the fast frontend, backend, and shared-module checks from the repository root:

.. code-block:: bash

    make test-unit

This includes frontend unit/component tests, backend unit tests, and the
``editor-delta-conversion``, ``assessment-score``, and ``placeholder-tokens`` modules.
Run before and after changes. For a bug fix, confirm a reproducing test fails
before the fix and passes afterward. Review expected results and commit tests
with the code.

Add tests
---------

.. list-table::
   :header-rows: 1

   * - Tests
     - Folder
     - File names
   * - Frontend logic
     - ``frontend/tests/unit/``
     - ``*.test.js``
   * - Frontend components
     - ``frontend/tests/component/``
     - ``*.test.js``
   * - Backend units
     - ``backend/tests/unit/``
     - ``*.test.js`` or ``*.spec.js``
   * - Backend sockets
     - ``backend/tests/integration/sockets/``
     - ``<socket file>.<action>.test.js``
   * - Shared modules
     - ``utils/modules/<module>/tests/``
     - ``*.test.js``

Matching files are discovered recursively; no filename needs to be added to the
test command.

Socket integration tests
------------------------

These tests start the real server, log in real users, send the event with a real
socket.io client, and compare the database before and after. Postgres must be
running (``make docker``). Run them from the repository root:

.. code-block:: bash

    make test-integration

.. warning::

   This command recreates the test database (``POSTGRES_TESTDB``). The development
   database is not touched.

Each event has one table that says who does what, in which situation, and whether
it should work:

.. code-block:: javascript

    test.each([
        // who             session     study     should
        ["student",       "running",  "open",   "allowed"],
        ["student",       "running",  "closed", "refused"],
        ["other student", "running",  "open",   "refused"],
    ])("%s, %s session, %s study: %s", async (who, session, study, should) => { ... });

To add a test, copy ``study_session.finish.test.js``:

1. Write the table first, from the issue and the product rules, not from the code.
   A developer who knows the feature approves it.
2. Start with a row that is allowed. Every refused row differs from an allowed row
   in one thing only. Otherwise it may be refused for another reason.
3. Check the reply and the database. If the event is refused, nothing may change.
4. Write situations that are not decided yet as ``test.todo``.
5. If a row fails, decide first whether the code or the row is wrong. Do not change
   the row only to make the test pass.

``helpers/care.js`` starts the server and logs users in. ``helpers/studies.js``
creates studies and sessions. Add helpers for other data next to them. External
services (NLP and RPC) are not started.

Server output is hidden. To see it, run in ``backend/`` with the variables of
``.env``: ``npm run test:integration -- --silent=false``.

State explorer
--------------

The state explorer draws the state diagram of a table by running every socket event
and HTTP route in every state of a row, as four people (the owner, another student,
the study owner, an admin). It shows what CARE does today, not what it should do.

.. code-block:: bash

    make test-states                                  # full run, about 35 minutes
    make test-states SHARD=2/4                        # one of the 4 parts that CI runs
    STATES_TABLES=recording make test-states          # any other table, locally
    STATES_ONLY='^recorderImport( |$)' make test-states   # one event, to try it quickly

Results are written to ``backend/tests/integration/states/results/`` (git-ignored:
they show who may do what, and the repository is public). Developers answer each
arrow with ``approve.js``, which needs the secret ``STATES_KEY``; CI then fails when
the diagram changes without a new approval. The first approval of a table needs a
full run. Details: ``backend/tests/integration/states/README.md``.

Reports (optional)
------------------

.. code-block:: bash

    npm run test:unit:ci --prefix frontend
    npm run test:unit:ci --prefix backend

These rerun the same tests and save results and coverage under
``frontend/coverage/unit/`` and ``backend/coverage/unit/``. Keep generated reports
out of commits. CI uploads available reports as ``unit-test-reports`` and, for the
socket integration tests, ``integration-test-reports``.

Cautions and limitations
------------------------

- Use ``make test-unit`` with a hyphen. ``make test`` recreates the test database;
  see :doc:`backend/testing`.
- RPC integration and real-browser behavior require separate checks.
- Frontend tests use Node's runner. Vite aliases, TypeScript, and ``.vue`` imports
  are not transformed automatically; follow the existing component-test setup.
- Coverage records execution, not assertion quality. Current frontend percentages
  include test files and lack reliable ``.vue`` line coverage; they do not measure
  the entire frontend.
