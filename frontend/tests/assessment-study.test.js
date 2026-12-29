/**
 * Study integration of the versioned assessments (issue #489): the assessment-version picker of the study step
 * settings, the detection of assessment steps by the study views, the publish wizard, the project grade export,
 * the AI/NLP input sources and the socket helpers of the grading view.
 *
 * @author Eyad Mohamed
 */
import assert from 'node:assert/strict'
import {test} from 'node:test'

const sources = await import('../src/basic/modal/settingSources.js')
const assessmentSource = await import('../src/components/study/helpers/assessmentSource.js')
const assessmentResult = await import('../src/components/study/helpers/assessmentResult.js')
const publishSources = await import('../src/components/dashboard/submission/helpers/publishAssessmentSources.js')
const {buildCsvRows} = await import('../src/components/dashboard/submission/helpers/publishAssessmentCsvRows.js')
const {getAssessmentDataForSession} = await import('../src/components/dashboard/submission/helpers/publishAssessmentScoring.js')
const {configurationFromDefinition, criterionColumns} = await import('assessment-score')

const versions = [
    {id: 5, assessmentGroupId: 2, versionNumber: 1, name: {en: 'Exam'}, isLatest: true},
    {id: 3, assessmentGroupId: 1, versionNumber: 1, name: {en: 'Essay', de: 'Aufsatz'}, isLatest: false},
    {id: 4, assessmentGroupId: 1, versionNumber: 2, name: {en: 'Essay', de: 'Aufsatz'}, isLatest: true},
]

test('picker options: an empty choice first, then per assessment its latest version (marked) and older versions; names in the interface language', () => {
    assert.deepEqual(sources.assessmentVersionOptions(versions, 'de', 'neueste', 'Keine'), [
        {value: null, name: 'Keine'},
        {value: 4, name: 'Aufsatz (v2) – neueste'},
        {value: 3, name: 'Aufsatz (v1)'},
        {value: 5, name: 'Exam (v1) – neueste'},
    ])
    assert.deepEqual(sources.assessmentVersionOptions(null, 'en', 'latest', 'None'), [{value: null, name: 'None'}])
    const german = sources.assessmentVersionOptions([{id: 9, assessmentGroupId: 3, versionNumber: 1, name: {de: 'Nur deutsch'}, isLatest: true}], 'fr', 'latest', '-')
    assert.equal(german[1].name, 'Nur deutsch (v1) – latest', 'content in one language is shown in every interface language')
})

test('study views: a step grades with an assessment only when it pins a version', () => {
    assert.equal(assessmentSource.hasAssessment({settings: {assessmentId: 4}}), true)
    assert.equal(assessmentSource.hasAssessment({settings: {assessmentId: '4'}}), true)
    assert.equal(assessmentSource.hasAssessment({settings: {configurationId: 2}}), false, 'legacy configurations are migrated, never graded')
    assert.equal(assessmentSource.hasAssessment({settings: {assessmentId: null}}), false)
    assert.equal(assessmentSource.hasAssessment(null), false)
})

test('publish wizard: one row per assessment version, newest first, the row id is the version id', () => {
    const rows = publishSources.versionRows({versions, language: 'de', latestLabel: 'neueste', formatDate: () => '-'})
    assert.deepEqual(rows.map((row) => [row.id, row.name, row.version]), [
        [4, 'Aufsatz', 'v2 – neueste'],
        [3, 'Aufsatz', 'v1'],
        [5, 'Exam', 'v1 – neueste'],
    ])
    assert.deepEqual(publishSources.versionRows({versions: null, language: 'en', latestLabel: 'latest'}), [])
})

test('publish wizard: results are scored and exported per criterion occurrence', () => {
    const criterion = (id, name, max) => ({id, name: {en: name}, minPoints: 0, maxPoints: max, scoringOptions: []})
    const config = configurationFromDefinition({id: 9, name: {en: 'Essay'}, rubrics: [
        {id: 1, rubricPositionInAssessment: 1, rubric: {id: 1, name: {en: 'Main'}, calculation: 'sum', minPoints: 0, maxPoints: 10,
            criteria: [{id: 11, criterionPositionInRubric: 1, criterion: criterion(5, 'Clarity', 5)}, {id: 12, criterionPositionInRubric: 2, criterion: criterion(6, 'Clarity', 5)}]}},
        {id: 2, rubricPositionInAssessment: 2, rubric: {id: 2, name: {en: 'Bonus'}, calculation: 'sum', minPoints: 0, maxPoints: 2, isBonus: true,
            criteria: [{id: 21, criterionPositionInRubric: 1, criterion: criterion(5, 'Clarity', 2)}]}},
    ]}, 'en')
    const columns = criterionColumns(config)
    assert.deepEqual(columns, [
        {key: '1:11', label: 'Main: Clarity [1:11]'}, {key: '1:12', label: 'Main: Clarity [1:12]'}, {key: '2:21', label: 'Bonus: Clarity'},
    ])
    const session = {studyStepId: 7, hash: 'h', scores: {'1:11': 5, '1:12': 4, '2:21': 2}}
    const [row] = buildCsvRows({
        sessions: [session], criteriaList: columns, getUserRoles: () => '',
        getAssessmentDataForSession: (s) => getAssessmentDataForSession(s, config),
    })
    assert.equal(row['Total Points'], 10, 'capped at the maximum after the bonus')
    assert.equal(row['Main: Clarity [1:12]'], 4)
    assert.equal(row['Bonus: Clarity'], 2)
})

test('project grade export: users are listed and filtered by the assessment version they were graded with', () => {
    assert.equal(assessmentSource.assessmentToken({settings: {assessmentId: '70'}}), 'A70')
    assert.equal(assessmentSource.assessmentToken({settings: {configurationId: 4}}), null)
    assert.equal(assessmentSource.assessmentToken({settings: {}}), null)
    const params = {
        versions: {70: {id: 70, versionNumber: 2, name: {en: 'Essay', de: 'Aufsatz'}}},
        localize: (value, language) => value[language] || value.en,
        language: 'de', unknown: '?',
    }
    assert.equal(assessmentSource.assessmentTokenLabel('A70', params), 'A70: Aufsatz (v2)')
    assert.equal(assessmentSource.assessmentTokenLabel('A71', params), 'A71: ?')
})

test('AI and NLP inputs: assessment versions are the sources, saved by id', () => {
    const inputSources = sources.assessmentVersionInputSources(versions.slice(1), 'fr', 'la plus récente', (name) => `<Évaluation> ${name}`)
    assert.deepEqual(inputSources.map((source) => [source.value, source.name, source.type, source.table, source.assessmentId]), [
        ['assessment_version_4', '<Évaluation> Essay (v2) – la plus récente', 'assessmentVersion', 'assessment', 4],
        ['assessment_version_3', '<Évaluation> Essay (v1)', 'assessmentVersion', 'assessment', 3],
    ])
    assert.equal(sources.configurationInputSources, undefined, 'legacy configuration sources are gone')
})

test('grading view: the definition is loaded and the result saved through the socket helpers', async () => {
    const calls = []
    const socket = (answer) => ({emit: (event, data, callback) => { calls.push([event, data]); callback(answer) }})
    const ok = await assessmentResult.loadAssessmentDefinition(socket({success: true, data: {id: 4}}), '4')
    assert.deepEqual(ok.definition, {id: 4})
    assert.deepEqual(calls[0], ['assessmentGetDefinition', {assessmentId: 4}])
    const failed = await assessmentResult.loadAssessmentDefinition(socket({success: false, message: 'gone'}), 4)
    assert.equal(failed.definition, null)
    assert.equal(failed.response.message, 'gone')

    const value = {'1:11': {currentScore: 3, isSaved: true}}
    await assessmentResult.saveAssessmentResult(socket({success: true}), {documentId: 1, studySessionId: 2, studyStepId: 3, value})
    assert.deepEqual(calls[2], ['documentDataSave', {documentId: 1, studySessionId: 2, studyStepId: 3, key: 'assessment_result', value}])
    await assert.rejects(assessmentResult.saveAssessmentResult(socket({success: false}), {documentId: 1, value}))
    assert.equal(assessmentResult.resultJson(value), JSON.stringify(value))
    assert.equal(assessmentResult.resultJson('{"a":1}'), '{"a":1}')
    assert.equal(assessmentResult.resultJson(null), null)
})

test('content in one language: modals open in English; display (tables, lists, messages) falls back to any language', async () => {
    const multilingual = await import('../src/components/dashboard/assessments/multilingual.js')
    const criterionForm = await import('../src/components/dashboard/assessments/criterionForm.js')
    assert.equal(multilingual.DEFAULT_CONTENT_LANGUAGE, 'en', 'every modal opens in English, also for content in another language only')
    assert.equal('initialContentLanguage' in multilingual, false)
    assert.equal(multilingual.localized({de: 'Sprachqualität'}, 'fr'), 'Sprachqualität')
    assert.equal(criterionForm.textError({en: '', de: 'Sprachqualität', fr: ''}), null, 'a name in one language is valid')
    assert.equal(criterionForm.textError({en: ' ', de: '', fr: ''}), 'requiredName')
})

// ---------------------------------------------------------------------------------------------------------------
// Stage 10 regressions: study step picker, range slider logic, translated reference categories

test('stage 10 study picker: only the latest version of each assessment for a new choice; the stored id is the exact version', () => {
    const options = sources.studyAssessmentOptions(versions, [], 'en', 'older version, already chosen', 'None')
    assert.deepEqual(options, [{value: null, name: 'None'}, {value: 4, name: 'Essay (v2)'}, {value: 5, name: 'Exam (v1)'}],
        'one entry per assessment, no historical version')
})

test('stage 10 study picker: a step pinned to an older version keeps it listed and selected; a newer version never replaces it', () => {
    const options = sources.studyAssessmentOptions(versions, [3, null], 'de', 'ältere Version, bereits gewählt', 'Keine')
    assert.deepEqual(options, [
        {value: null, name: 'Keine'},
        {value: 4, name: 'Aufsatz (v2)'},
        {value: 3, name: 'Aufsatz (v1) – ältere Version, bereits gewählt'},
        {value: 5, name: 'Exam (v1)'},
    ])
    // the step switched to the latest in this editing session: the stored older version stays selectable
    assert.ok(sources.studyAssessmentOptions(versions, ['3', 4], 'en', 'older', '-').some(option => option.value === 3))
})

test('stage 10 study picker: when the latest version is deleted, the latest remaining live version is offered', () => {
    // the server marks isLatest among live versions only (assessmentGetSelectable)
    const afterDelete = [{id: 3, assessmentGroupId: 1, versionNumber: 1, name: {en: 'Essay'}, isLatest: true}]
    assert.deepEqual(sources.studyAssessmentOptions(afterDelete, [], 'en', 'older', '-').map(o => o.value), [null, 3])
})

test('stage 10 study picker: the other users of the version list (AI inputs) still list every live version', () => {
    const inputs = sources.assessmentVersionInputSources(versions, 'en', 'latest', name => name)
    assert.deepEqual(inputs.map(input => input.assessmentId), [4, 3, 5])
    assert.deepEqual(sources.assessmentVersionOptions(versions, 'en', 'latest', '-').map(o => o.value), [null, 4, 3, 5])
})

const range = await import('../src/basic/form/rangeSlider.js')

test('stage 10 range slider: crossing thumbs give the ordered interval and keep the dragged thumb', () => {
    const ends = {low: true, high: true}
    // left thumb of [-3, 5] dragged to 7
    assert.deepEqual(range.modelFromThumbs({a: 7, b: 5}, ends), [5, 7])
    assert.deepEqual(range.thumbsFromModel([5, 7], {a: 7, b: 5}), {a: 7, b: 5}, 'the dragged thumb keeps its identity')
    assert.equal(range.thumbEnd('a', {a: 7, b: 5}, ends), 'high')
    assert.deepEqual(range.thumbsFromModel([1, 2], {a: 7, b: 5}), {a: 1, b: 2}, 'a model from outside resets the thumbs')
    assert.deepEqual(range.thumbsFromModel([7, 5]), {a: 7, b: 5}, 'a typed, unordered interval is shown as typed')
    assert.deepEqual(range.modelFromThumbs({a: 2.5, b: 2.5}, ends), [2.5, 2.5], 'equal ends and decimals')
})

test('stage 10 range slider: optional ends and the coloured interval in every configuration', () => {
    assert.deepEqual(range.activeEnds([null, 50]), {low: false, high: true})
    assert.deepEqual(range.thumbsFromModel([null, 50]), {a: 50, b: null})
    assert.deepEqual(range.modelFromThumbs({a: 40, b: null}, {low: false, high: true}), [null, 40])
    assert.deepEqual(range.modelFromThumbs({a: -4, b: null}, {low: true, high: false}), [-4, null])
    assert.deepEqual(range.selectedInterval([-5, 5], -10, 10), {from: 0.25, to: 0.75})
    assert.deepEqual(range.selectedInterval([-5, null], -10, 10), {from: 0.25, to: 1}, 'minimum only: to the right end')
    assert.deepEqual(range.selectedInterval([null, 50], -10, 50), {from: 0, to: 1}, 'maximum only: from the left end')
    assert.equal(range.selectedInterval([null, null], -10, 10), null, 'neither: nothing coloured')
    assert.equal(range.trackFraction(99, -10, 10), 1, 'values beyond the track sit at its end')
    assert.equal(range.trackFraction(0, 5, 5), 0, 'an empty span does not divide by zero')
})

test('publishing: AI scores by key or unique name count, also in the CSV columns', async () => {
    const {getAssessmentDataForSession} = await import('../src/components/dashboard/submission/helpers/publishAssessmentScoring.js')
    const config = {rubrics: [{key: 'r1', name: 'Main', calculation: 'sum', criteria: [
        {key: '1:1', name: 'Clarity', minPoints: 0, maxPoints: 5}, {key: '1:2', name: 'Depth', minPoints: 0, maxPoints: 5},
    ]}]}
    const {scores, assessment} = getAssessmentDataForSession({studyStepId: 3, scores: {'1:1': 4, Depth: 2}}, config)
    assert.deepEqual(scores, {'1:1': 4, '1:2': 2})
    assert.equal(assessment.achieved_points, 6)
})

test('pickers: assessment names fall back to English, then to the first language code alphabetically', () => {
    const version = name => [{id: 1, assessmentGroupId: 1, versionNumber: 1, name, isLatest: true}]
    const shown = (name, language) => sources.studyAssessmentOptions(version(name), [], language, 'old', 'none')[1].name
    assert.equal(shown({en: 'Essay', de: ' '}, 'de'), 'Essay (v1)')
    assert.equal(shown({fr: 'Dissertation', de: 'Aufsatz'}, 'es'), 'Aufsatz (v1)')
})
