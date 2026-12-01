<template>
    <!-- Error state -->
  <StudyErrorPage v-if="studyError" :error="studyError"/>
  <StudyModal
      v-else-if="studySessionId === 0 || (studySession && studySession.start === null)"
      ref="studyModal"
      :study-id="studyId"
      :study-closed="studyClosed"
      :study-session-id="studySessionId"
      @finish="finalFinish"
      @start="start"
  />
  <StudyInstructions
      v-if="studySession && studySession.start"
      :study-id="studyId"
      :study-closed="studyClosed"
      :study-session-id="studySessionId"
      :show-button="!!study?.description"
  />
  <FinishModal
      v-if="!studyError"
      ref="studyFinishModal"
      :study-session-id="studySessionId"
      :show-time-up="timeUp"
      @finish="finalFinish({ studySessionId: studySessionId })"
  />
  <ReadOnlyBadge :show="readOnlyComputed"/>
  <StudyWorkspace
      :study="study"
      :study-session="studySession"
      :study-steps="studySteps"
      :current-study-step-id="currentStudyStepId"
      :read-only-view="readOnly"
      :time-left="timeLeft"
      :show-steps="studySessionId !== 0 && !studyError"
      @update-step="updateStep"
      @finish="finish"
      @loading-error="setStudyError($event.message, $event.code)"
      @error="$refs.studyModal?.close()"
  />
</template>

<script>
/**
 * Document view in study mode
 *
 * Loads a document in study mode; if a study session is provided, the session is loaded instead. Otherwise,
 * the user is prompted to start a study (or resume an existing session). This view owns the session: starting
 * and finishing it, its time limit, whether it is read-only and which step is current; the steps themselves are
 * shown by StudyWorkspace.
 *
 * @author Dennis Zyska, Manu Sundar Raj Nandyal, Linyin Huang
 */
import StudyModal from "@/components/study/StudyModal.vue";
import FinishModal from "./study/FinishModal.vue";
import StudyInstructions from "@/components/study/StudyInstructions.vue";
import StudyErrorPage from "@/components/study/StudyErrorPage.vue";
import ReadOnlyBadge from "@/components/study/ReadOnlyBadge.vue";
import StudyWorkspace from "@/components/study/StudyWorkspace.vue";
import {computed} from "vue";
import { resolveApiMessage } from "@/assets/utils";

export default {
  name: "StudyRoute",
  components: {FinishModal, StudyModal, StudyInstructions, StudyErrorPage, ReadOnlyBadge, StudyWorkspace},
  inject: ["setStatsContext"],
  provide() {
    return {
      studySessionId: computed(() => this.studySessionId),
      readOnly: computed(() => this.readOnlyComputed),
      studySessionFinished: computed(() => this.studySessionFinished),
      currentStudyStep: computed(() => this.currentStep),
    };
  },
  // The study, its steps and its sessions are subscribed by study id once it is known (watch: studyId),
  // annotations by session: unfiltered, these tables hold every row the user may read (all studies for an admin).
  subscribeTable: ["workflow", "workflow_step"],
  props: {
    studyHash: {type: String, required: false, default: null},
    initStudySessionId: {type: Number, required: false, default: 0},
    readOnly: {type: Boolean, required: false, default: false},
  },
  data() {
    return {
      studySessionId: 0,
      timeLeft: 0,
      timerInterval: null,
      localStudyStepId: 0,
      // Step the user moved to whose save the server has not confirmed yet (see updateStep)
      pendingStudyStepId: null,
      stepRequestsInFlight: 0,
      studyError: null,
    };
  },
  computed: {
    currentStep() {
      return this.studySteps.find((step) => step.id === this.currentStudyStepId) || {};
    },
    studySession() {
      if (this.studySessionId !== 0) {
        return this.$store.getters["table/study_session/get"](this.studySessionId);
      }
      return null;
    },
    study() {
      if (this.studySession) {
        return this.$store.getters["table/study/get"](this.studySession.studyId);
      }
      if (this.studyHash) {
        return this.$store.getters["table/study/getByHash"](this.studyHash);
      }
      return null;
    },
    studySteps() {
      if (this.studyId !== 0) {
        return this.$store.getters["table/study_step/getByKey"]("studyId", this.studyId);
      } else {
        return [];
      }
    },
    firstStep() {
      return this.studySteps ? this.studySteps.find((step) => step.studyStepPrevious === null) : null;
    },
    studyId() {
      return this.study ? this.study.id : 0;
    },
    timeUp() {
      return !!(this.study && this.study.timeLimit > 0 && this.timeLeft < 0);
    },
    userId() {
      return this.$store.getters["auth/getUserId"];
    },
    studyStatsContext() {
      // studySessionId is 0 until the session loads; send null so it is left out of the stats
      return {studySessionId: this.studySessionId || null, currentStudyStepId: this.currentStudyStepId};
    },
    currentStudyStepId() {
      if (this.readOnlyComputed && this.firstStep) {
        return this.localStudyStepId === 0 ? this.firstStep.id : this.localStudyStepId;
      }
      if (this.pendingStudyStepId !== null) {
        return this.pendingStudyStepId;
      }
      if (this.studySession && this.studySession.studyStepId) {
        return this.studySession.studyStepId;
      }
      return null;
    },
    /**
     * Steps the session has reached (studyStepIdMax and the steps before it). Their content is
     * already loaded, so moving between them does not have to wait for the server.
     */
    reachedStepIds() {
      const ids = new Set();
      let step = this.studySession
          ? this.$store.getters["table/study_step/get"](this.studySession.studyStepIdMax)
          : null;
      while (step && !ids.has(step.id)) {
        ids.add(step.id);
        step = step.studyStepPrevious ? this.$store.getters["table/study_step/get"](step.studyStepPrevious) : null;
      }
      return ids;
    },
    studySessionFinished() {
      return !!(this.studySession && this.studySession.end);
    },
    studyClosed() {
      if (this.study) {
        if(this.studySession?.parentStudySessionId !== null && this.studySession?.end === null){
          return false;
        }
        if (this.study.closed) {
          return true;
        }
        if (!this.study.multipleSubmit && this.study.end && new Date(this.study.end) < Date.now()) {
          return true;
        }
      }
      return false;
    },
    readOnlyComputed() {
      if (this.readOnly) {
        return this.readOnly;
      }
      if (this.studySession && this.studySession.userId !== this.userId) {
        return true;
      }
      if (this.studyClosed || this.timeUp) {
        return true;
      }
      return !!(this.studySession && this.studySession.end && !this.study.multipleSubmit);
    },
  },
  watch: {
    studyStatsContext: {
      handler(context) {
        this.setStatsContext(context);
      },
      immediate: true,
    },
    // The server saved the step the user moved to, or moved the session itself (e.g. from another tab):
    // show the session's step again. A step saved while a later click is still on its way is not shown.
    "studySession.studyStepId"(stepId) {
      if (stepId === this.pendingStudyStepId || this.stepRequestsInFlight === 0) {
        this.pendingStudyStepId = null;
      }
    },
    studyId: {
      handler(studyId) {
        if (!studyId) return;
        this.$subscribeAppData({table: "study", filter: [{key: "id", value: studyId}]});
        this.$subscribeAppData({table: "study_step", filter: [{key: "studyId", value: studyId}]});
        this.$subscribeAppData({table: "study_session", filter: [{key: "studyId", value: studyId}]});
      },
      immediate: true,
    },
    studySessionId: {
      handler(studySessionId) {
        if (!studySessionId) return;
        // The session row first (it brings its study along), in case the study is not known yet
        this.$subscribeAppData({table: "study_session", filter: [{key: "id", value: studySessionId}]});
        this.$subscribeAppData({table: "annotation", filter: [{key: "studySessionId", value: studySessionId}]});
      },
      immediate: true,
    },
    studySession() {
      if (this.study && this.study.timeLimit > 0 && this.studySession) {
        //studySession required, otherwise not all data may be there yet
        if (this.timerInterval) {
          clearInterval(this.timerInterval);
          this.timerInterval = null;
        }

        this.calcTimeLeft();
        if (!this.studyClosed) {
          this.timerInterval = setInterval(this.calcTimeLeft, 1000);
        }
      }
    }
  },
  async mounted() {
    this.studySessionId = this.initStudySessionId;
    this.getStudyData();
  },
  beforeUnmount() {
    this.setStatsContext({studySessionId: null, currentStudyStepId: null});
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
    }
  },
  methods: {
    setStudyError(message, errorCode) {
      const titleMap = {
        NOT_FOUND: this.$t('components.studyRoute.errors.studyNotFoundTitle'),
        ACCESS_DENIED: this.$t('components.studyRoute.errors.accessDeniedTitle'),
        FILE_MISSING: this.$t('components.studyRoute.errors.filesMissingTitle'),
        DOCUMENT_NOT_FOUND: this.$t('components.studyRoute.errors.documentNotFoundTitle'),
      };

      this.studyError = {
        title: titleMap[errorCode] || this.$t('errors.permission.accessError'),
        message: message ? resolveApiMessage({ success: false, message }) : this.$t('components.studyRoute.errors.unexpectedError')
      };
    },
    /** Opens the start dialog unless the session has started; a session of someone else that has not started is refused. */
    getStudyData() {
      const notStarted = () => this.studySessionId === 0 || (this.studySession && this.studySession.start === null);
      if (this.studyHash) {
        this.$socket.emit("appDataByHash", {table: "study", hash: this.studyHash},
            (response) => {
              if (!response.success) {
                this.setStudyError(response.message, response.code);
              } else if (notStarted()) {
                this.openStudyModal();
              }
            }
        );
      } else if (this.studySession && this.studySession.start === null && this.studySession.userId !== this.userId) {
        this.eventBus.emit("toast", {
          title: this.$t('errors.permission.accessError'),
          message: this.$t('components.studyRoute.errors.foreignUnstartedSession'),
          variant: "danger",
        });
        this.$router.push("/");
      } else if (notStarted()) {
        this.openStudyModal();
      }
    },
    start(data) {
      this.studySessionId = data.studySessionId;
    },
    /**
     * The start modal is rendered only for a session that has not started, and the
     * socket reply can arrive in the same turn that makes that true. Wait for the
     * render; skip the call if the view is already gone.
     */
    openStudyModal() {
      this.$nextTick(() => {
        this.$refs.studyModal?.open();
      });
    },
    calcTimeLeft() {
      if (this.studySession.start) {
        const timeSinceStart = (Date.now() - new Date(this.studySession.start)) / 1000;
        this.timeLeft = this.study.timeLimit * 60 - timeSinceStart;

        if (this.timeLeft < 0 && !this.studySessionFinished) {
          this.finish();
        }
      }
    },
    finalFinish(data) {
      this.$socket.emit("studySessionFinish", {studySessionId: data.studySessionId},
          (result) => {
            if (result.success) {
              this.eventBus.emit("toast", {
                title: this.$t('studies.messages.sessionFinished'),
                message: this.$t('studies.messages.sessionFinishedMessage'),
                variant: "success",
              });
            } else {
              this.eventBus.emit("toast", {
                title: this.$t('errors.studies.sessionNotFinished'),
                message: resolveApiMessage(result),
                variant: "danger",
              });
            }
          }
      );
      this.$refs.studyFinishModal.close();
    },
    finish() {
      if (this.studySessionFinished) {
        return;
      }
      // Prevent finishing if study is closed
      if (this.studyClosed) {
        this.eventBus.emit("toast", {
          title: this.$t('studies.messages.cannotFinishSession'),
          message: this.$t('studies.messages.studyClosedAutoTerminated'),
          variant: "warning",
        });
        return;
      }
      this.$refs.studyFinishModal.open();
    },
    updateStep(step) {
      // A read-only session is only browsed locally; otherwise the session moves on
      if (this.readOnlyComputed) {
        this.localStudyStepId = step;
      } else {
        // Moving between steps already reached (e.g. back and forth between an annotator and an editor step):
        // switch right away instead of after the server round trip. A new step waits for the server, which
        // records it as reached and so makes it loadable.
        this.pendingStudyStepId = this.reachedStepIds.has(step) ? step : null;
        this.stepRequestsInFlight += 1;
        this.$socket.emit("appDataUpdate", {
              table: "study_session", data: {id: this.studySessionId, studyStepId: step},
            },
            (result) => {
              this.stepRequestsInFlight = Math.max(0, this.stepRequestsInFlight - 1);
              if (result.success) {
                if (this.stepRequestsInFlight === 0 && this.studySession?.studyStepId === this.pendingStudyStepId) {
                  this.pendingStudyStepId = null;
                }
              } else {
                // Back to the step the session is on
                if (this.pendingStudyStepId === step) {
                  this.pendingStudyStepId = null;
                }
                this.eventBus.emit("toast", {
                  title: this.$t('errors.studies.stepUpdateFailed'),
                  message: resolveApiMessage(result),
                  variant: "danger",
                });
              }
            }
        );
      }
    },
  },
};
</script>
