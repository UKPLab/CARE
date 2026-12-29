Versioned Assessments
=====================

Assessments (rubrics of criteria with scoring options) are stored relationally and versioned. They replace the
legacy JSON assessment configurations (``configuration`` rows of type 0), which are migrated once and then kept
read-only as a historical backup.

Schema
------

Six tables, one per entity and one per ordered link:

.. list-table::
   :header-rows: 1

   * - Table
     - Holds
   * - ``criterion``
     - one version of a criterion: ``name``, ``description`` (JSONB, multilingual), optional ``minPoints`` /
       ``maxPoints``, ``settings`` (free key/value pairs)
   * - ``criterion_scoring_option``
     - the options of a criterion version: ``points``, ``description``; ordered by points
   * - ``rubric``
     - one version of a rubric: texts, optional bounds, ``calculation`` (``sum``; ``max`` = base + adjustments;
       ``min`` read-only legacy), ``defaultPoints``, ``isBonus``, ``settings``
   * - ``rubric_criterion``
     - ordered criteria of a rubric version (``criterionPositionInRubric``)
   * - ``assessment``
     - one version of an assessment: texts and ``previousAssessmentVersionId`` (predecessor chain)
   * - ``assessment_rubric``
     - ordered rubrics of an assessment version (``rubricPositionInAssessment``)

Every entity table has a group id (``criterionGroupId``, ``rubricGroupId``, ``assessmentGroupId``) shared by all
versions of one item, and an integer ``versionNumber`` (``MAX + 1`` within the group, assigned by the backend; a
client value is refused).

Multilingual texts
~~~~~~~~~~~~~~~~~~

``name`` and ``description`` are JSONB objects keyed by content language (``en``, ``de``, ``fr``), for example
``{"en": "Language quality", "de": "Sprachqualität"}``. A name needs non-blank text in at least one language
(``<table>_name_check``); every given language must be text. Display falls back from the requested language to
English, then to the first code in alphabetical order; blank text counts as missing. There is one implementation,
``localizedText`` in ``assessment-score`` (the backend and the dashboard's ``localized`` use it). Exports and AI
requests are always English. Nothing is translated automatically.

Versioning, deletion and references
-----------------------------------

Database triggers enforce the rules for every write path (sockets, generic table updates, bulk writes, raw SQL):

- **Immutability:** a committed version and its links and options never change; only lifecycle columns
  (``deleted``, ``deletedAt``, ``updatedAt``) may. Links and options can only be inserted in the transaction that
  created their parent version.
- **Soft deletion:** deleting a version flags it and its links; a version used by another live version (a criterion
  in a rubric, a rubric in an assessment) cannot be deleted.
- **Predecessor chain:** every live assessment version points at the live version created before it in its group.
- **Reference protection:** JSON references to assessment versions (``{"assessmentId": <id>}`` at any depth, and
  ``{"table": "assessment", "fileIds": [...]}``) in ``study_step``, ``trigger``, ``trigger_action`` and pending
  ``trigger_queue`` rows lock the referenced version (``FOR KEY SHARE``); ``assessmentDelete`` locks it
  ``FOR UPDATE`` and lists the referencing rows, so neither side can win a race.

Usage status
~~~~~~~~~~~~

The dashboard shows per version whether it is *in use* (used by a study, directly or through an assessment and rubric
that use it; soft-deleted studies count), *referenced* (protected from deletion by a study template, a trigger, a
trigger action, a pending run or a live parent version) or *not in use* (``utils/helper/assessmentUsage.js``).

Definition import and export
----------------------------

``assessmentExport`` writes one assessment version with its rubrics, criteria and options as
``care-assessment-definition`` version 1 (JSON). ``assessmentImport`` validates the whole file first and then creates
new groups (version 1 of every item) in one transaction; nothing is written when a check fails
(``utils/helper/assessmentDefinition.js``).

Study integration and grading
-----------------------------

- A study step pins one exact version in ``settings.assessmentId``; the workflow step offers it through a select field
  with the option source ``assessmentVersions`` (``assessmentGetSelectable``). A newer version never changes a step.
- The grading view loads the definition with ``assessmentGetDefinition`` and converts it with
  ``configurationFromDefinition`` (``utils/modules/assessment-score``).
- **Occurrence keys:** a criterion can occur several times (in two rubrics, or the same criterion version in two
  rubric versions). Every result is therefore keyed by ``<assessment_rubric id>:<rubric_criterion id>``; rubrics by
  ``r<assessment_rubric id>``. ``document_data`` (``assessment_result``), scoring, exports and AI/NLP use the same
  keys.
- Bonus rubrics add their score but not their maximum; achieved points are capped once after all rubrics, so the order
  of the rubrics does not change the result.
- Point bounds: a configured bound is respected. A missing rubric bound is derived from what the calculation can reach
  (``max``: ``defaultPoints`` plus the criterion sum, never below 0) and moved to the configured bound where it would
  contradict it, so a minimum never exceeds its maximum. A criterion's missing bound comes from its scoring options,
  else it is 0 unless that would contradict the other bound. The bounds in the result are the effective ones.

Exports and publishing
~~~~~~~~~~~~~~~~~~~~~~

- Grade exports (``utils/helper/exportGrades.js``): one column per occurrence, labelled ``<rubric>: <criterion>``
  and made unique with ``[key]`` when two labels collide (``criterionColumns``); an ``assessmentId`` column; the
  definition as ``criteria_reference_assessment_<id>.json``.
- Publish Assessment (``webserver/sockets/publish_assessment.js``): workflow steps, sessions and scores of one
  assessment version (``study_step.assessmentVersionSql``); CSV and Moodle grades use the same scoring.

AI and NLP
----------

- Input type ``assessmentVersion`` (``{type: "assessmentVersion", assessmentId, table: "assessment"}``) is resolved on
  the server (``utils/helper/assessmentPromptContent.js``) to the English-first content of the version with the
  occurrence ``key`` of every criterion and rubric; the placeholder ``~assessmentConfiguration~`` of a step returns
  its pinned version. AI hooks, NLP skills, the AI assistant and trigger runs use the same resolver.
- Answers are matched by ``key``, or by name (shown or English) only when that name is unique in the version, both in
  the grading view and in exports and publishing (``scoresByOccurrence``); answers for unknown criteria are ignored; scores are bounded to the criterion's range before they are shown (``validAiScore``). A
  human save stores only the configured occurrences.
- Not verified locally: the external broker and real models (whether they return ``key``). Without the key, an answer
  for a repeated name is ignored by design.

Legacy configurations
---------------------

Migrations ``20261126010402`` to ``20261126010412``:

1. ``assessment_legacy_mapping`` records every migrated or skipped configuration and every rewritten row, with the
   original JSON.
2. The one-time migration turns each type-0 configuration into version 1 of new groups (text under the detected
   language, or ``content.language``), rewrites study steps (``settings.configurationId`` →
   ``settings.assessmentId``), AI/NLP and trigger mappings (including queued runs) and the ``assessment_result`` keys
   of migrated steps (names → occurrence keys; a repeated name is copied to each occurrence, so totals do not
   change). It stops without changing anything when a referenced configuration is malformed, its language cannot be
   determined, or a mapping mixes assessment and other configurations; fix the data and run it again.
3. The legacy picker is removed from workflow steps; the version picker is required.
4. Type-0 configurations are hidden and locked (trigger ``configuration_reject_legacy_assessment``): they cannot be
   created or edited, only hidden, deleted or reassigned. Validation (type 1) and dialogue-plan (type 2)
   configurations are not affected.

``20261215120000`` does the same for the Dialogue Assessment Workflow, which was added with the legacy picker
after ``20261126010409``. It stops if a study step still uses a legacy configuration.

Deployment: take and verify a ``pg_dump``, run ``npx sequelize db:migrate`` from ``backend/db``, then review
``SELECT entity, status, details FROM assessment_legacy_mapping``. Every migration has a rollback that restores the
recorded rows and refuses when they changed since.
