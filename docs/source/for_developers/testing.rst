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
situation? You say what *should* happen. A script runs every situation on the test database
and compares. Each answer becomes a test.

**You need two commands** (they need PostgreSQL and **reset the test database**):

.. code-block:: bash

   make behaviour-ask MAP=study_session    # answer the questions, "q" saves and stops
   make behaviour-test                     # run all saved answers as tests

- The first questions are about private data and other people. You can stop after them.
- Answer with ``y``, ``n`` or ``?``. "Not sure" is a good answer. For a question with parts,
  ``n b=y`` means no for all parts except b.
- Do not read the code first. After each batch you see what CARE really does. If CARE makes a
  change that you allowed, the script asks if the change is correct.
- A second person answers the questions about private data too:
  ``make behaviour-ask MAP=study_session ARGS=--second``. Until both agree, the rule does not count.
- A good run of ``behaviour-test`` ends with ``fail 0`` and ``cancelled 0``. Everything that nobody
  decided is a ``todo``.
- Answers are saved in ``backend/tests/behaviour/answers/``. Commit them with the code. Exception:
  if an access rule fails, report it to the maintainer first, because this repository is public.

Add a socket file
^^^^^^^^^^^^^^^^^

The carexllm skill ``care-intent-interview`` guides an agent through this and asks the questions
in the chat. By hand: run ``npm run behaviour:scan -- <file>`` in ``backend/``, then write a map in
``backend/tests/behaviour/maps/``. A map lists the situations, the actions, and the questions.

``make behaviour-ask MAP=<file> ARGS=--missing`` lists what the map forgot: events that were never
sent, tables that were never written, code that never ran, and conditions in the code that never
had one of their answers or never met. Each line needs a situation, or a reason in ``notTried``. A
second person checks the reasons with ``ARGS=--reasons``.

What a test compares
^^^^^^^^^^^^^^^^^^^^

- every changed value in every table, also up to 250 ms after the reply, and e-mails (they are not sent)
- the reply: refused with a message of CARE, an unexpected error, or no answer
- the same rule for each way to do an action, for example the general message of ``sockets/app.js``

Limits
^^^^^^

- Files, other services (PDF, NLP, and the answers of Moodle), data in memory, and two actions at the same moment are
  not checked. ``behaviour:scan`` says when a file does not fit.
- The script finds forgotten pairs of conditions inside one function. It does not find pairs that
  are split over two functions, or every group of three.
- It cannot know a rule that is neither in the code, nor in the settings, nor in the map.
- The search for other writers reads the code as text. It does not find raw SQL outside the models.
