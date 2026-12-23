# OpenAPI description of /rest/v1

One source, split by route area, bundled by `index.js` (js-yaml, no other tools). Served at
`GET /rest/v1/openapi.json` and as Swagger UI at `/rest/docs`; Sphinx renders the committed copy
`docs/source/_static/openapi.json`. OpenAPI **3.0.3** (Swagger UI and sphinxcontrib-openapi both read it;
3.1 features such as `type: [x, 'null']` or a description next to `$ref` are not allowed).

## Files

- `index.yaml` — version, info, `servers: [{url: /}]`, global `security: [bearerAuth]`, the tag list.
- `components/*.yaml` — shared parts, each file holding component sections directly
  (`schemas:`, `responses:`, `parameters:`, `headers:`, `securitySchemes:`):
  `errors.yaml` (`Error`, shared error responses, rate limit headers), `parameters.yaml`
  (`Id`, `IdOrHash`, `IdempotencyKey`), `schemas.yaml` (`Success`, `Document`, `Study`,
  `StudySession`, `Workflow`, ...), `security.yaml`.
- `paths/<area>.yaml` — one per route file in `routes/rest/` (`<area>` = the file name without `.js`,
  e.g. `reviewAssignments.yaml`). Top level: `paths:` and optionally `components:` for shapes only
  this area uses. Reference example: `paths/workflows.yaml`.

Everything is merged into one document, so every `$ref` is local: `$ref: '#/components/schemas/Study'`,
never a file path. A component or a path+method defined twice is an error. Prefer adding area shapes to
your own paths file; touch `components/schemas.yaml` only for a shape several areas return.

## Every operation

- Path keys are the full route with `{param}`: `/rest/v1/studies/{idOrHash}/sessions`.
- `operationId`: camelCase verb + noun, unique, ideally the REST function name (`listWorkflows`,
  `copyWorkflow`, `closeStudies`).
- `summary` (short, imperative: "Copy a workflow"), `description` when there is more to say, `tags`
  (one from `index.yaml`).
- `x-care-rights`: the token rights the route middleware checks (`requireTokenRight`,
  `requireAnyTokenRight`, `requireAllTokenRights`; copy the right names from the route file). `[]` when any
  valid key may call it. Add `x-care-rights-mode: any` for `requireAnyTokenRight`. Rights the REST
  function checks later (`options.can(...)`) go in the description.
  The bundler (`keyRights.js`) adds a "Key rights" line to every description from this list, with
  the feature names of the "Create API key" form (`utils/apiTokenRightGroups.js`), because Swagger UI
  does not show `x-*` fields. Do not write that line by hand; a test refuses it.
- `x-care-heavy: true` when the route has `heavyRateLimit(server)`.
- `security: []` only for routes without a key (none so far besides openapi.json); otherwise inherit.
- `requestBody` with a schema for every body the route reads (`readFields` rules, required fields,
  `minProperties: 1` when at least one field is required). Multipart routes use
  `multipart/form-data` with `format: binary` file fields. Examples are optional.
- Responses: the success status with its schema, and every error status the route can answer.
  - With a key: `401`, `403`, `429` are required (the test checks).
  - POST: `parameters: [$ref: '#/components/parameters/IdempotencyKey']`, plus `409` and `422`.
  - A JSON body: `415` (`UnsupportedMediaType`) and usually `413` (`PayloadTooLarge`).
  - Use the shared `$ref: '#/components/responses/<Name>'` when no route-specific key applies.
    When the route has its own keys, write the response inline: `description` listing every
    `errors.rest.*` key with when it happens, and `content: application/json: schema: $ref Error`.
    Reused route keys can be an area response in your file's `components.responses` (see
    `WorkflowNotFound` in `paths/workflows.yaml`).
  - Status per key: keys in the route's `errors.notFound` set are `404`, `errors.forbidden` `403`,
    every other `TranslatableError` key `400` (`sendKnownError`).

## After a change

```
cd backend
npm run openapi:bundle                                    # rewrites docs/source/_static/openapi.json
npm run test:unit -- tests/unit/rest.openapi.test.js      # routes vs spec, refs, ids, rights, the copy
```

`tests/unit/rest.openapi.test.js` needs no database, so it runs with the unit tests in CI. It fails when
a route is missing from the spec (areas in its `PENDING_AREAS` excepted: remove your area there once its
file is complete), when the spec has an operation no route registers, when an operation sits in another
area's file, on a broken `$ref`, a duplicate `operationId`, an unknown right name, when `x-care-rights`,
`x-care-rights-mode` or `x-care-heavy` differ from the right and `heavyRateLimit` middleware the route
really uses, and when the Sphinx copy is stale.
