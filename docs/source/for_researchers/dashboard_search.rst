Searching and Filtering Tables
==============================

Large tables in the dashboard are searched and filtered on the server, so they stay fast with
thousands of entries. This page explains how to use the search bar above these tables, how to
select several values at once, how to find empty values, and how to select rows.

.. contents:: On this page
   :local:
   :depth: 2

-----

The search bar
--------------

The search bar does two things at the same time:

**Free text.** Type any text and the table shows the rows where one of the visible columns
contains it (upper/lower case does not matter). The text is matched as one piece:
``final review`` finds *"Final Review 2025"*, but not *"review (final)"*.

**Filters.** A filter is shown as a small grey chip that reads like a sentence, e.g.
*Status is Running*, *Service is not empty* or *Sessions ≥ 3*. Each filter checks one column.
Hover a chip to see the same filter as text (``state:=running``), which is what you can type
or copy.

Free text and all filters are combined: a row is shown only if it matches **all** of them.

Adding a filter with the mouse
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

#. Click into the search bar. A list of the columns you can filter appears.
#. Pick a column, e.g. *Status*.
#. Pick an operator, e.g. *= is*. (For some columns there is only one operator; it is chosen
   for you.)
#. Pick a value from the list (*Running*), or type it and press :kbd:`Enter`. For dates you can
   use the calendar or type ``YYYY-MM-DD``.

The chip appears and the table updates.

- **Add another value** to a filter: pick the same column again (it says *add another value*)
  and choose a second value. The two are combined into one chip, see below.
- **Change** a filter: click on the chip. It turns into text you can edit; press :kbd:`Enter`.
- **Remove** a filter: click the **×** on the chip, or press :kbd:`Backspace` in an empty search bar.
- **Remove everything**: click the **×** button on the right of the search bar.
- **Copy** the whole search: click the clipboard button. You get a text such as
  ``state:=running sessions:>=3 review`` that you can paste into the search bar again later,
  or send to a colleague.

Typing a filter
~~~~~~~~~~~~~~~

Filters can also be typed or pasted as ``column:operator value``:

.. code-block:: text

    state:=running
    sessions:>=3
    createdAt:>=2025-01-01
    collab:=yes
    name:~"my study"

``column`` is the internal name of the column (``state`` for *Status*). The easiest way to find
it: add the filter once with the mouse and then copy the query. Put the value in quotes when it
contains spaces. If the operator is left out (``state:running``), *is* (``=``) is used; for text
columns *contains* (``~``) is used.

-----

Filter operators
----------------

.. list-table::
   :header-rows: 1
   :widths: 10 25 65

   * - Operator
     - Shown as
     - Meaning
   * - ``=``
     - is / on
     - Exactly this value (for dates: on this day)
   * - ``!=``
     - is not
     - Anything except this value
   * - ``>`` ``>=`` ``<`` ``<=``
     - greater / less (or equal), after / before
     - Numbers and dates. Dates are compared by day:
       ``createdAt:>2025-03-01`` means *from March 2nd on*.
   * - ``~``
     - contains
     - Text: the cell contains this text (``name:~draft`` finds *"Draft 2"* and *"old draft"*).
       List: the cell contains all items of the list.
   * - ``%``
     - is any of
     - The cell has **at least one** of the values. Use this to select several values at once:
       pick *is any of* and type the values separated by commas (``running, closed``).

Which operators are offered depends on the column:

.. list-table::
   :header-rows: 1

   * - Column type
     - Examples
     - Operators
   * - Text
     - Name, first/last name, roles
     - ``~`` (default), ``=``, ``!=``, ``%``
   * - Number
     - ID, Sessions, Session limit
     - ``=``, ``!=``, ``>``, ``>=``, ``<``, ``<=``, ``%``
   * - Date
     - Created, Last change
     - ``=``, ``>``, ``>=``, ``<``, ``<=``, ``%``
   * - Yes / No
     - Collaborative, Resumable, Public
     - ``=``, ``!=``, ``%``
   * - Choice from a list
     - Status, Assignment
     - ``=``, ``!=``, ``%``

Some tables offer fewer operators for a column, e.g. *Assignment* in the Assignment wizard only
has ``%``.

-----

Several values at once: lists
-----------------------------

The easiest way: add the same column again. Picking *Status = running* and then
*Status = closed* gives **one** chip, *Status is Running or Closed*, which shows rows with
either value. The same works when you type ``state:=running state:=closed``.

.. list-table:: Adding a second value to a column that already has a chip
   :header-rows: 1
   :widths: 30 30 40

   * - Chip
     - Added
     - Result
   * - ``= A``
     - ``= B``
     - ``% [A, B]``: A **or** B
   * - ``% [A, B]``
     - ``= C``
     - ``% [A, B, C]``
   * - ``!= A``
     - ``!= B``
     - ``!= [A, B]``: neither A nor B
   * - anything else (e.g. ``≥ 3`` and then ``< 10``, or *contains*)
     -
     - the new filter replaces the old one

You can also write several values in square brackets, separated by commas:

.. code-block:: text

    state:%[running,closed]
    id:%[12,15,31]
    createdAt:%[2025-03-01,2025-03-08]

.. tip::

    When you type the whole filter at once (``column:operator value``), write the list
    **without spaces**, or put it in quotes when a value contains a space:
    ``state:%"[running, not started]"``. After picking the column and operator with the mouse,
    you only type the value, and spaces after the commas are fine: ``running, closed``.

**For selecting several values you almost always want** ``%`` (*is any of*):
``state:%[running,closed]`` shows the studies that are running **or** closed.

A list works with ``=``, ``!=``, ``~`` and ``%``, and each of them reads the list differently:

.. list-table::
   :header-rows: 1
   :widths: 20 80

   * - Filter
     - Shows rows whose cell ...
   * - ``%[a, b]``
     - contains **a or b** (at least one of them)
   * - ``!=[a, b]``
     - contains **neither a nor b**
   * - ``=[a, b]``
     - contains **exactly a and b**, nothing else
   * - ``~[a, b]``
     - contains **a and b**; other values are allowed too

``=`` and ``~`` with a list only make sense for columns that can hold several values in one
cell (like *Roles*: ``student, tutor``). On a column with one value per row, like *Status*,
``=[running, closed]`` finds **nothing**, because no study is running and closed at the same
time.

Example 1: a column with one value per row
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

Five studies with this *Status*:

.. list-table::
   :header-rows: 1

   * - Study
     - Status
   * - A
     - running
   * - B
     - running
   * - C
     - closed
   * - D
     - ended
   * - E
     - not started

.. list-table:: What each filter shows
   :header-rows: 1
   :widths: 40 15 45

   * - Filter
     - Shows
     - Why
   * - ``state:=running``
     - A, B
     - Status is *running*
   * - ``state:!=running``
     - C, D, E
     - Status is anything else
   * - ``state:%[running,closed]``
     - A, B, C
     - Status is *running* **or** *closed*
   * - ``state:!=[running,closed]``
     - D, E
     - Status is neither
   * - ``state:=[running,closed]``
     - *(nothing)*
     - A study has only one status, it cannot be exactly both

Example 2: a column with several values per row
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

Six users with these *Roles* (as in the reviewer step of the Assignment wizard):

.. list-table::
   :header-rows: 1

   * - User
     - Roles
   * - Anna
     - student
   * - Ben
     - student, tutor
   * - Carla
     - tutor
   * - David
     - *(no role)*
   * - Eva
     - admin
   * - Finn
     - admin, student, tutor

.. list-table:: What each filter shows
   :header-rows: 1
   :widths: 40 25 35

   * - Filter
     - Shows
     - Why
   * - ``rolesNames:%[student,tutor]``
     - Anna, Ben, Carla, Finn
     - has student **or** tutor (or both)
   * - ``rolesNames:~[student,tutor]``
     - Ben, Finn
     - has student **and** tutor; more roles are fine
   * - ``rolesNames:=[student,tutor]``
     - Ben
     - has **exactly** student and tutor, nothing else
   * - ``rolesNames:!=[student,tutor]``
     - David, Eva
     - has neither student nor tutor
   * - ``rolesNames:%[student,null]``
     - Anna, Ben, David, Finn
     - has student, **or** has no role at all
   * - ``rolesNames:=null``
     - David
     - has no role
   * - ``rolesNames:!=null``
     - Anna, Ben, Carla, Eva, Finn
     - has at least one role
   * - ``rolesNames:~stud``
     - Anna, Ben, Finn
     - text *contains* "stud" (no list: part of a word is enough)

The order inside a list does not matter: ``[tutor, student]`` is the same as
``[student, tutor]``.

-----

Empty values: ``null``
----------------------

To find rows where a column is **empty** (no value, no role, no group, ...), use the word
``null`` as the value. ``[]`` (an empty list) means the same.

.. code-block:: text

    lastName:=null              users without a last name
    lastName:!=null             users with a last name
    rolesNames:%[student,null]  role student, or no role at all
    rolesNames:!=[admin,null]   users with a role, but not admin

Rules:

- ``null`` works with ``=``, ``!=``, ``~`` and ``%``, for text, number, yes/no and choice columns.
  It does not work for dates.
- With ``%`` and ``!=`` you can mix ``null`` and values: ``%[1, null]`` = *1 or empty*,
  ``!=[1, null]`` = *neither 1 nor empty*.
- With ``=`` and ``~`` you cannot mix them: ``=[1, null]`` is rejected, because a cell cannot be
  *1* and *empty* at the same time. Use ``%[1, null]`` instead.

-----

More examples
-------------

.. list-table::
   :header-rows: 1
   :widths: 45 55

   * - Search
     - Shows
   * - ``sessions:>=3``
     - studies with at least 3 sessions
   * - ``sessions:=0``
     - studies without sessions
   * - ``createdAt:=2025-03-14``
     - created on that day (whole day)
   * - ``collab:=yes``
     - collaborative studies (``no``, ``true`` / ``false`` and ``1`` / ``0`` work too)
   * - ``id:%[4,8,15]``
     - exactly these three entries
   * - ``state:%"[running, not started]" tutorial``
     - running or not yet started studies whose visible text contains *tutorial*

-----

Selecting rows
--------------

Tables that are used to choose entries (*Manage Studies*, the Assignment and Publish
Assessment wizards) have a checkbox in front of every row.

- **Single rows**: tick the checkbox of a row, or click the row.
- **All matching rows**: tick the checkbox in the header. This selects **every row that matches
  the current search and filters**, also on the other pages, not only the rows you see. The
  counter under the table shows how many are selected, e.g. *"240 of 240 selected"*.
- **All except a few**: after selecting all, untick single rows. The header checkbox then shows
  a dash and the counter goes down (*"238 of 240 selected"*). Click the header checkbox again to
  select all again; click once more to clear the selection.
- **Changing the search or a filter clears the selection**, because a different search matches
  different rows. So filter first, then select.

A typical workflow: filter until only the rows you want are listed
(e.g. ``state:%[closed,ended]``), tick the header checkbox, and run the action.

-----

Pages and updates
-----------------

- Choose how many rows a page shows at the bottom of the table (10, 25, 50, 100 or **All**).
  With *All* the table loads more rows while you scroll.
- Click a column header to sort by it; click again to reverse the order.
- The table updates by itself when you or others add, change or delete entries. If changes by
  others would move the rows you are looking at, a bar *"... new entries available — click to
  load"* or *"Table updated — click to refresh"* appears above the table instead, so the rows do
  not jump while you read. Click it to load the changes.
