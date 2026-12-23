REST API (API keys)
===================

Scripts talk to CARE over HTTP with a personal API key. Create an API key in the
dashboard and send it as a Bearer token in the Authorization header. The Vue app
still uses Socket.IO and the session cookie. This page describes the slice that exists
today. Update it when a route is added or changed.

Every route is also described in an OpenAPI document: Swagger UI at
``/rest/docs`` (with **Try it out**), the JSON at ``/rest/v1/openapi.json``,
and the generated reference in :doc:`rest_openapi`. A route added or changed
here must be added or changed in ``backend/webserver/rest/openapi/`` too;
``backend/tests/unit/rest.openapi.test.js`` fails otherwise.

Enable the feature
------------------

Set **Enable API keys** in System Settings (key ``system.auth.apiTokens.enabled``).
Default is off. When off, the API Keys page is hidden and both cookie minting
and Bearer ``/rest/v1`` return ``errors.rest.apiTokensDisabled``.

**Show API documentation** (``system.auth.apiTokens.docsEnabled``, default on,
Settings › API keys) publishes ``/rest/docs`` and ``/rest/v1/openapi.json``
without login while API keys are enabled. Off, or with API keys off, both
answer ``404`` and the API keys page hides its "API documentation" link.

Who may use API keys
~~~~~~~~~~~~~~~~~~~~

A user may use API keys while they hold the right
``frontend.dashboard.api_tokens.view`` through any of their roles (admins always
do). There are no separate settings for this.

To open or close API keys for a role, use Users › Rights Management: pick the
role and switch ``frontend.dashboard.api_tokens.view`` on or off.

The global switch ``system.auth.apiTokens.enabled`` comes first: while it is off
nobody can use API keys, whatever their roles (admins included). The page and
its menu entry are hidden, the cookie routes and ``/rest/v1`` answer ``403``
``errors.rest.apiTokensDisabled``, and no expiry warnings are sent. Switching it back on makes the existing keys work again.

The right is checked on every request (``loadTokenAccess`` in
``utils/apiTokenAuth.js``). Taking it away (Rights Management, or removing a role
in Edit user) stops the user's keys on their next request without a restart:
``/rest/v1`` answers ``403`` ``errors.rest.apiTokensNotAllowed`` and the cookie
routes ``403`` ``errors.rest.apiTokensNoAccess``. Giving it back makes the same
keys work again. Expiry warnings are only sent to owners who hold the right.

Expiry warnings
~~~~~~~~~~~~~~~

Key owners get an email before a key expires, once per threshold in
``system.auth.apiTokens.expiryWarningFirstDays`` and
``system.auth.apiTokens.expiryWarningSecondDays`` (defaults ``7`` and ``1``
days before expiry; the order does not matter, ``0`` turns that warning off,
and a value that is not a whole number counts as ``0``). The key list's
``expiresSoon`` flag uses the larger of the two. A daily job
(``utils/apiTokenExpiry.js``) sends them;
``api_token.expiryWarnedDays`` records the smallest threshold already warned
for, so no warning goes out twice. The text comes from the "Email - General"
template chosen in ``email.template.apiTokenExpiry`` (placeholders
``~username~``, ``~tokenName~``, ``~tokenExpiry~`` (the expiry date), and
``~link~``). Like the other system emails, the default is no template ("None
(use default email)"): the built-in text in
``files/email-fallbacks/apiTokenExpiry.txt``, which names the key. Revoked, expired, and never-expiring
keys, owners without an email, and owners who may not use keys are skipped. No
warnings are sent while API keys are off or no mail server is set up. The key
list and create answers mark keys that expire within the largest threshold with
``expiresSoon: true``.

Two doors
---------

* **Cookie** ``/auth/api-tokens`` — logged-in users create, list, and revoke keys
  (the dashboard). Scripts never call these paths.
* **Bearer** ``/rest/v1/...`` — every request sends
  ``Authorization: Bearer <secret>``. The word ``Bearer`` may be in any case
  (``bearer`` works too). Identity is always the key owner. A ``userId`` in the
  JSON body is ignored.

Secrets start with ``care_``. CARE stores only a SHA-256 hash. The full secret
is returned once on create.

Where the code is
-----------------

* ``routes/rest/`` — the HTTP routes: they read and check the request, then call
  a REST function. ``routeHelpers.js`` holds the shared transaction, error, and
  upload handling.
* ``backend/webserver/rest/`` — the REST functions, one file per resource. They
  mirror the dashboard's socket methods where noted ("Mirrors …") and never call
  them. Files are named in the plural, like the route file that calls them and
  its URL (``rest/documents.js`` for ``/rest/v1/documents``); a resource split
  into parts adds the part (``documentUpload.js``, ``studyActions.js``).
  They read through the model's own helpers (``getById``, ``getByKey``,
  ``getAll``, ``getAllByKey``, ``getAllByKeyValues``) where a query is on one
  column, and otherwise (several conditions, OR, counts) through ``findActive``,
  ``findOneActive``, or ``countActive`` from ``utils/restHelpers.js``. Both leave
  out deleted rows and pass the write's transaction on.
* ``sockets/`` — the dashboard's socket methods, unchanged by the REST API.
* ``rest/socketEvents.js`` — every socket event, listed as covered by REST (with
  its route) or socket-only (with the reason). ``tests/rest.socketEvents.test.js``
  fails when a socket event is missing from it, so a new socket feature cannot
  skip the REST decision: add the event to one of the two lists.

Rate limits
-----------

Each user has two per-minute budgets, shared by all of that user's keys, so
creating more keys does not give more budget:

* every REST request: ``system.auth.apiTokens.rateLimitPerMinute`` (default 120);
* expensive writes, which also count against the first budget:
  ``system.auth.apiTokens.heavyRateLimitPerMinute`` (default 20). These are
  ``POST /documents/upload``, ``PUT /documents/:idOrHash/file``,
  ``POST /review-assignments``, ``POST /studies/import``,
  ``POST /templates/import``, ``POST /workflows/import``, ``POST /submissions``,
  ``POST /sessions/:idOrHash/copy``, and the bulk ``POST /studies/close``,
  ``/studies/open``, and ``/studies/delete``.

Before the key is checked, each IP address also has a budget for requests the key
check refuses: a key that is missing, wrong, expired, or revoked (``401``), or a known
key that may not be used (``403`` ``errors.rest.guestCannotUseToken`` or
``errors.rest.apiTokensNotAllowed``): ``system.auth.apiTokens.failedAuthPerMinute``
(default 60). Requests that pass the key check never count, whatever the route
answers (``403`` missing right, ``404``, ``400``), so working scripts never use it up;
once it is used up, every request from that address is ``429`` for the rest of
the minute. Behind a reverse proxy such as nginx, set ``TRUST_PROXY=1`` in
``.env`` so CARE sees the client's address and not the proxy's; otherwise all
clients share this budget.

Admins change these under Settings, General, API keys. Over budget is ``429``
``errors.rest.rateLimitExceeded`` until the minute is over. Every response
carries ``RateLimit`` and ``RateLimit-Policy`` headers: one named entry per
budget that applies (the per-user one, the expensive-write one on those routes,
and ``failedAuthPerMinute`` for the IP address), each with the remaining count
and ``t``, the seconds until it resets. The IP entry counts failed requests of
everyone on that address.
Each expensive route adds ``heavyRateLimit(server)`` from
``middleware/restRateLimit.js`` in its own definition, so the marking sits on the
route.

The budgets and the ``system.auth.apiTokens.enabled`` switch are read on every
request, so the backend keeps a copy for up to 30 seconds. Saving a setting in
CARE clears the copy, so a change applies at once; only a change made directly in
the database waits up to 30 seconds.

Errors
------

Every REST error is JSON with the i18n key in ``message``, the English sentence
in ``error``, and ``params`` when the sentence has placeholders::

    { "message": "errors.rest.studyNoAccess", "error": "You do not have access to this study." }

Scripts should compare ``message``, which stays stable; ``error`` is for people.
A request body must be JSON (``Content-Type: application/json``), or multipart
on the upload routes; any other body, for example ``text/plain`` or a form, is
``415`` ``errors.rest.jsonRequired``. Broken JSON in a body is ``400``
``errors.rest.invalidJson``. A JSON body over 100 KB is ``413``
``errors.rest.bodyTooLarge``; this also caps JSON or YAML imports of studies,
templates, and workflows. A text longer than its column (names are at most 255
characters) is ``400`` ``errors.rest.valueTooLong``. A NUL character
(``\u0000``) anywhere in a JSON body, in a string or a key at any depth, or
in a multipart form field or file name, is ``400``
``errors.rest.invalidCharacter`` on every route, and nothing is written. The
key's rights are checked first, so a key without the route's right still gets
``403``. A path or method that
matches no REST route is ``404`` ``errors.rest.routeNotFound``, so a script can
tell a wrong URL from a missing item (which has its own ``…NotFound`` key).

Numbers in a body, form field, or query (ids, counts, limits) must be whole
numbers that fit a database integer (at most ``2147483647``). A JSON number or
a string of digits is accepted and read as a number; ``true``, ``""``,
``"1.5"``, ``" 5"``, or a larger number is ``400`` with the field's own error
key. An id must be ``1`` or more, so an id of ``0`` in a body, form field, or
query is ``400``, never read as "no id". An id that large in a path, or ``0``,
is ``404``, since no row can have it. AI cost limits are amounts, not ids, and
take only a JSON number.

REST answers carry no names of other users. Where an error has to name a
reviewer (review assignment planning), it says ``user <id>``.

No list route pages its results; it returns every row the key may see. Query
parameters a route does not know, such as ``?limit=`` or ``?offset=``, are
ignored. Boolean columns that were never set, such as ``closed`` on a study or
project, are ``null``, not ``false``.

Transactions and retries
------------------------

Every REST write runs in one database transaction: all of it is saved, or
nothing is. A request that creates several things (review assignments for many
items, an import of several studies or templates) is all or nothing.
Exception: bulk ``POST /studies/close``, ``/open``, and ``/delete`` commit one
study at a time and skip ids they cannot act on, as the dashboard does; the
answer reports how many were done. Emails and dashboard refresh happen only
after commit. Files an upload wrote before a failure are deleted again.

Retrying a read, a ``PATCH``, or a ``DELETE`` is safe (a second delete is
``404``). A retried create would create twice, so ``POST`` requests accept an
optional ``Idempotency-Key`` header (1 to 255 visible ASCII characters, for
example a random UUID; anything else, including an empty header, is ``400``
``errors.rest.invalidIdempotencyKey``):

* the first request runs normally, and a successful answer is kept for 24 hours;
* a repeat from the same API key with the same idempotency key, route, and body returns that
  answer with the header ``Idempotent-Replayed: true`` and does nothing again.
  The order of keys in the JSON body does not matter; the order of list items does;
* the same idempotency key for another route or body, or from another API key of
  the same user, is ``422`` ``errors.rest.idempotencyKeyReused``;
* a repeat while the first is still running waits for it and then gets its
  answer;
* a failed request keeps nothing, so it can be retried with the same key.

The idempotency key is checked after the route's right checks, so an API key that has lost the
route's right gets ``403``, not a stored answer. For uploads the body means the
form fields plus each file's field, name, and content (its md5): the same key
with another file is ``422``, so a corrected file needs a new key.

A write reserves its key inside its own transaction and stores the answer there
too. If the server stops mid-request, the database drops the reservation with
the unfinished write, so a retry simply runs. The bulk study routes commit study
by study and cannot do that: their key is saved before they start, a repeat
while it runs is ``409`` ``errors.rest.idempotencyKeyInProgress``, and a key
still running after 10 minutes is treated as left behind by a stopped request
and taken over by the next retry. Repeating a bulk open, close, or delete is
safe, because studies already done are skipped. Keys are per user and live in
the ``api_idempotency_key`` table (``middleware/restIdempotency.js``).

Open dashboards
---------------

A REST write reaches open dashboards the same way a socket write does. After the
transaction commits, ``utils/restBroadcast.js`` hands the changed rows to the
existing table broadcast through ``Socket.broadcastChangesWithoutSocket`` in
``Socket.js``, so
each browser gets only the rows its user may see. A dry run or a failed request
broadcasts nothing. Every REST write opens its transaction with
``startRestTransaction`` for this. The answer is sent after the broadcast, so when
a script gets it, open dashboards already have the change. Notification emails
are sent after the answer and do not delay it.

Rights are checked on the key
-----------------------------

Every right check under ``/rest/v1`` asks one question: is the right on the
key, and does the owner still have it. The routes pass that check to the
REST functions as ``options.can`` (``tokenCan`` in
``middleware/bearerAuth.js``). The functions never look at the owner's roles
directly.

Being an admin gives a key nothing by itself. A key owned by an admin that
carries only ``frontend.dashboard.documents.view`` sees the admin's own
documents and nothing else. Reach beyond the owner's own objects always comes
from a named right on the key:

* all documents (list, get, link into a study or assignment) —
  ``frontend.dashboard.assignments.viewAll``
* replace the file of an own document —
  ``frontend.dashboard.assignments.replaceDeleteSubmissions``
* see other users' studies — ``frontend.dashboard.studies.fullAccess``
* change other users' studies, and the bulk study routes —
  ``frontend.dashboard.studies.canManageStudies``
* look up users of a role — ``backend.socket.user.getUsers.<role>`` or ``.all``
  (``GET /rest/v1/users`` is ``403`` without any of them)

Writing to another user's document is not possible over REST at all. Rename,
publish, delete, and file replace work on the caller's own documents only, with
any key. Those actions on someone else's document stay in the dashboard.

A key only has the rights listed when it was created. There is no implicit
"every right", for the dashboard form and the cookie API alike.

Cookie paths
------------

The four key routes need the API keys page right ``frontend.dashboard.api_tokens.view``
(admins hold every right); without it they are ``403``
``errors.rest.apiTokensNoAccess``. Without a login they are ``401``
``auth.api.authenticationRequired``. Errors have the same shape as on
``/rest/v1`` (``message``, ``error``, ``params``), and broken JSON is ``400``
``errors.rest.invalidJson``.

* ``GET /auth/api-tokens`` — own keys. Admins see all (including ``userId``).
* ``POST /auth/api-tokens`` — body ``{ "name": "...", "rights": ["..."] }``.
  ``name`` is required (``400`` ``errors.rest.tokenNameRequired``) and at most 255
  characters after trimming (``400`` ``errors.rest.tokenNameTooLong``, with ``params.max``).
  ``rights`` is required and not empty (``400`` ``errors.rest.tokenRightsRequired``),
  and may only hold rights the owner can attach (``403``
  ``errors.rest.cannotGrantMissingRight``). Entries that are not strings are
  dropped. Rights that no ``/rest/v1`` route checks can never be attached,
  even when the owner holds them: the AI pages' rights (``ai_budget``,
  ``ai_hooks``, ``ai_log``, ``ai_models``), ``api_tokens.view``, ``users.view``,
  ``home.view``, ``home.guestView``, ``triggers.view``, ``trigger_logs.view``,
  ``studies.view.readOnly``, ``studies.view.userPrivateInfo``, and
  ``studies.view.userPublicInfo`` (all ``frontend.dashboard.*``),
  ``frontend.preferences.disableLanguageSelection``, ``study.template.edit``, and
  ``study.template.delete`` (``NO_API_EFFECT_RIGHTS``). They are not offered and
  are refused like a right the owner lacks; keys created before keep them, and
  they do nothing over the API. Optional
  ``expiresAt``, an ISO date in the future; without it the key does not expire.
  An expired key is ``401`` ``errors.rest.expiredBearer`` on ``/rest/v1``. The
  dashboard form offers 30, 90 (default), or 365 days, or never. Guest-only
  accounts cannot create keys. A user may hold at most 25 unexpired keys
  (``400`` ``errors.rest.tooManyTokens``). The body must be JSON (``415``
  ``errors.rest.jsonRequired`` otherwise), so another site cannot create keys
  through a hidden form. When a user is deleted, their keys are revoked; a
  key whose owner is deleted is ``401`` ``errors.rest.tokenOwnerDeleted``.
* ``GET /auth/api-tokens/rights`` — what the create form offers: the rights the
  user can attach, with descriptions, one preset per role (the role's rights
  cut down to what the user can attach), ``groups``, and ``ungrouped``. Each group
  is one feature for the form's per-feature checkbox: ``{ "key", "label",
  "description", "note", "rights", "extras": [ { "key", "label", "rights" } ] }``
  (``label``, ``description``, and ``note`` are i18n keys; ``note`` may be
  ``null``). A group is left out when its own right cannot be attached, an extra
  when its right cannot. A right may be an extra of two groups. ``ungrouped``
  (``[ { "right", "label" } ]``) lists API rights in no group
  (``session_overview.view``). The groups are defined in
  ``webserver/utils/apiTokenRightGroups.js``. Key rows in the list and create
  responses include their ``rights``. The dashboard form starts with nothing
  ticked and needs at least one right. Ticking an extra, or choosing a preset, also
  selects the extra's feature when the user can attach it (a right that is an
  extra of two groups adds neither feature from a preset). A feature whose
  extras are selected without the feature itself shows a dash, with a note that
  most extras only work together with their feature. Selected ``ungrouped``
  rights get an "Other" row. The keys list marks keys with ``expiresSoon`` as
  "Expires soon" and keys past ``expiresAt`` as "Expired".
* ``DELETE /auth/api-tokens/:id`` — owner or admin. A non-admin revoking
  another user's key gets ``403`` ``errors.rest.cannotRevokeForeignToken``; an
  unknown id, or a key already revoked, is ``404`` ``errors.rest.tokenNotFound``.

Activity log
~~~~~~~~~~~~

Every ``/rest/v1`` request made with a known key is stored in
``api_request_log``. This includes an expired key, a key whose owner was
deleted, and a guest's key; unknown keys are not recorded. A row holds the key
id, user id, method, route pattern (``/rest/v1/documents/:idOrHash``, never the
URL with ids or the query string), status, duration in ms, whether an
Idempotency-Key replay answered it, the error key, a shortened IP (IPv4
``a.b.c.0``, IPv6 the first 48 bits), and the time. Bodies, headers, query
strings, and secrets are never stored. Rows are written in batches every 5
seconds (``middleware/restRequestLog.js``), and a failing write never changes an
answer. Like the other logs (``log``, ``ai_log``), rows are kept: there is no
retention job, rows of deleted users and revoked keys stay, and the table has
the usual ``deleted`` and ``deletedAt`` columns.

Requests refused before the key is looked up (``403``
``errors.rest.apiTokensDisabled``, the per-IP ``429`` after failed logins) are not
logged. A request whose client disconnects before the answer is still stored once,
with status ``499`` and no error key, since its handler may already have written data.

The log is read like the server log on the Logs page. The admin-only dashboard
page *API Logs* (Settings group, ``ApiLogs.vue``; nav element with
``admin: true``, no extra right) shows a statistics card above a
``BackendTable``. ``api_request_log`` is an autoTable read with ``queryTable``:
admins see every row, any other user only their own (``getUserFilter``), and
nobody may write it through ``appDataUpdate`` (``rejectClientWrite``). Rows
carry the log columns plus ``creator_name`` (the user name, never an email).
Filter chips: ``outcome`` (``success`` below 400, ``clientError`` 4xx,
``serverError`` 5xx), ``status``, ``method``, ``route``, ``createdAt``,
``creator_name``, and ``apiTokenId``; free text searches method, route, error
key, and user name. The middleware writes without a transaction, so new rows
are not broadcast to open tables (same as ``log``).

Statistics come from the socket event ``apiRequestLogStatsGet`` (admins only),
with the table's search as ``{ query: { search, columnFilters }, timeZone }``. It
returns ``totals`` (``all``, ``success``, ``clientError``, ``serverError``,
``avgDurationMs``), ``previous`` (for a closed ``createdAt`` range), the time
``series`` by outcome, ``groups`` (requests by route: the top 8 and "other"),
and ``top`` (busiest route, most client and server errors, and the slowest
route by average duration). It shares its code with ``logStatsGet``
(``utils/helper/queryTableStats.js``, ``LoggerSocket.getTableStats``). There is
no CSV export, as on the Logs page.

REST documents
--------------

Needs key right ``frontend.dashboard.documents.view``. The ``:idOrHash``
parameter accepts the numeric id or the document hash.

A document is returned with these fields only: ``id``, ``hash``, ``name``,
``type``, ``userId``, ``projectId``, ``public``, ``submissionId``,
``originalFilename``, ``createdAt``, ``updatedAt`` (``DOCUMENT_PUBLIC_FIELDS`` in
``rest/documents.js``). A new column stays out of REST until it is added
there. The routes call REST-only functions in ``backend/webserver/rest/``
(``documents.js``, ``documentUpload.js``, ``documentReplace.js``). The socket
methods in ``sockets/document.js`` are separate and unchanged.

* ``GET /rest/v1/documents`` — list. The owner's documents, or all documents
  with ``frontend.dashboard.assignments.viewAll`` on the key.
* ``POST /rest/v1/documents`` — JSON. Blank HTML (``type`` 1, default) or modal
  (``type`` 2). Body ``{ "name": "..." }`` (required, ``400``
  ``errors.rest.documentNameRequired``). Optional ``projectId``,
  ``templateId``. ``uploadedByUserId`` stays null (same as UI Create). PDF/ZIP
  types are rejected here. The project must be the caller's own or public, and
  the template a document template (``type`` 4, the one the dashboard offers)
  that is the caller's own or public; otherwise the request is ``400``. A
  ``templateId`` that is sent must be a positive integer (``null`` means no
  template), otherwise ``400`` ``errors.rest.invalidTemplateId``.
* ``POST /rest/v1/documents/upload`` — multipart field ``file`` (``.pdf``,
  ``.zip``, ``.delta``). Same as UI Upload (``addDocument``). Also needs key
  right ``frontend.dashboard.documents.upload``, like the dashboard. Optional
  ``projectId`` follows the same rule. Optional ``type`` may only be 1 or 2 and
  only matters for a ``.delta`` file. One file per request. A request over
  100 MB in total, the same cap as socket uploads, is ``413``
  ``errors.rest.fileTooLarge``. The size is checked from ``Content-Length`` before any
  file is read, so a client that is still sending may see the connection close
  instead of reading the ``413``; nothing is saved either way. A multipart request without ``Content-Length``
  (chunked) is ``411`` ``errors.rest.contentLengthRequired``, because its size
  cannot be checked first; this applies to every upload route. Other file types are ``400``
  ``errors.file.invalidFileType``. The content must fit the extension: a PDF
  starts with ``%PDF-``, a ZIP with a ``PK`` record, and a ``.delta`` file is a
  document delta, ``{ "ops": [...] }`` with insert ops only (each ``insert`` a
  string or an embed object, which counts as one character, and an optional
  ``attributes`` object); otherwise ``400`` ``errors.rest.fileContentMismatch`` (``params.type``
  names the extension). File names keep non-ASCII characters.
  ``importAnnotations`` is ``400`` ``errors.rest.importAnnotationsNotSupported``:
  importing a PDF's annotations needs the PDF text that the dashboard upload reads
  in the browser, so it stays a dashboard action.
* ``GET /rest/v1/documents/:idOrHash`` — one document as JSON.
* ``PATCH /rest/v1/documents/:idOrHash`` — ``name`` and/or ``public`` (publish is
  ``{ "public": true }``).
* ``DELETE /rest/v1/documents/:idOrHash`` — dashboard soft-delete.
* ``GET /rest/v1/documents/:idOrHash/content`` — text of an HTML or modal
  document: ``{ "document", "delta": { "ops": [...] }, "text": "..." }``. The
  delta is the editor's own format; ``text`` is its plain text. PDF and ZIP
  documents are ``400`` ``errors.rest.documentHasNoText``.
* ``GET /rest/v1/documents/:idOrHash/file`` — PDF or ZIP bytes. HTML/modal
  return ``errors.rest.documentHasNoBinaryFile``.
* ``PUT /rest/v1/documents/:idOrHash/file`` — replace PDF/ZIP bytes of an own
  document. Needs ``frontend.dashboard.assignments.replaceDeleteSubmissions``
  on the key, checked before the upload is read (``403``
  ``errors.rest.missingTokenRight``). The new file must fit the document's
  type, as for upload. Id and hash stay the same. If the new file cannot be moved into
  place after the cleared annotations were saved, the answer is ``500``
  ``errors.rest.replacePromoteFailed``; the new file stays on the server and the
  log says where.

Missing document: ``404`` ``errors.rest.documentNotFound``. Document exists but
the key must not see or change it: ``403`` ``errors.rest.documentNoAccess``.

REST studies
------------

All study routes need key right ``frontend.dashboard.studies.view`` (the Studies
page). As in the dashboard, a caller may change the studies they created; changing
another user's study needs ``frontend.dashboard.studies.canManageStudies`` (admins
by default), and ``frontend.dashboard.studies.fullAccess`` only widens what may be
read. The bulk routes ``POST /rest/v1/studies/close``, ``/open``, and ``/delete``
need ``frontend.dashboard.studies.canManageStudies``, like the dashboard's Manage
studies action. The ``:idOrHash`` parameter
accepts the numeric id or the study hash. A study is returned with the fields in
``STUDY_PUBLIC_FIELDS`` in ``rest/studies.js`` (no ``deleted``, ``deletedAt``,
or ``userIdClosed``), plus the study's AI cost limits ``aiCostLimitTotal``,
``aiCostLimitPerSession``, and ``aiCostLimitPerUser`` (a number, or ``null`` for
no limit).

The study ``description`` is a rich-text editor field in the dashboard, so REST
reads and writes it as editor data (the Quill delta the dashboard editor saves),
the same way template content works: an object ``{ "ops": [...] }`` where each
op is an object with an ``insert`` (a string, or an object for an embed) and an
optional ``attributes`` object. Other keys are dropped. Example::

    { "description": { "ops": [ { "insert": "Your text\n" } ] } }

The server stores it as a JSON string, as the dashboard does. ``null`` clears
the description (answers then have ``description`` and ``descriptionText``
``null``). Plain text, an empty string, or an object without an ``ops`` list is rejected with
``400`` ``errors.rest.invalidStudyDescription``. An empty description is
``{ "ops": [ { "insert": "\n" } ] }`` (what the dashboard editor saves) or
``{ "ops": [] }``. Every answer that returns a study or study template has
``description`` as that object (``null`` when the stored value is not editor
data) and ``descriptionText``, the plain text: the string inserts joined,
without the editor's closing line break.

The routes call REST-only functions in ``rest/studies.js``,
``rest/studyActions.js``, and ``rest/studyTransfer.js``. The socket methods are
separate and unchanged. Live bulk progress stays on the
socket; bulk open, close, and delete commit study by study and refresh
dashboards once at the end.

* ``GET /rest/v1/studies`` — list. Same visibility as the studies table: not
  templates, limited to the caller's default project (their own
  ``projects.default``, else the system one), filtered by the same rule as the
  Studies dashboard (``Study.getQueryTableScopeFilter``).
  A key with ``frontend.dashboard.studies.fullAccess`` sees those studies.
  Other keys see studies their owner created.
* ``GET /rest/v1/studies/:idOrHash`` — one study as JSON. A template is not
  part of this list, so it is ``403``.
* ``POST /rest/v1/studies`` — create from a study template via ``study.add``.
  Body ``{ "templateId": 1 }`` (required, ``400`` ``errors.rest.templateIdRequired``) plus any fields the create form sends (``name``,
  ``description``, ``workflowId``, ``tagSetId``, limits, dates, switches,
  ``stepDocuments``, and the three AI cost limits). ``userId`` in the body is
  ignored. Without AI cost limits the study keeps the template's, as in the
  dashboard form. A ``tagSetId`` must be the caller's own or a public tag set,
  the ones ``GET /rest/v1/tag-sets`` lists: another user's private one is
  ``403`` ``errors.rest.tagSetNoAccess``, a missing or deleted one ``400``
  ``errors.rest.tagSetNotFound``. ``templateId`` must be a positive whole number
  (``400`` ``errors.rest.invalidTemplateId``). ``public`` is not a study field
  and is ignored.
* ``PATCH /rest/v1/studies/:idOrHash`` — those same fields. A closed study or a
  template is rejected. ``tagSetId`` is checked as above only when it changes,
  so sending a study back with its current tag set is never refused. AI cost limits are changed in place, so money already
  spent still counts; ``0`` or ``null`` removes a limit. A limit whose budget
  belongs to another user (a review study's budget belongs to the reviewed
  student) stays with that owner: changing it is ``400`` ``errors.budget.notOwned``,
  and creating a limit there ``400`` ``errors.budget.entityNotOwned``. An AI cost limit must be
  a number of at least ``0`` or ``null`` (``400`` ``errors.rest.invalidStudyField``).
  ``timeLimit``, ``limitSessions``, and ``limitSessionsPerUser`` must be ``0`` or
  more (``0`` = no limit), ``workflowId`` and ``tagSetId`` ``1`` or more, or
  ``null`` (``400`` ``errors.rest.invalidStudyField``).
  In both routes each ``stepDocuments`` entry is
  ``{ "id": <workflowStepId>, "documentId": <id or null>, "configuration": {} }``.
  Other keys are dropped. The caller must have access to every linked document,
  because a study's owner can read the documents in its steps.
  What a study points at is checked before it is saved, in both routes and in
  import (steps copied from the template are not checked; their owner chose
  them):

  * the ``workflowId`` exists (``400`` ``errors.rest.workflowNotFound``);
  * each ``stepDocuments`` ``id`` is a step of that workflow (``400``
    ``errors.rest.stepNotInWorkflow``);
  * a configuration a step names (``settings.configurationId``,
    ``configurationId``, or ``settings.dialoguePlanConfigurationId``) exists
    (``400`` ``errors.rest.stepConfigurationNotFound``), is not another user's
    hidden one (``403`` ``errors.rest.stepConfigurationNoAccess``), and a
    dialogue plan setting names a dialogue plan (``400``
    ``errors.rest.stepConfigurationWrongType``). Otherwise a study could use a
    configuration its owner cannot see, and the owner could then never delete it.
* ``POST /rest/v1/studies/:idOrHash/close`` — close one study. Optional
  ``{ "notifySessions": true }`` sends the existing close emails.
* ``POST /rest/v1/studies/:idOrHash/open`` — reopen one study (``closed``
  cleared, same as Restart).
* ``DELETE /rest/v1/studies/:idOrHash`` — soft-delete via ``deleteById``. The
  study's AI budgets are deleted with it, also when the budget belongs to
  another user (a review study's budget belongs to the reviewed student).
* ``POST /rest/v1/studies/close`` — body ``{ "ids": [1, 2], "notifySessions": false }``.
* ``POST /rest/v1/studies/open`` — body ``{ "ids": [1, 2] }``.
* ``POST /rest/v1/studies/delete`` — body ``{ "ids": [1, 2] }``.
  Open, close, and delete each call one function. The item route passes a
  single id. The bulk route passes the array, at most 100 ids (``400``
  ``errors.rest.tooManyStudyIds``). Each study is changed on its own, so one
  that fails does not undo the others. The answer lists the failed ones with
  the error a single-study request would get, for example
  ``{ "closedCount": 1, "studies": [...], "failed": [{ "id": 6, "message":
  "errors.rest.studyNoAccess", "error": "..." }] }``. ``failed`` is empty when
  every study changed. A bulk request with a single id answers the same way
  (``200`` with ``failed``); only the single-study routes answer the error
  directly.
* ``POST /rest/v1/studies/:idOrHash/template`` — save that study as a template
  (``studySaveAsTemplate``). The template starts open, without ``closed``,
  ``userIdClosed``, or ``parentStudyId``.
* ``GET /rest/v1/studies/:idOrHash/export?format=json`` — the study plus
  ``study_step`` rows, JSON or ``format=yaml`` (another format is ``400``
  ``errors.rest.unsupportedExportFormat``). Same file shape as the dashboard
  export modal, but the study record holds only what an import needs:
  ``name``, ``description``, ``workflowId``, ``tagSetId``, ``template``,
  ``enableEmailNotifications``, ``timeLimit``, ``limitSessions``,
  ``limitSessionsPerUser``, ``start``, ``end``, ``collab``, ``anonymize``,
  ``resumable``, ``multipleSubmit``, and the three AI cost limits
  (``STUDY_EXPORT_FIELDS`` in ``rest/studyTransfer.js``). Id, hash, owner and
  creator, project, closed state, parent study, timestamps, and any column added
  later are left out. ``study_step`` rows drop the same columns as in the
  dashboard export. The ``description`` in the file stays the stored JSON
  string, as in the dashboard export. Export is a read: anyone who may see the
  study may export it, so ``frontend.dashboard.studies.fullAccess`` exports other
  users' studies too.
* ``POST /rest/v1/studies/import`` — that same JSON array, or
  ``{ "format": "yaml", "content": "..." }``. Creates templates the way the
  dashboard import does (``studySaveAsTemplate`` with ``onlyTemplate``).
  Only the study fields accepted by ``POST /rest/v1/studies`` are read from each
  item, with the same type checks. Every item needs a non-blank ``name`` of at
  most 255 characters (``400`` ``errors.rest.studyNameRequired``,
  ``errors.rest.invalidStudyField``, or ``errors.rest.valueTooLong``). Owner, closed state, and any other column in
  the file are ignored. An item without ``stepDocuments`` uses its ``study_step``
  rows, as the dashboard import does, so an export imports with its steps; every
  linked document must exist here and be accessible, else ``400``
  ``errors.rest.stepDocumentNotFound`` or ``403`` ``errors.rest.documentNoAccess``.
  A ``tagSetId`` and the workflow, steps, and configurations are checked as in
  ``POST /rest/v1/studies``. An item without ``workflowId`` creates a template
  without a workflow, as the dashboard import does.
  Because exports store the description as a JSON string, import also accepts
  ``description`` as a JSON string of editor data; ``POST`` and ``PATCH`` accept
  only the object.

Who may change a study (edit, open, close, delete, save as template, copy a
session, delete a session, add reviewers with ``studyId`` in ``POST
/rest/v1/review-assignments``): whoever created it, or a key with
``frontend.dashboard.studies.canManageStudies``. "Created" is ``createdByUserId``,
falling back to ``userId`` for studies without it. A review study made from an
assignment has the teacher in ``createdByUserId`` and the assignment user in
``userId``, so the teacher may change it and the assignment user may not.

Missing study: ``404`` ``errors.rest.studyNotFound``. Study exists but the
key must not see or change it: ``403`` ``errors.rest.studyNoAccess``.

Subscribe and the live bulk progress channel are not in REST.

REST review assignments
-----------------------

The path is ``review-assignments`` because the ``assignment`` table (assignments
that collect submissions, the dashboard's Assignments page) is a different thing,
with its own routes under ``/rest/v1/assignments``.

One route covers what the dashboard does with ``assignmentCreateSingle``,
``assignmentCreateBulk``, and ``assignmentAdd``. It calls the REST-only function
``createReviewAssignments`` in ``rest/reviewAssignments.js`` (planning and
review studies are in ``rest/reviewAssignmentPlans.js`` and
``rest/reviewAssignmentStudies.js``). The socket methods are separate and
unchanged.

The body carries ids only. The study template, the items, the reviewers, and
the target study are loaded and access-checked on the server. Study fields in
the body are ignored.

* ``POST /rest/v1/review-assignments``

Create assignments from a study template::

    {
      "templateId": 5,
      "type": "document",
      "items": [11, 12, 13],
      "mode": "everyReviewer",
      "reviewers": [7, 8],
      "notify": false,
      "dryRun": false
    }

* ``type`` — what ``items`` are: ``document`` (default), ``submission``, or
  ``study_session``. One review study is created per item, owned by the item's
  owner. Each review study keeps the template's AI cost limits, like a study
  created from the template. ``study_session`` also needs ``workflowMapping``
  (``{ "<workflowStepId>": <workflowStepId of the source study> | "previousSubmission" }``),
  the same mapping the dashboard sends.
* ``mode`` — who reviews what:

  * ``everyReviewer`` (default) — every item is reviewed by every user in
    ``reviewers``. With one item this is the single assignment.
  * ``byRole`` — ``"roles": [ { "role": "student", "items": 2 } ]`` (role name or
    id). Every user of that role reviews that many items. The users are resolved
    on the server, so the caller never needs the user list. Optional
    ``reviewers`` limits the pool. The caller needs
    ``backend.socket.user.getUsers.<role>`` or ``backend.socket.user.getUsers.all``.
  * ``byCount`` — ``"counts": [ { "userId": 7, "items": 2 }, { "userId": 8, "items": 1 } ]``.
    Each item goes to one reviewer.
  * ``sessionOwner`` — ``type`` ``study_session`` only. Each session goes back to
    its own user.

  In ``byRole`` and ``byCount`` mode nobody reviews their own item, and the
  distribution is random. A role or user may appear only once in its list.
* ``notify`` — send the assignment email to each reviewer after commit. Default
  off.
* ``dryRun`` — write nothing and return ``{ "dryRun": true, "plan": [ { "itemId": 11, "reviewerIds": [7] } ] }``.
  Because the distribution is random, a later real call can differ from the plan.

Add reviewers to an existing study::

    { "studyId": 40, "reviewers": [9] }

Send either ``templateId`` or ``studyId``, not both. A dry run with ``studyId``
returns ``{ "dryRun": true, "plan": [ { "studyId": 40, "reviewerIds": [9] } ] }``.
Adding reviewers to a study changes it, so it needs the study manage rule: its
creator, or ``frontend.dashboard.studies.canManageStudies`` on the key;
``frontend.dashboard.studies.fullAccess`` is not enough (``403``
``errors.rest.studyNoAccess``). Every user in ``reviewers`` or ``counts`` must
be one the key may list (``backend.socket.user.getUsers.<role>`` or ``.all``,
as for ``GET /rest/v1/users``); any other id is ``404``
``errors.rest.reviewerNotFound``, the same answer as for a user that does not
exist, also with ``dryRun``. Adding reviewers raises the
study's session limit when needed; a study without a limit (0 or empty) keeps none.

A successful write is ``201`` with
``{ "dryRun": false, "studies": [ { "id", "hash", "name", "itemId", "sessions": [ { "id", "hash", "userId" } ] } ] }``.
Everything in one request is one transaction: if one item fails, nothing is
created.

Key rights follow the dashboard: one item in mode ``everyReviewer``, or adding
reviewers, needs ``frontend.dashboard.studies.addSingleAssignments``. Anything
else needs ``frontend.dashboard.studies.addBulkAssignments``. A key with neither
right is ``403`` ``errors.rest.missingTokenRight`` before the body is read.

Ids in the body (``templateId``, ``studyId``, ``items``, ``reviewers``,
``counts`` user ids, ``workflowMapping`` values) may be numbers or strings of
digits, like every id in the API.

Items the caller may assign: any with ``frontend.dashboard.assignments.viewAll``;
otherwise documents the caller can open, their own submissions, and sessions of
studies they can see. Unknown template, item, reviewer, role, or study is
``404``. No access is ``403``. Distribution failures (for example not enough
documents for a role) are ``400`` with the ``errors.assignment.*`` key and its
``params``.

REST study sessions
-------------------

The functions are in ``rest/sessions.js``. The socket methods are
separate and unchanged. A caller starts and finishes only their own sessions.

Reading needs ``frontend.dashboard.my_sessions.view`` or
``frontend.dashboard.session_overview.view``; what a caller sees still depends
on ownership. Starting and finishing need ``frontend.dashboard.my_sessions.view``.

* ``GET /rest/v1/sessions`` — the caller's own sessions.
* ``GET /rest/v1/sessions/:idOrHash`` — one session: the caller's own, or one of
  a study the caller may see.
* ``GET /rest/v1/studies/:idOrHash/sessions`` — sessions of one study. Someone
  who may see the study (owner, or ``frontend.dashboard.studies.fullAccess`` on
  the key) gets all of them; a participant with a session in the study gets
  only their own. Anyone else is ``403`` ``errors.rest.studyNoAccess``; a
  study that does not exist is ``404``.
* ``POST /rest/v1/studies/:idOrHash/sessions`` — start a new session in that
  study for the caller (``studySessionStart``). ``201``. A template is ``400``
  ``errors.rest.studyNotEditable``, a closed study
  ``400`` ``errors.studies.studyClosed``; the study's session limits and start
  date apply too (``400``). REST checks these itself, because the dashboard only
  hides its Start button.
* ``POST /rest/v1/sessions/:idOrHash/start`` — set the start time of an own
  session that was assigned but not started. The study checks of a new session
  apply (a template is ``400`` ``errors.rest.studyNotEditable``, a closed study
  ``errors.studies.studyClosed``, a study before its start date
  ``errors.studies.studyNotStarted``), and a finished session is ``400``
  ``errors.studies.studySession.alreadyFinished``. The session limits are not
  checked, since the session is already counted in them. A session that already
  started comes back unchanged; its start time is kept. Two starts of the same
  session at once set the start time once and send one start email.
* ``POST /rest/v1/sessions/:idOrHash/finish`` — finish an own session. A
  session that has not started is ``400`` ``errors.rest.sessionNotStarted``
  (the dashboard shows Finish only after Start). A finished session, or a closed
  study, is ``400``. Of two finishes at once, one
  succeeds and the other is ``400`` ``errors.studies.studySession.alreadyFinished``.
* ``POST /rest/v1/sessions/:idOrHash/copy`` — body ``{ "userIds": [7, 8] }``
  (numbers or strings of digits), at most 100 ids with duplicates counted
  (``400`` ``errors.rest.tooManySessionUserIds``, ``params.max``).
  Gives each user a copy of the session (``studySessionCopy``) and raises the
  study's session limits that are above ``0``; ``0`` and ``null`` stay no limit. Needs
  ``frontend.dashboard.studies.view`` and the right to change that study (see
  REST studies). ``201``. Each user must be one the key may list
  (``backend.socket.user.getUsers.<role>`` or ``.all``, as for ``GET
  /rest/v1/users``), like the user table the dashboard's copy dialog picks from;
  any other id, or one that does not exist, is ``404`` ``errors.rest.userNotFound``
  with ``params.id``, and nothing is copied. A session of a closed study is
  ``400`` ``errors.studies.studyClosed``, since its copy could not be started.

* ``DELETE /rest/v1/sessions/:idOrHash`` — soft-delete a session of a study the
  caller may change (see REST studies). Needs ``frontend.dashboard.studies.view``.
  Same as the Delete action in the dashboard's session table.

Reopening a finished session is not in REST. The user story "Reopen a
Participant's Finished Session" describes it, but no dashboard or socket code
reopens a session; copying a session (above) is the closest action.

Start and finish send the study's notification emails after commit when the
study has email notifications on, as the sockets do. Missing session or study
is ``404``. Someone else's session is ``403`` ``errors.rest.sessionNoAccess``.

* ``GET /rest/v1/studies/:idOrHash/assessment?configurationId=N`` — the
  assessment scores of that study for one assessment configuration:
  ``{ "studyStepId", "documentId", "sessions": [ { ...session, "scores": { "<criterion>": <points> } } ] }``.
  The sessions are the ones the caller may see, by the same rule as the session
  list, so a caller with no access to the study and no session in it is ``403``
  ``errors.rest.studyNoAccess``. Scores saved for a session win; otherwise scores saved on the step's
  document are used. As on the dashboard's Publish Assessment page, only admins
  read every user's scores: the key's owner must be an admin and the key must
  hold ``frontend.dashboard.studies.fullAccess``. Everyone else, teachers and
  mentors included, gets only the score rows they saved, for sessions and for
  the document fallback; other users' sessions are still listed, with empty
  ``scores``. Same key rights as the session list. The function is
  ``studyAssessmentScores`` in ``rest/assessments.js``.

REST templates
--------------

Document, study, and prompt templates (the ``template`` table). These are not
study templates, which are under ``/rest/v1/study-templates``. All routes need
``frontend.dashboard.templates.view``. The functions are in
``rest/templates.js``.

* ``GET /rest/v1/templates`` — the caller's own templates and public ones,
  without content. ``sourceId`` is set on a linked copy of a public template.
* ``GET /rest/v1/templates/placeholders?type=N`` — the placeholders a template
  of type 4, 5, or 8 can use: ``key``, ``label`` and ``description`` (i18n keys)
  with ``labelText`` and ``descriptionText`` (English), ``example``, ``type``,
  ``required``, and ``options``. An email type is ``400``
  ``errors.rest.emailTemplateType``; a missing or unknown type is ``400``
  ``errors.rest.invalidTemplateType``.
* ``GET /rest/v1/templates/export`` — the caller's own templates with each saved
  language body, in the dashboard's export shape. ``?id=N`` exports one;
  ``?id=0`` or any other bad id is ``400`` ``errors.rest.invalidTemplateId``,
  not "all".
* ``POST /rest/v1/templates/import`` — what export returns
  (``{ "templates": [...] }``), an array of items, or one item.
  Creates each as a new private template owned by the caller. ``userId``,
  ``public``, and ``sourceId`` in the file are ignored. ``name`` and
  ``description`` must be non-blank strings, and ``defaultLanguage`` and each
  entry's ``language`` a code like ``en`` or ``de-CH`` (``400``
  ``errors.rest.invalidTemplateField``), as on ``PATCH`` and ``PUT``; each text
  gets the same checks as ``PUT …/content/:language``. If one item is invalid,
  nothing is created.

Editing own templates (not email templates):

* ``POST /rest/v1/templates`` — ``{ "name", "description", "type", "defaultLanguage" }``,
  ``type`` 4 (document, general), 5 (document, study), or 8 (prompt). Starts
  without text.
* ``PATCH /rest/v1/templates/:id`` — ``name``, ``description``, ``defaultLanguage``.
  A value of the wrong type is ``400`` ``errors.rest.invalidTemplateField``; other
  keys (``public``, ``sourceId``, ``userId``) are ignored.
* ``PUT /rest/v1/templates/:id/content/:language`` — the whole text of one
  language as a Quill delta (``{ "ops": [...] }``); adds the language if new.
  Unsaved dashboard drafts for that language are dropped, so the editor does not
  reapply old edits on top.
  The text must contain every required placeholder of the type (``400``
  ``errors.templates.missingRequiredPlaceholders``); today no placeholder of
  types 4, 5, or 8 is required.
* ``DELETE /rest/v1/templates/:id/content/:language`` — remove a language (not
  the default one: ``400`` ``errors.rest.cannotRemoveDefaultLanguage``; a
  language the template does not have is ``errors.rest.templateLanguageNotFound``).
* ``POST /rest/v1/templates/:id/copy`` — copy another user's public template.
* ``POST /rest/v1/templates/:id/detach`` — unlink an own copy from its source
  (``templateDetach``). Returns ``{ "template": ... }`` with ``sourceId`` null. A
  template that is not a copy is ``400`` ``errors.templates.notACopy``.
* ``DELETE /rest/v1/templates/:id``.

A copy (``sourceId`` set) is read-only, as in the dashboard: ``PATCH``,
``PUT …/content/:language`` and ``DELETE …/content/:language`` are ``400``
``errors.templates.copiedCannotBeEdited`` until it is detached. Deleting a copy
is allowed. Setting or removing a language updates the template's
``updatedAt``, so copies of a public template show "Update available" in the
dashboard.

Email templates are system settings. They are never returned, created, or
changed over REST, whatever the key's rights. Placeholder definitions stay in
the dashboard.

REST submissions
----------------

The functions are in ``rest/submissions.js``. All routes need
``frontend.dashboard.submissions.view``.

* ``GET /rest/v1/submissions`` — the caller's submissions, or all with
  ``frontend.dashboard.assignments.viewAll`` on the key. Each comes with its
  ``documents`` (id, hash, name, type).
* ``GET /rest/v1/submissions/:id`` — one submission.
* ``DELETE /rest/v1/submissions/:id`` — soft-delete. Own submissions, or any
  with ``frontend.dashboard.assignments.replaceDeleteSubmissions``. Rejected
  when the assignment is closed or past its end, or a document of the submission is used in a
  study.
* ``POST /rest/v1/submissions`` — upload a new submission. Multipart: one or more
  ``files``, ``assignmentId``, and optionally ``userId`` (for someone else, needs
  ``frontend.dashboard.assignments.uploadForOthers``), ``name``, ``description``.
  Without an assignment, ``validationConfigurationId`` instead; with an
  assignment it is used only when the assignment has none. An optional
  ``projectId`` (also with an assignment, where it replaces the assignment's
  project) must be an own or public project (``400``
  ``errors.rest.invalidProjectId``). An id field sent as ``0`` is ``400``
  ``errors.rest.invalidSubmissionField``, not "no assignment". At most 10 files (more are ignored) and 100 MB in
  total per request. The files are checked against the validation schema.
  With an assignment the caller must be able to see it, it must be open and not
  past its end, and the upload becomes the next revision within
  ``maxRevisions``. Without an assignment, an upload becomes the next version of
  the caller's latest submission in the same project (the given one, else the
  default project). After commit the assignment owner and the submitter get the
  usual emails, and the ``submission.uploaded`` trigger event fires. Counts as an
  expensive request. Same steps as the dashboard upload
  (``documentUploadSingleSubmission``); replacing an existing submission is not
  offered.

Assigning groups and publishing grades to Moodle are not in REST.

REST annotations and comments (read-only)
-----------------------------------------

* ``GET /rest/v1/documents/:idOrHash/annotations``
* ``GET /rest/v1/documents/:idOrHash/comments``

Both need ``frontend.dashboard.documents.view`` and access to the document.
With ``frontend.dashboard.studies.fullAccess`` on the key every note of the
document is returned. Otherwise the caller gets their own notes, and other
users' notes made in a study session when the study is collaborative and the
caller has a session in it, or when the study is closed and the caller has a
session in it, created it, or is its user (for a review study, the reviewed
student). This is the dashboard's rule. Other users' notes without a study
session are not returned. Drafts are never returned. On an
anonymous note that is not the caller's own, ``userId`` is ``null``. The
functions are ``listDocumentAnnotations`` and ``listDocumentComments`` in
``rest/notes.js``. Creating or changing notes
is not in REST.

REST lookups
------------

Read-only routes that return the ids other calls need.

* ``GET /rest/v1/me`` — any valid API key. Returns
  ``{ "token": { "id", "name", "prefix", "createdAt", "lastUsedAt", "expiresAt" }, "user": { "id", "userName", "firstName", "lastName", "roles" }, "rights": [ ... ] }``.
  ``token`` describes the API key the request was sent with. ``rights`` are the
  rights on the key that the owner still has, which is exactly what the key can
  use. ``lastUsedAt`` is updated at most once a minute per key.
* ``GET /rest/v1/study-templates`` — study templates the caller may create
  studies and assignments from: their own, or all with
  ``frontend.dashboard.studies.fullAccess`` on the key. Needs
  ``frontend.dashboard.studies.view``.
* ``GET /rest/v1/roles`` — role ids and names, for review-assignment mode ``byRole``.
  Any valid API key.

The functions are ``listStudyTemplates`` in ``rest/studies.js``, ``listRoles``
in ``rest/users.js``, and ``describeToken`` in ``utils/apiTokenAuth.js``.

REST assignments
----------------

An assignment collects submissions (the ``assignment`` table, the dashboard's
Assignments page). Review assignments are a different thing, under ``/review-assignments``.
All routes need ``frontend.dashboard.assignments.view``. Functions are in
``rest/assignments.js``.

* ``GET /rest/v1/assignments`` and ``GET /rest/v1/assignments/:id`` — own
  assignments, those shared with the caller (by user or role), or all with
  ``frontend.dashboard.assignments.viewAll``. ``shareWith: { "roles": [ids],
  "users": [ids] }`` is included only on the caller's own assignments, or on all
  of them with ``frontend.dashboard.assignments.viewAll`` (the dashboard's rule
  for ``assignment_share``), so a user an assignment is shared with does not see
  who else it is shared with. The same applies to the assignment returned by
  POST, PATCH, and close.
* ``POST /rest/v1/assignments`` — the owner is the caller. Without ``projectId``
  the assignment goes into the caller's default project (own setting, else the
  system default), as in the dashboard. Fields: ``name``
  (required), ``description``, ``projectId``, ``start``, ``end``,
  ``maxRevisions`` (-1 for unlimited), ``validationConfigurationId`` (a
  validation configuration), ``allowReUpload``, ``notifyOnSubmissionUpload``,
  ``submissionWarning``, and ``shareWith`` with role ids or names and user ids.
* ``PATCH /rest/v1/assignments/:id`` — the same fields. A given ``shareWith``
  replaces the whole share list.
* ``POST /rest/v1/assignments/:id/close`` — no more uploads.
* ``DELETE /rest/v1/assignments/:id`` — only while it has no submissions
  (``errors.rest.assignmentHasSubmissions``); close it otherwise.

Changing, closing, and deleting work on own assignments, or any with
``frontend.dashboard.assignments.edit`` on the key, as in the dashboard.

REST projects
-------------

Functions are in ``rest/projects.js``.

* ``GET /rest/v1/projects`` and ``GET /rest/v1/projects/:id`` — own and public
  projects. Needs ``frontend.dashboard.projects.view`` or
  ``frontend.dashboard.documents.view``.
* ``POST /rest/v1/projects`` — ``{ "name", "description" }``, owned by the caller.
* ``PATCH /rest/v1/projects/:id`` — ``name``, ``description``, ``public: true``
  (publish; cannot be undone), ``closed: true|false``.
* ``DELETE /rest/v1/projects/:id`` — soft-delete. As in the dashboard, this also
  deletes the project's documents and studies.
* ``GET /rest/v1/me/project`` — the caller's current project, ``{ "project" }``:
  the one picked in the dashboard's project picker (``projects.default``), else
  the system default; ``null`` when there is none. New tag sets go there, and
  documents, assignments, and submissions sent without a ``projectId``.
* ``PUT /rest/v1/me/project`` — ``{ "projectId": 7 }`` makes that project current,
  the same setting the dashboard's picker writes. It must be an own or public
  project (``400`` ``errors.rest.invalidProjectId``); a missing id, ``0``, or
  anything but a number or string of digits is ``400``
  ``errors.rest.invalidProjectField``. An open dashboard shows the new
  project after a reload. Both need the same right as reading projects.

Writes need ``frontend.dashboard.projects.view`` and work on own projects only.
Assigning users to a project stays in the dashboard.

REST tag sets
-------------

Functions are in ``rest/tags.js``. Reading needs
``frontend.dashboard.tags.view`` or ``frontend.dashboard.studies.view``; writing
needs ``frontend.dashboard.tags.view`` and works on own tag sets only.

* ``GET /rest/v1/tag-sets`` and ``GET /rest/v1/tag-sets/:id`` — own and public
  tag sets, each with its ``tags``.
* ``POST /rest/v1/tag-sets`` — ``{ "name", "description", "tags": [ { "name", "colorCode", "description" } ] }``.
  ``colorCode`` is one of ``info``, ``warning``, ``success``, ``danger`` (the
  colours the tag model and the dashboard allow); anything else is ``400``
  ``errors.rest.invalidTagSetField``. As in the dashboard, the set goes into the caller's
  current project: their own ``projects.default`` setting (the project picked in
  the dashboard), else the system ``projects.default``. A ``projectId`` in the
  body is ``400`` ``errors.rest.tagSetProjectNotSupported``.
* ``PATCH /rest/v1/tag-sets/:id`` — ``name``, ``description``, ``public: true``
  (publishes the set and its tags; cannot be undone), and ``tags``: entries with
  an ``id`` change that tag, entries without one are added, tags left out are
  deleted.
* ``DELETE /rest/v1/tag-sets/:id`` — deletes the set and its tags.

A field of the wrong type is ``400`` ``errors.rest.invalidTagSetField``.

REST workflows
--------------

Functions are in ``rest/workflows.js``. Reading needs
``frontend.dashboard.workflows.view`` or ``frontend.dashboard.studies.view``;
writing needs ``frontend.dashboard.workflows.view`` and works on own workflows.

* ``GET /rest/v1/workflows`` and ``GET /rest/v1/workflows/:id`` — workflows with
  their ``steps`` in order, each ``{ "id", "name", "stepType", "allowBackward",
  "workflowStepDocument" }``. A step ``id`` is what ``stepDocuments`` and
  ``workflowMapping`` refer to. This is not the shape ``PUT …/steps`` and import
  take (below): it has no ``configuration``, and ``workflowStepDocument`` is a
  step id, not a position. A GET answer sent back unchanged would drop step
  configurations and document links; build the write body from the step list
  below, or copy the workflow.
* ``POST /rest/v1/workflows`` — create a workflow from scratch:
  ``{ "name", "description", "hideInFrontend", "steps" }``, steps as for
  ``PUT …/steps`` (below). Name, description, and at least one step are
  required. The caller owns the new workflow. Answers ``201`` with
  ``{ "workflow" }`` in the shape of ``GET /rest/v1/workflows/:id``. Bad fields
  are ``400`` ``errors.rest.invalidWorkflowField``, bad steps ``400``
  ``errors.rest.invalidWorkflowSteps``.
* ``POST /rest/v1/workflows/:id/copy`` — ``{ "name" }`` optional. Copies the
  workflow and its steps; the caller owns the copy.
* ``POST /rest/v1/workflows/import`` — the dashboard's workflow export file (one
  item, an array, or ``{ "workflows": [...] }``), each with ``workflow_step`` (or
  ``steps``). Expensive request.
* ``PATCH /rest/v1/workflows/:id`` — ``name``, ``description``, ``hideInFrontend``.
* ``PUT /rest/v1/workflows/:id/steps`` — ``{ "steps": [...] }`` replaces all steps,
  only while no study or study template uses the workflow
  (``errors.rest.workflowInUse``); copy it otherwise.
* ``DELETE /rest/v1/workflows/:id`` — only while unused.

A step is ``{ "name", "stepType", "allowBackward", "configuration", "documentFromStep" }``:
``stepType`` 1 annotator, 2 editor, 3 modal, 4 dialogue; ``documentFromStep`` is
the 1-based position of an earlier step whose document this step shows. Import
ignores ``workflowStepDocument`` from the file, because the export drops step
ids and those values point at steps of the source database.

REST configurations
-------------------

Assessment rubrics and criteria, validation schemas, and dialogue plans.
Functions are in ``rest/configurations.js``.

* ``GET /rest/v1/configurations`` and ``GET /rest/v1/configurations/:id`` —
  any valid API key: configurations that are not hidden, and the caller's own.
* ``POST /rest/v1/configurations`` — ``{ "name", "description", "type", "content", "hideInFrontend" }``,
  ``type`` is ``assessment``, ``validation``, or ``dialoguePlan`` (or 0, 1, 2, as
  a number or a string).
* ``PATCH /rest/v1/configurations/:id`` — ``name``, ``description``, ``content``,
  ``hideInFrontend``.
* ``DELETE /rest/v1/configurations/:id`` — only while no assignment, submission,
  or study step uses it (as assessment configuration or as dialogue plan).

Writing needs ``frontend.dashboard.configurations.manage`` and works on own
configurations. That right is granted to admins only, matching the dashboard,
where creating configurations is admin-only; only the REST API checks it. Content is checked by type: an assessment needs ``rubrics``, each with a
``name`` and ``criteria``, each criterion with a ``name`` and ``minPoints`` not
above ``maxPoints``; a validation needs a ``rules`` object; a dialogue plan any
object. Other keys are kept, so files exported from the dashboard stay valid.

REST users
----------

* ``GET /rest/v1/users?email=a@x.org,b@x.org`` or ``?extId=17,18`` — look up
  users by exact email or external id, at most 100 keys per request (``400``
  ``errors.rest.userLookupTooMany``). Email matching is exact, including case.
  Returns ``{ "users": [ { "id", "roles" } ] }`` (each role once), plus the
  ``email`` or ``extId`` the caller asked with. Names are not returned: a script needs only the id, and an
  AI agent using a key gets no personal data it did not already send.

A key needs at least one of ``backend.socket.user.getUsers.student``,
``backend.socket.user.getUsers.mentor``, or ``backend.socket.user.getUsers.all``
(the "Users" group of the key form). Without any of them the route is ``403``
``errors.rest.missingTokenRight``, like every other feature route, before the
query is checked.

There is no route that lists all users. A request without ``email`` or
``extId`` is ``400`` ``errors.rest.userLookupRequired``. A user is returned only when the key and its owner hold
``backend.socket.user.getUsers.<role>`` for one of that user's roles, or
``backend.socket.user.getUsers.all``. Users the caller may not see are left out
without an error. The function is ``findUsers`` in ``rest/users.js``.

The key is rejected if the owner is guest-only, even if it was not revoked.

Error keys live under ``errors.rest.*`` in ``utils/modules/i18n/*/errors.json``.
