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
   * - Shared modules
     - ``utils/modules/<module>/tests/``
     - ``*.test.js``

Matching files are discovered recursively; no filename needs to be added to the
test command.

Reports (optional)
------------------

.. code-block:: bash

    npm run test:unit:ci --prefix frontend
    npm run test:unit:ci --prefix backend

These rerun the same tests and save results and coverage under
``frontend/coverage/unit/`` and ``backend/coverage/unit/``. Keep generated reports
out of commits. CI uploads available reports as ``unit-test-reports``.

Cautions and limitations
------------------------

- Use ``make test-unit`` with a hyphen. ``make test`` recreates the test database;
  see :doc:`backend/testing`.
- Database/RPC integration and real-browser behavior require separate checks.
- Frontend tests use Node's runner. Vite aliases, TypeScript, and ``.vue`` imports
  are not transformed automatically; follow the existing component-test setup.
- Coverage records execution, not assertion quality. Current frontend percentages
  include test files and lack reliable ``.vue`` line coverage; they do not measure
  the entire frontend.

Behaviour checks for socket files
---------------------------------

Behaviour checks answer one question: does a socket file do what we want, in every
situation? A script runs each action in each situation on the test database and
compares the rows before and after. A developer says what *should* happen. Each answer
becomes a test. The checks need PostgreSQL and **reset the test database**, so they are
not part of ``make test-unit``.

.. code-block:: bash

   make behaviour-ask MAP=study_session                 # answer the open questions
   make behaviour-ask MAP=study_session ARGS=--unsure   # only the "not sure" answers
   make behaviour-ask MAP=study_session ARGS=--second   # a second person answers the risky questions
   make behaviour-test                                  # run the saved answers as tests

Rules for the interview:

- Answer what CARE *should* do. Do not read the code first. The real behaviour is shown
  after each batch.
- "Not sure" is a good answer. It becomes a visible ``todo``, not a failure.
- Answers are saved after each batch in ``backend/tests/behaviour/answers/``. Commit them
  with the code. If a rule changes, change the answer in the same pull request. Exception:
  if an access rule fails, report it to the maintainer first, because this repository is public.
- If CARE does the opposite of a rule, the test fails until the code or the rule changes.
- An answer belongs to the wording of its question. If the wording changes, the question is
  open again. If the answer is still right, keep it with ``ARGS="--keep <question>"``.
- A good run ends with ``fail 0`` and ``cancelled 0``. Without a database, all checks are
  cancelled.

To add a socket file, run ``npm run behaviour:scan -- <file>`` in ``backend/``. It lists the
events, the tables, and every other place in the backend that writes to the same tables.
Then add one map in ``backend/tests/behaviour/maps/``. A map lists the situations, the
actions and the questions. Test data comes from ``lib/world.js``. The carexllm skill
``care-intent-interview`` guides an agent through these steps and asks the questions in the
chat.

The check stops when the map forgets something: a situation without a question, an event, or
another place that writes to the same tables. Each place needs an action that names it in
``via``, or a reason in ``skip``.

Limits: a map only finds problems in situations that it lists. The search for other writers
reads the code as text and does not find raw SQL. The interview prints
database fields that the code uses and the map does not vary. Use
``npm run behaviour:coverage`` to find code that never ran.
