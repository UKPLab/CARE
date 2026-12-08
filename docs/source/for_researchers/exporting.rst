Exporting Data
===================

In this chapter we cover the basics of exporting data for research, as well as the used data formatting.
Generally, there are two types of data that can be exported from CARE: the inline commentary data including
highlight texts, comment texts and metadata, as well as the behavioral user data including interaction with
certain UI elements, PDF page scrolling, comment revisioning etc.


Exporting Inline Commentary
---------------------------

How to export
~~~~~~~~~~~~~
In general, you can export all inline commentary data that

    * was created on a document that you uploaded (you are the owner)
    * was created by anyone including the NLP assistance replies
    * was created in studies or in regular reading mode
    * was *not* deleted
    * was *not* left in draft mode (never submitted after initial selection)

.. note::
    In the future, the data export feature will be extended to allow the configuration of which type of data should
    be exported including the export of draft or deleted annotations. If you need such annotations, you would
    currently need to access the "annotation" and "comment" table of the :doc:`database <../for_developers/backend/database>`.

To realize an export, you have two options:

    1. Access a document, press on the "..." button in the topbar on the right and click "Export annotations".
    2. In the dashboard Document component, press the button "Export all" at the top right of the documents table.

In case there are no inline commentary on the given documents, no data will be downloaded. In case of an error an
error message is prompted to the user.

Data format
~~~~~~~~~~~

The result of an export are one to two ``.json`` files for each documents. The hash in the downloaded file name indicates
the document, which is identical to the document URL. If the document has highlights, the first file ending in
``_annotations.json`` contains these highlights with associated comments and replies. If the document posses document
comments, i.e. comments unanchored to a span, a second file terminating in ``_notes.json`` is provided containing these
notes with all potential replies.

An example for the structure of the annotation export file looks as follows:

.. code-block:: javascript

    [
        {
        "text": "<highlighted span>",
        "id": 1,
        "documentId": 1,
        "createdAt": "2023-02-21T15:21:19.802Z",
        "updatedAt": "2023-02-21T15:21:21.478Z",
        "studySessionId": null,
        "userId": "guest",
        "tag": "Strength",
        "studyId": null,
        "comment": {
          "id": 1,
          "text": null,
          "documentId": 1,
          "createdAt": "2023-02-21T15:21:19.808Z",
          "updatedAt": "2023-02-21T15:21:21.481Z",
          "studySessionId": null,
          "userId": "guest",
          "tags": [],
          "annotationId": 1,
          "parentCommentId": null,
          "studyId": null,
          "replies": [
            ...
          ]
        }
      },
      ...
    ]

The comment field contains the top-level comment of an annotation, whereas the replies to that comment
are provided as a list under ``replies``. Each of the replies follows the same structure as the top comment,
hereby allowing for fully reply trees.


Data post-processing
~~~~~~~~~~~~~~~~~~~~

Depending on your use case, you should consider different filtering strategies.

**Filtering by study**
To get all annotations of a specific study, you can simply filter for the studyId:

.. code-block:: python

    # data holds list of parsed json objects
    # we are interested in the study with id 1
    study_annotations = [d for d in data if d["studyId"] == 1]


**Filtering by user**
To get all annotations of a specific user, you can simply filter by the userId field:

.. code-block:: python

    # data holds list of parsed json objects
    # we are interested in the user with id 1
    user_annotations = [d for d in data if d["userId"] == 1]


Exporting Behavioral User Data
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

Behavioral user data is sensitive and therefore only accessible to administrators. To export this data after logging
in as admin to the system, simply access the "User Statistics" view of the dashboard and click on "Export as CSV" or
"Export as JSON" above the user table.

The resulting stats export structure is illustrated by the following example:

.. code-block:: javascript

    [
      {
        "id": 1,
        "action": "routeStep",
        "data": "{\"from\":\"/\",\"to\":\"/dashboard\"}",
        "userId": 1,
        "timestamp": "2023-02-23T15:57:08.693Z",
        "deleted": false,
        "deletedAt": null,
        "createdAt": "2023-02-23T15:57:08.693Z",
        "updatedAt": "2023-02-23T15:57:08.693Z"
      },
      {
        "id": 7,
        "action": "openUploadModal",
        "data": "{}",
        "userId": 1,
        "timestamp": "2023-02-23T15:57:33.065Z",
        "deleted": false,
        "deletedAt": null,
        "createdAt": "2023-02-23T15:57:33.065Z",
        "updatedAt": "2023-02-23T15:57:33.065Z"
      },
      {
        "id": 9,
        "action": "actionClick",
        "data": "{\"action\":\"accessDoc\",\"params\":{...}]}}",
        "userId": 1,
        "timestamp": "2023-02-23T15:57:48.734Z",
        "deleted": false,
        "deletedAt": null,
        "createdAt": "2023-02-23T15:57:48.734Z",
        "updatedAt": "2023-02-23T15:57:48.734Z"
      },
      {
        "id": 10,
        "action": "routeStep",
        "data": "{\"from\":\"/dashboard/documents\",\"to\":\"/document/...\"}",
        "userId": 1,
        "timestamp": "2023-02-23T15:57:49.446Z",
        "deleted": false,
        "deletedAt": null,
        "createdAt": "2023-02-23T15:57:49.446Z",
        "updatedAt": "2023-02-23T15:57:49.446Z"
      },
      {
        "id": 11,
        "action": "pdfPageVisibilityChange",
        "data": "{\"documentId\":2,\"readonly\":false,\"visibility\":{\"pageNumber\":1,\"isVisible\":true,\"offset\":17.5},\"studySessionId\":null}",
        "userId": 1,
        "timestamp": "2023-02-23T15:57:49.854Z",
        "deleted": false,
        "deletedAt": null,
        "createdAt": "2023-02-23T15:57:49.854Z",
        "updatedAt": "2023-02-23T15:57:49.854Z"
      },
      {
        "id": 14,
        "action": "annotatorScrollActivity",
        "data": "{\"documentId\":2,\"scrollTop\":510,\"scrollHeight\":2872,\"clientHeight\":780}",
        "userId": 1,
        "timestamp": "2023-02-23T15:57:51.141Z",
        "deleted": false,
        "deletedAt": null,
        "createdAt": "2023-02-23T15:57:51.141Z",
        "updatedAt": "2023-02-23T15:57:51.141Z"
      },
      {
        "id": 15,
        "action": "pdfPageVisibilityChange",
        "data": "{\"documentId\":2,\"readonly\":false,\"visibility\":{\"pageNumber\":2,\"isVisible\":true,\"offset\":1436.5},\"studySessionId\":null}",
        "userId": 1,
        "timestamp": "2023-02-23T15:57:51.307Z",
        "deleted": false,
        "deletedAt": null,
        "createdAt": "2023-02-23T15:57:51.307Z",
        "updatedAt": "2023-02-23T15:57:51.307Z"
      },
      ...
    ]

Each interaction is associated with a type ``action`` and metadata ``data`` that fully describes the performed user
action at a point in time ``timestamp``. Based off of these traces, you can infer higher level event sequences and
analyze usage timings.

``timestamp`` is the time the server received the event. ``data.clientTimestamp`` is the time it happened in the
browser, in milliseconds since 1 January 1970 (Unix time). Prefer it for timing, as events sent during a short
connection drop arrive later. Frequent actions (``mouseMove``, ``annotatorScrollActivity``, ``pdfPageVisibilityChange``,
``pdfPageResizeChange``, ``sidebarResize``) are written in batches, so a server crash can lose the last of them. All
other actions are saved right away.

The most important action types include:

    * ``routeStep``: indicating the user navigated to a different route in the app, e.g. accessing a document
    * ``windowFocusChange``: indicating that the CARE window lost (``focused: false``) or regained (``focused: true``)
      focus, e.g. the user clicked into another application or browser tab. When focus returns, ``duration`` gives the
      milliseconds spent outside the window. If no ``tabVisibilityChange``
      with ``hidden: true`` falls in between, CARE stayed visible while the user worked in another window.
    * ``openModal``: indicating the user opened a modal of the type specified in the parameters
    * ``actionClick``: indicating the user clicked a button in a table with details of the button and table row
    * ``pdfPageVisibilityChange``: indicating that a page particular page was rendered or underendered on the user's screen.
      This is accompanied with a page number and the vertical offset of the page start to contextualize the next following action type.
    * ``annotatorScrollActivity``: indicating that a user scrolled within the PDF (provided in 500ms resolution) with a relative
      offset in the PDF. This is accompanied with ``scrollTop``, the total ``scrollHeight`` and the visible
      ``clientHeight``; the visible part runs from ``scrollTop`` to ``scrollTop + clientHeight``.
    * ``lookBackPanelVisibilityChange``: indicating that the annotations or the assessment of an earlier study step appeared in
      or disappeared from the sidebar. This is accompanied with the earlier step, the kind of content, whether it is now
      visible, and the step the user is on.
    * ``studyPaneMouseChange`` and ``studyPaneClick``: indicating that the mouse entered or left the document of a study step,
      or clicked in it, while an earlier step is shown next to or instead of the current one. The sidebar does not count
      as the document. This is accompanied with the step of the document, the step the user is on, and for
      ``studyPaneMouseChange`` whether the mouse is now inside. The time between inside and outside is how long the mouse was in
      that document. Going to another window or browser tab also counts as outside.
    * ``clickTopBarButton`` and ``clickCardButton``: indicating the user clicked a button. In a study, ``props.key`` says
      which one: ``studyPane.strip`` (showing or hiding the workflow bar), ``studyPane.tab`` (a step in the workflow bar),
      ``studyPane.split`` and ``studyPane.flip`` (opening and swapping a split view), ``studyNav.previous`` and
      ``studyNav.next``, and ``studyInstructions.open`` (showing the study description again).

**Filtering by study session and step**
Events logged during a study carry the study IDs in ``data``:

    * ``studySessionId``: the study session the event belongs to
    * ``studyStepId``: the step of the part of the page where the event happened, e.g. an earlier step shown next to
      the current one
    * ``currentStudyStepId``: the step the study session was on at that time

An event that happened outside a study, or where an ID is not known, does not contain that key. Mouse movements and
tab and window focus changes carry ``studySessionId`` and ``currentStudyStepId``. Route changes (``routeStep``) into a study do not, as
they are logged before the study session is loaded.

.. code-block:: python

    import json

    # stats holds the list of exported rows; data may be a JSON string or an object
    # we are interested in the study session with id 7
    def row_data(row):
        return json.loads(row["data"]) if isinstance(row["data"], str) else row["data"]

    session_rows = [s for s in stats if row_data(s).get("studySessionId") == 7]
