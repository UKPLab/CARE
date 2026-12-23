Backend integration tests
=========================

For fast frontend, backend, and shared-module checks, see
:doc:`the shared testing workflow <../testing>`.

The legacy Jest suite includes authentication, socket, and database tests under
``backend/tests``. Run it from the repository root:

.. code-block:: bash

    make test

.. warning::

   This command recreates the test database and applies its migrations.
   Use ``make test``: running ``npm run test`` directly in ``backend/`` skips the
   reset, because ``ignore-scripts=true`` in ``.npmrc`` stops the ``pretest`` hook.

Tests run sequentially. Authentication and socket tests start server instances;
database-only tests use the database directly. Server instances must use different
ports.

The migrations remove the default admin, so ``make test`` runs with ``DEV_SKIP_WIZARD=true`` and the server creates the admin from ``ADMIN_EMAIL`` / ``ADMIN_PWD``.

Problem report coverage
-----------------------

Report backend tests follow the existing ``*.test.js`` convention and are
selected by ``make test``. Socket tests create and clean up their own user and
administrator fixtures instead of relying on the first-time setup wizard.
They exercise real database operations; UUID generation is substituted with
Node's random UUID generator, and the unrelated HTTP export router is isolated
from the socket suite to avoid unrelated ESM-loader requirements.

Frontend report tests also use ``*.test.js`` and run through the existing
``npm run test:unit`` command in ``frontend``. The backend's ``frontend.test.js``
adapter discovers all frontend ``.test.js`` and ``.test.mjs`` suites and runs them
with Node's native test runner, so ``make test`` includes them as well. They cover fixed snapshots,
consent changes, retries, cursor export under concurrent submissions and
CSV-to-ZIP attachment linkage. CI configuration and existing package scripts
are unchanged; a build/lint job does not itself execute these behavior suites.
