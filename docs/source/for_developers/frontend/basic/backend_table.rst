Backend Table
=============

``BackendTable`` (``frontend/src/basic/BackendTable.vue``) is a table whose rows are paged,
sorted, searched and filtered **on the server**. It takes the same ``columns`` and ``buttons`` as
:doc:`BasicTable <table>`, but the rows do not come from the Vuex store: the table asks the backend
for one page at a time (``queryTable`` socket) and keeps that page live while it is open.

Use it for lists that can grow large (studies, sessions, submissions, tag sets, ...). Use
``BasicTable`` with ``subscribeTable`` for small tables that can be loaded completely.

.. contents:: On this page
   :local:
   :depth: 1

-----

Quick start
-----------

**1. Backend: make the model an auto table**

.. code-block:: javascript

    // backend/db/models/example_table.js
    class ExampleTable extends MetaModel {
        static autoTable = true;
    }

That is all the backend needs for paging, sorting, free-text search and live updates. Which rows
and columns a user may see follows the usual access rules (:doc:`../../backend/right_management`).

**2. Frontend: add the table to your component**

.. code-block:: html

    <BackendTable
      ref="exampleTable"
      table="example_table"
      :columns="columns"
      :options="options"
      :buttons="buttons"
      :query-filter="queryFilter"
      @action="action"
    />

.. code-block:: javascript

    import BackendTable from "@/basic/BackendTable.vue";
    import {dashboardRowAction} from "@/basic/dashboard/actions.js";
    import {DEFAULT_DASHBOARD_TABLE_OPTIONS} from "@/basic/dashboard/constants.js";

    export default {
      name: "ExampleTable",
      components: {BackendTable},
      // No subscribeTable for this table: BackendTable loads its own rows.
      data() {
        return {
          // Keep options in data(): the table writes pagination.total into it.
          options: {
            ...DEFAULT_DASHBOARD_TABLE_OPTIONS,
            pagination: {serverSide: true, itemsPerPage: 10, total: 0},
            search: true,
            sort: {column: "createdAt", order: "DESC"},
          },
        };
      },
      computed: {
        columns() {
          return [
            {name: this.$t("common.name"), key: "name", sortable: true},
            {name: this.$t("common.createdAt"), key: "createdAt", type: "datetime", sortable: true},
          ];
        },
        // Fixed conditions of this table, e.g. the current project
        queryFilter() {
          return [{key: "projectId", value: this.projectId}];
        },
        buttons() {
          return [dashboardRowAction("edit", {title: this.$t("common.edit"), action: "edit"})];
        },
      },
      methods: {
        action(data) {
          if (data.action === "edit") {
            // data.params is the row
          }
        },
      },
    };

The table now loads its first page, pages / sorts / searches on the server, and applies inserts,
updates and deletes made by anyone while it is open.

.. tip::

    Examples to copy from: ``components/dashboard/Tags.vue`` (small, with search chips),
    ``components/dashboard/Study.vue`` (scope, enum chips, many buttons) and
    ``components/dashboard/study/ManageStudiesModal.vue`` (selection and bulk actions).

-----

Props and options
-----------------

Props
~~~~~

- ``table`` *(required)*: name of the auto table, e.g. ``"study"``.
- ``columns`` *(required)*, ``buttons``, ``maxTableHeight``: as in ``BasicTable`` (see :doc:`table`).
- ``options``: see below.
- ``queryFilter``: fixed conditions for this table, see :ref:`backend-table-filter`.
- ``queryScope``: a named row rule defined in the model, see :ref:`backend-table-scope`.
- ``queryFilterSchema``: the filter chips of the search bar, see :ref:`backend-table-search`.
- ``querySearchColumns``: columns the free-text search may match in this table.
- ``enrichRow``: function ``(row) => newRow`` that prepares a row for display (badges, labels).
- ``modelValue``: the selected rows (``v-model``) when ``options.selectableRows`` is set.

Options
~~~~~~~

- ``pagination``: ``{serverSide: true, itemsPerPage: 10, total: 0}``. ``itemsPerPage: 0`` starts
  in *All* (infinite scroll).
- ``search``: ``true`` shows the search bar.
- ``sort``: initial sort, ``{column: "createdAt", order: "DESC"}``. Default is ``id``.
- ``selectableRows`` / ``singleSelect``: show checkboxes, see :ref:`backend-table-selection`.
- ``striped``, ``hover``, ``bordered``, ``borderless``, ``small``: styling, as in ``BasicTable``.

Events and methods
~~~~~~~~~~~~~~~~~~

- ``@action``: ``{action, params}`` when a row button is clicked; ``params`` is the row.
- ``@selectionChange``: the selection changed.
- ``refetchCurrentWindow()`` (via ``ref``): reload the rows on screen. Call it when something the
  rows depend on changed without a write to this table.
- ``getSelection()``: the current selection, see :ref:`backend-table-selection`.

.. note::

    ``sortable`` columns are sorted on the server by ``sortKey`` (or ``key``). That must be a
    column of the model or a sort column declared in the model (see :ref:`backend-table-derived`),
    otherwise the table is sorted by ``id``. For a ``badge`` column, point ``sortKey`` at the raw
    value: ``{key: "user", type: "badge", sortKey: "creator_name"}``.

-----

Showing rows
------------

``enrichRow`` turns a server row into a display row. Keep the raw fields on the row: button
filters and ``sortKey`` use them.

.. code-block:: javascript

    methods: {
      enrichRow(row) {
        return {
          ...row,
          published: {text: row.public ? "yes" : "no", class: row.public ? "bg-success" : "bg-secondary"},
        };
      },
    },

.. code-block:: html

    <BackendTable table="tag_set" :enrich-row="enrichRow" ... />

.. warning::

    Sorting, search and filters run on the server and never see enriched fields. If users should
    sort or filter by a computed value, compute it in the model (see :ref:`backend-table-derived`).

.. _backend-table-filter:

Restricting rows: ``queryFilter``
---------------------------------

``queryFilter`` has the fixed conditions of the table, in the same format as the ``filter`` of
``subscribeTable``. Items are combined with AND and can only narrow the rows a user may see.

.. code-block:: javascript

    queryFilter() {
      return [
        {key: "projectId", value: this.projectId},     // projectId = ...
        {key: "template", value: false},               // template = false
        {key: "workflowId", values: [1, 2]},           // workflowId is 1 or 2
      ];
    },

When the value changes, the table goes back to page 1 and reloads.

.. _backend-table-scope:

Rows a filter cannot express: ``queryScope``
--------------------------------------------

If the rows depend on other tables or on user rights (*"studies I run, unless I have full
access"*), the model defines a named scope and the component only passes its parameters:

.. code-block:: html

    <BackendTable table="study" :query-scope="{dashboard: true}" ... />

.. code-block:: javascript

    // backend/db/models/study.js
    static async getQueryTableScopeFilter(scope, ctx = {}) {
        if (!scope?.dashboard) {
            return null;                       // no restriction
        }
        if (await ctx.hasAccess("frontend.dashboard.studies.fullAccess")) {
            return null;
        }
        return {userId: ctx.userId};           // Sequelize WHERE fragment
    }

If the scope parameters are invalid, **throw** a ``TranslatableError``. Returning ``null`` would
show all rows.

-----

.. _backend-table-search:

Search bar and filter chips
---------------------------

With ``options.search: true`` the table shows a search bar. Users can type free text and add
filter chips such as ``Status = running`` or ``Sessions >= 3``. How users work with it is
described in :doc:`../../../for_researchers/dashboard_search`.

Free text works without any setup. Optionally restrict it to the columns the table shows:

.. code-block:: html

    <BackendTable table="tag_set" :query-search-columns="['name', 'creator_name']" ... />

Adding a filter chip
~~~~~~~~~~~~~~~~~~~~

A chip is declared in two places with the same key and type: the model says what the server
accepts, the component says what the search bar offers. The server drops everything that is not
declared in the model.

.. code-block:: javascript

    // 1. backend/db/models/study.js
    static async getQueryTableFilterColumns(ctx = {}) {
        return {
            createdAt: {type: "date"},
            collab: {type: "boolean"},
            limitSessions: {type: "numeric"},
            state: {type: "enum", values: ["running", "closed"]},
        };
    }

.. code-block:: javascript

    // 2. the component
    computed: {
      filterSchema() {
        return {
          createdAt: {label: this.$t("common.createdAt"), type: "date"},
          collab: {label: this.$t("studies.columns.collaborative"), type: "boolean"},
          limitSessions: {label: this.$t("studies.columns.sessionLimit"), type: "numeric"},
          state: {
            label: this.$t("common.status"),
            type: "enum",
            options: [
              {value: "running", label: this.$t("common.running")},
              {value: "closed", label: this.$t("common.closed")},
            ],
          },
        };
      },
    },

.. code-block:: html

    <BackendTable table="study" :query-filter-schema="filterSchema" ... />

The ``type`` decides how the value is entered and which operators are offered:

- ``text``: ``~`` (contains), ``=``, ``!=``, ``%``
- ``numeric``: ``=``, ``!=``, ``>``, ``>=``, ``<``, ``<=``, ``%``
- ``date``: ``=``, ``>``, ``>=``, ``<``, ``<=``, ``%``
- ``boolean``: ``=``, ``!=``, ``%``
- ``enum``: ``=``, ``!=``, ``%``, the value is picked from ``options``

Optional keys:

- ``operators`` (both sides): offer fewer operators, e.g. ``operators: ["%"]``. For numbers there
  are ready-made lists ``NUMERIC_OPERATORS`` and ``NUMERIC_OPERATORS_NE`` (with ``!=``) in
  ``@/basic/table/searchTokens.js`` and ``backend/utils/helper/queryTableColumnFilters.js``.
- ``field`` (model): column to filter on when it differs from the chip key.
- ``sql`` (model): SQL expression to filter on when the value is not a column, e.g. a count or a
  name from another table.

.. note::

    Operators and types are shared by all tables. A **new operator or type** is a change to the
    search bar itself: ``frontend/src/basic/table/searchTokens.js`` and
    ``backend/utils/helper/queryTableColumnFilters.js`` (``buildCondition``).

The search bar has a slot for extra buttons: ``<template #additional-buttons>...</template>``
inside ``<BackendTable>``.

-----

.. _backend-table-derived:

Computed columns
----------------

Values that come from other tables (a session count, an owner name) are added to each row by the
model (*injects*). They arrive like normal columns and can be shown and searched.

.. code-block:: javascript

    // backend/db/models/study.js
    static async getQueryTableInjects(ctx) {
        return [
            // row.sessions = number of sessions of this study
            {type: "count", table: "study_session", by: "studyId", as: "sessions"},
            // row.firstName / row.lastName from the user of this study
            {type: "parent", table: "user", by: "userId", fields: ["firstName", "lastName"]},
        ];
    }

To make such a column **sortable**, declare the SQL for it as a sort column. The key is the
``sortKey`` of the column:

.. code-block:: javascript

    // backend/db/models/tag_set.js
    static async getQueryTableSortColumns(ctx = {}) {
        return {
            tagCount: {sql: '(SELECT COUNT(*)::int FROM "tag" WHERE "tag"."tagSetId" = "tag_set"."id")'},
        };
    }

The expression must never return ``NULL`` (use ``COALESCE``). ``tag_set.js`` is a complete example
of injects, sort columns and chips on one model.

.. note::

    Live updates need no setup. The one exception: if rows show data of **another table** (a tag
    count on a tag set), that table's model has to say which rows to refresh when it changes:

    .. code-block:: javascript

        // backend/db/models/tag.js: a changed tag refreshes its tag set row
        static getCompanionBroadcasts(rows, operation) {
            const tagSetIds = [...new Set(rows.map((row) => row.tagSetId).filter((id) => id != null))];
            return tagSetIds.length
                ? [{table: "tag_set", rows: tagSetIds.map((id) => ({id})), operation: "update"}]
                : [];
        }

-----

.. _backend-table-selection:

Selection and bulk actions
--------------------------

With ``options.selectableRows: true`` the table shows checkboxes. The header checkbox means
*every row the current search matches*, not only the rows on the page. Get the selection with
``getSelection()`` and send it to the backend as it is:

.. code-block:: javascript

    this.$socket.emit("studyBulkClose", {selection: this.$refs.studyTable.getSelection()}, callback);

On the backend, turn it into ids with ``resolveSelectionIds``. It applies the user's read access
again, so a client cannot select rows it could not list:

.. code-block:: javascript

    async bulkClose(data, options) {
        const ids = await this.resolveSelectionIds("study", data.selection, options.transaction);
        // check write access for the ids, then do the work
    }

``resolveSelectionIds`` only checks **read** access. Filter the ids with the write rules too
(``getWriteFilter``), as ``resolveBulkStudyIds`` in ``backend/webserver/sockets/study.js`` does.

In multi-step modals the table is unmounted when the user moves on. Keep a copy of the selection
and restore it with the helpers in ``frontend/src/basic/table/emptySelection.js``
(``emptySelection``, ``cloneSelection``, ``selectionRestoreInfo``, ``applySavedSelection``).
``ManageStudiesModal.vue`` shows how.

-----

Common problems
---------------

- ``<name> is not an autoTable``: the model needs ``static autoTable = true``.
- A chip does nothing: key, type or operator is missing in ``getQueryTableFilterColumns``, an
  ``enum`` value is not in ``values``, or the user may not read that column. The server drops such
  chips silently.
- A column does not sort: its ``sortKey`` is not a model column and not in
  ``getQueryTableSortColumns``.
- A computed value is stale after a change elsewhere: add ``getCompanionBroadcasts`` or call
  ``refetchCurrentWindow()``.
