/**
 * The list of scoring options of the criterion modal and the rules for changing it.
 *
 * A new criterion with a finite integer point range starts with one option per point (see scoringOptions.js). That
 * list follows the range only while the user has not added, removed or edited an option, so nothing entered is ever
 * discarded; options of a stored version are never generated.
 *
 * The component provides `mode` and `bounds` ({min, max}, null for a bound that is not set), and calls `resetScoring`
 * when it opens and `onStepChange` when the shown step changes.
 *
 * @author Eyad Mohamed
 */
import { CRITERION_MODES, validateOptionList } from "@/components/dashboard/assessments/criterionForm.js";
import { formText } from "@/components/dashboard/assessments/multilingual.js";
import { maxOptionCount, prefillPoints } from "@/components/dashboard/assessments/scoringOptions.js";

/** Index of the scoring step in the modal */
const SCORING_STEP = 1;

// Stable keys for option rows; stored options have ids that must never be sent back
let optionUid = 0;
const withUid = (option) => ({ ...option, uid: ++optionUid });

export default {
  data() {
    return {
      scoring: [],
      /** True once the user changed the list: it is then never regenerated */
      scoringEdited: false,
    };
  },
  computed: {
    optionErrors() {
      return validateOptionList(this.scoring, this.bounds.min, this.bounds.max);
    },
    /** Number of options the range permits, null when unlimited */
    optionLimit() {
      return maxOptionCount(this.scoring, this.bounds.min, this.bounds.max);
    },
    scoringValid() {
      return Object.keys(this.optionErrors).length === 0
        && (this.optionLimit === null || this.scoring.length <= this.optionLimit);
    },
  },
  methods: {
    resetScoring(options) {
      this.scoring = options.map(withUid);
      this.scoringEdited = false;
    },
    /** Entering the scoring step of a new criterion: (re)fill the untouched list from the point range. */
    onStepChange(step) {
      if (step !== SCORING_STEP || this.mode !== CRITERION_MODES.create || this.scoringEdited) {
        return;
      }
      const points = prefillPoints(this.bounds.min, this.bounds.max);
      const unchanged = points.length === this.scoring.length && points.every((value, i) => value === this.scoring[i].points);
      if (!unchanged) {
        this.scoring = points.map((value) => withUid({ points: value, description: formText("") }));
      }
    },
    setScoring(next) {
      this.scoringEdited = true;
      this.scoring = next;
    },
    addOption() {
      if (this.optionLimit !== null && this.scoring.length >= this.optionLimit) {
        return;
      }
      this.setScoring([...this.scoring, withUid({ points: "", description: formText("") })]);
    },
    removeOption(uid) {
      this.setScoring(this.scoring.filter((option) => option.uid !== uid));
    },
  },
};
