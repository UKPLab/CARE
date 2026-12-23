REST API reference (OpenAPI)
============================

Every route under ``/rest/v1`` is described in one OpenAPI 3.0.3 document. The
prose guide to the REST API (keys, rights, errors, rate limits) is
:doc:`rest_api`; this page is the route reference generated from the same
document that CARE serves.

Where it is shown
-----------------

* **Swagger UI** at ``/rest/docs`` on every CARE server, open without login.
  The API keys page links to it ("API documentation"). Press **Authorize**,
  paste one of your API keys, and use **Try it out** to send real requests to
  that server. The key is kept only until the tab is reloaded or closed.
* **The document** at ``GET /rest/v1/openapi.json``, open without an API key,
  for client generators and tools such as Postman. It is not rate-limited and
  not written to the API key activity log.
* **This page**, rendered from ``docs/source/_static/openapi.json``.

Both server URLs answer ``404`` while **Enable API keys** is off or while
**Show API documentation** (``system.auth.apiTokens.docsEnabled``, Settings ›
API keys, on by default) is off.

Where it lives
--------------

The source is YAML in ``backend/webserver/rest/openapi/``:

* ``index.yaml`` — version, info, server, the global Bearer scheme, tags;
* ``components/*.yaml`` — shared error answers, parameters, and resource
  schemas;
* ``paths/<area>.yaml`` — one file per route file in
  ``backend/webserver/routes/rest/``.

``index.js`` in that folder bundles the files into one document; a key defined
twice is an error. ``README.md`` there lists the conventions for path files
(operationId, rights in ``x-care-rights``, error keys per status).
While bundling, ``keyRights.js`` adds a "Key rights" line to every operation's
description, built from ``x-care-rights`` with the feature names of the
"Create API key" form, since Swagger UI does not show ``x-*`` fields.

``docs/source/_static/openapi.json`` is a generated copy for Sphinx. After
changing a YAML file, regenerate it:

.. code-block:: bash

    cd backend
    npm run openapi:bundle

``backend/tests/unit/rest.openapi.test.js`` keeps code and document in step. It needs no
database, so CI runs it with the unit tests (``npm run test:unit``). It fails when a registered
route is missing from the document or the document has a route that does not exist, on a broken
``$ref``, a duplicate operationId, an unknown right, when ``x-care-rights``,
``x-care-rights-mode`` or ``x-care-heavy`` differ from the right and ``heavyRateLimit``
middleware the route really uses, and when the Sphinx copy is out of date. Route areas whose path
file is not written yet are listed in its ``PENDING_AREAS``.

Routes
------

.. openapi:: /_static/openapi.json
   :format: markdown
