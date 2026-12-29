Assessments
===========

The **Assessments** dashboard manages the assessments that studies grade with: criteria with their scoring options,
rubrics that combine criteria, and assessments that combine rubrics.

.. note::

   This guide is for researchers. The technical reference is :doc:`Versioned Assessments <../for_developers/backend/assessments>`.

Versions
--------

Criteria, rubrics and assessments are versioned. A version never changes after it is created: **Create New Version**
copies it so you can change the copy. A rubric pins the exact criterion versions it uses, and an assessment pins the
exact rubric versions, so a study always grades with the content it was set up with.

- **Versions** lists all versions of an item; **View** opens one read-only.
- **Delete** removes a version from the lists. A version that is still used (by a study, a study template, a trigger,
  or a newer rubric or assessment) cannot be deleted; the message names what uses it.
- The **Status** column shows *In use* (a study uses it), *Referenced* (only templates, triggers or other versions
  use it) or *Not in use*.

Overview
--------

The **Overview** button (info icon) of an assessment, rubric or criterion, also offered for each version under
**Versions**, shows everything that version contains as a read-only tree: its details and, in the configured order, its
rubrics, criteria and scoring options. It shows exactly the versions it uses, never newer ones.
Click a row to open or close it, or use **Expand All** and **Collapse All**. With the keyboard,
the arrow keys move through the tree and open or close rows, Home and End jump to the first and last visible row, and
Enter or Space toggles a row. Texts are shown in the interface language, with the fallback described below.

Languages
---------

Names and descriptions can be written in English, German and French. Every name and description field has its own
**Translate** flag selector above it, so the fields can show different languages; the label and the placeholder name
the selected language. Switching never loses text. A name needs text in at least one language. Where a translation is
missing, CARE shows the English text, or else the first available language in the order of the language codes.

Criteria and scoring options
----------------------------

A criterion has optional minimum and maximum points (set with the range slider or the number fields) and scoring
options: point values with a description, sorted by points. No two options of a criterion can have the same points.
A new criterion whose minimum and maximum are whole numbers starts with one option per point (ranges of up to 101
points), and such a range holds at most *maximum - minimum + 1* options. Fractional points stay possible; with a
fractional bound or option nothing is generated or limited. Rubrics choose how their points are calculated
(**Summation** or **Base + adjustments**) and can be marked as **bonus** rubrics: their points count, but not their
maximum. A point limit that is not set is derived from the criteria (for **Base + adjustments** including the base
points) and never contradicts a limit that is set.

In the steps **Select** and **Order** of a rubric or assessment you choose the versions to include and drag
them into order, or click a card and move it with the Up and Down arrow keys.

Import and export
-----------------

**Export** saves an assessment version with all its rubrics, criteria and options as a JSON file. **Import** reads such
a file and creates new criteria, rubrics and an assessment from it; a file with errors is refused as a whole.

Using an assessment in a study
------------------------------

In the settings of an assessment step, choose the assessment version (the latest version of each assessment is
marked). The step keeps that version even when newer versions are created. Results, exports, Moodle publishing and AI
support all use the chosen version; every occurrence of a criterion has its own score, even when the same criterion
appears in two rubrics.

AI and NLP services can receive an assessment version as input: choose **<Assessment> name (vN)** in the input mapping.

Legacy assessment configurations
--------------------------------

Assessment configurations of the old JSON format (configuration type *Assessment*) were migrated into versioned
assessments, with their studies and results. They remain in the Configurations dashboard as a hidden, read-only backup
and can no longer be created or edited. Validation configurations are not affected.
