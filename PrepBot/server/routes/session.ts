import express from "express";
import { prisma } from "../db";
import { supabase } from "../supabaseClient";
import { assignExperimentVersion } from "../services/evaluation/assignExperimentVersion";
import { withAssignmentLock } from "../services/evaluation/assignmentLock";
import { VERSION_CONTROL } from "../versionControl";
import {
  getEvaluation,
  clearEvaluation,
} from "../services/evaluation/pendingEvaluation";
import client, { MODEL } from "../services/openai";

const router = express.Router();

// Short reason for the log (never the answer, audio or feedback text).
const why = (err: unknown) => (err instanceof Error ? err.message : String(err));

// The model on GWDG goes to sleep when nobody uses it, and the first real
// call after that can take up to a minute. This sends one tiny call in the
// background so it is awake by the time the participant records. Nobody
// waits for it; if it fails, nothing happens.
const warmUpModel = () => {
  client.chat.completions
    .create({ model: MODEL, max_tokens: 1, messages: [{ role: "user", content: "hi" }] })
    .catch((err: unknown) => console.warn(`[SESSION] model warm-up failed: ${why(err)}`));
};

/**
 * ==========================================================
 * Save Answer
 * ==========================================================
 */

router.post("/answer", async (req, res) => {
  let filePath: string | null = null;
  let uploaded = false;

  try {
    const {
      userData,
      audioBase64,
      question,
      questionIndex,
      transcript,
      feedbackA,
      feedbackB,
      recordingAttempts,
      confidence,
      lowConfidenceWords,
      lowConfidenceRatio,
      assemblyTranscriptId,
    } = req.body;

    if (
      !userData?.sessionId ||
      !audioBase64 ||
      !question
    ) {
      res.status(400).json({
        error: "Missing required data",
      });
      return;
    }

    //--------------------------------------------------
    // Prevent overwriting completed questionnaire
    //--------------------------------------------------

    const existingAnswer =
      await prisma.answer.findUnique({
        where: {
          sessionId_questionIndex: {
            sessionId: userData.sessionId,
            questionIndex,
          },
        },
      });

    if (
      existingAnswer &&
      existingAnswer.trustChoice
    ) {
      console.warn(`[ERROR] s=${userData.sessionId} q=${questionIndex} save answer: answer is locked (questionnaire already done)`);
      res.status(403).json({
        error:
          "Answer is locked and cannot be modified.",
      });
      return;
    }

    //--------------------------------------------------
    // Condition + manipulation log come from the SERVER, not the
    // browser (so participants cannot see or change them).
    //--------------------------------------------------

    const pending = getEvaluation(userData.sessionId, questionIndex);

    if (!pending) {
      console.warn(`[ERROR] s=${userData.sessionId} q=${questionIndex} save answer: no evaluation kept on the server (server restarted or evaluation never finished)`);
      res.status(409).json({
        error:
          "We couldn't save your recording. Please record this answer again.",
      });
      return;
    }

    const { uncertainty, errorCondition, wrongExplanation } = pending;

    //--------------------------------------------------
    // Decode audio
    //--------------------------------------------------

    const base64Parts =
      audioBase64.split(",");

    if (base64Parts.length < 2) {
      res.status(400).json({
        error: "Invalid audio format",
      });
      return;
    }

    const buffer = Buffer.from(
      base64Parts[1],
      "base64"
    );

    const fileName = `Q_${questionIndex}.webm`;

    filePath =
      `${userData.sessionId}/${fileName}`;

    //--------------------------------------------------
    // Upload audio
    //--------------------------------------------------

    const { error: uploadError } =
      await supabase.storage
        .from("interview-audios")
        .upload(filePath, buffer, {
          contentType: "audio/webm",
          upsert: true,
        });

    if (uploadError) {
      throw new Error(uploadError.message);
    }

    uploaded = true;

    //--------------------------------------------------
    // Save answer
    //--------------------------------------------------

    await prisma.answer.upsert({

      where: {
        sessionId_questionIndex: {
          sessionId: userData.sessionId,
          questionIndex,
        },
      },

      update: {

        transcript,

        assemblyTranscriptId,

        feedbackA,

        feedbackB,

        wrongExplanation,
        uncertainty,
        errorCondition,

        attempts:
          recordingAttempts ?? 1,

        audioFile: filePath,

        confidence,

        lowConfidenceWords,

        lowConfidenceRatio,

      },

      create: {

        sessionId:
          userData.sessionId,

        questionIndex,

        question,

        transcript,

        assemblyTranscriptId,

        feedbackA,

        feedbackB,

        wrongExplanation,
        uncertainty,
        errorCondition,

        attempts:
          recordingAttempts ?? 1,

        audioFile: filePath,

        confidence,

        lowConfidenceWords,

        lowConfidenceRatio,

      },

    });

    clearEvaluation(userData.sessionId, questionIndex);

    console.log(`[SAVE] s=${userData.sessionId} q=${questionIndex} answer saved (recording attempt ${recordingAttempts ?? 1})`);

    res.json({
      success: true,
    });

  } catch (err: any) {

    console.error(`[ERROR] s=${req.body?.userData?.sessionId} q=${req.body?.questionIndex} save answer: ${why(err)}`);

    if (uploaded && filePath) {
      try {
        await supabase.storage
          .from("interview-audios")
          .remove([filePath]);
      } catch (cleanupErr) {
        console.error(`[ERROR] s=${req.body?.userData?.sessionId} q=${req.body?.questionIndex} save answer: cleanup of uploaded audio failed: ${why(cleanupErr)}`);
      }
    }

    res.status(500).json({
      error: "We couldn't save your recording. Please record this answer again.",
    });

  }

});

/**
 * ==========================================================
 * Save Questionnaire
 * ==========================================================
 */

router.post("/answer/feedback", async (req, res) => {

  try {

    const {

      sessionId,

      questionIndex,

     
      blameTarget,         // Q1 — attribution (1–5)
 
      selfCompetence,      // Q2 — confidence (1–5)
 
      trustChoice,         // Q3 — trust (1–5) ← lock gate
 
      suspectedMishearing, // Q4 — suspected mishearing (1–5). Replaces the old reengageIntent question.
 
      perceivedAccuracy,    // Q5 — perceived accuracy (1–5)
 
      feedbackAUsefulness,  // Q6 — Feedback A usefulness (1–5)
 
      feedbackBUsefulness,         // Q7 — Feedback B usefulness (1–5)
 
      uncertaintyBuffer,   // Q8 — noticed cues? (yes/no/not_sure | null if hidden)
 
      uncertaintyInfluence, // Q9 — cue influence (1–5 | null unless Q8=yes)
 

    } = req.body;

    await prisma.answer.update({

      where: {

        sessionId_questionIndex: {

          sessionId,

          questionIndex,

        },

      },

      data: {

        blameTarget,
 
        selfCompetence,
 
        trustChoice,
 
        suspectedMishearing,
 
        perceivedAccuracy,
 
        feedbackAUsefulness,
 
        feedbackBUsefulness,
 
        uncertaintyBuffer,
 
        uncertaintyInfluence,
      },

    });

    console.log(`[SAVE] s=${sessionId} q=${questionIndex} questionnaire saved`);

    res.json({
      success: true,
    });

  } catch (err) {

    console.error(`[ERROR] s=${req.body?.sessionId} q=${req.body?.questionIndex} save questionnaire: ${why(err)}`);

    res.status(500).json({
      error:
        "We couldn't save your answers. Please try filling out the feedback form again.",
    });

  }

});

/**
 * ==========================================================
 * Start Session
 * ==========================================================
 */

router.post("/start", async (req, res) => {

  try {

    const { userData } = req.body;

    // The whole assign-then-save sequence runs inside the lock so a
    // second concurrent request can't read the same "least-used cell"
    // counts before this one has finished saving.
    const assignment = await withAssignmentLock(async () => {

      const result =
        await assignExperimentVersion();

      await prisma.session.create({

        data: {

          id:
            userData.sessionId,

          userId:
            userData.userId,

          participantId:
            userData.participantId,

          language:
            userData.language || "en",

          experimentVersion:
            result.version,

          wrongnessImplementation:
            result.wrongnessImplementation,

          structureCriteria:
            result.structureCriteria,

          intentCriteria:
            result.intentCriteria,

          versionControl:
            VERSION_CONTROL.versionControl,

        },

      });

      return result;
    });

    console.log(`[SESSION] s=${userData.sessionId} started participant=${userData.participantId} version=${assignment.version}`);
    warmUpModel();

    // The assignment is NOT sent to the browser (it would reveal the
    // study conditions in dev tools). It is stored in the database.
    res.json({
      success: true,
    });

  } catch (err) {

    console.error(`[ERROR] s=${req.body?.userData?.sessionId} start session: ${why(err)}`);

    res.status(500).json({
      error:
        "We couldn't start your session. Please try again.",
    });

  }

});

/**
 * ==========================================================
 * Resume Session
 * ==========================================================
 */

router.get("/resume/:sessionId", async (req, res) => {

  try {

    const session =
      await prisma.session.findUnique({

        where: {
          id: req.params.sessionId,
        },

        include: {
          answers: true,
        },

      });

    if (!session) {

      console.warn(`[SESSION] s=${req.params.sessionId} resume: session not found`);

      res.status(404).json({
        error:
          "Session not found",
      });

      return;

    }

    console.log(`[SESSION] s=${session.id} resumed at question ${session.currentIndex}`);
    warmUpModel();

    // Remove everything that reveals the study conditions before the
    // session goes to the browser.
    const {
      experimentVersion,
      wrongnessImplementation,
      structureCriteria,
      intentCriteria,
      answers,
      ...visibleSession
    } = session;

    res.json({
      ...visibleSession,
      answers: answers.map(
        ({ errorCondition, wrongExplanation, ...visibleAnswer }) =>
          visibleAnswer
      ),
    });

  } catch (err) {

    console.error(`[ERROR] s=${req.params.sessionId} resume session: ${why(err)}`);

    res.status(500).json({
      error:
        "We couldn't restore your session. Please try again.",
    });

  }

});

/**
 * ==========================================================
 * Delete Session
 * ==========================================================
 */

router.post("/delete", async (req, res) => {

  try {

    const { sessionId } = req.body;

    if (!sessionId) {

      res.status(400).json({
        error:
          "Missing sessionId",
      });

      return;

    }

    const answers =
      await prisma.answer.findMany({

        where: {
          sessionId,
        },

        select: {
          audioFile: true,
        },

      });

    const filePaths =
      answers
        .map((a: { audioFile: string | null }) => a.audioFile)
        .filter(
          (p:any): p is string => !!p
        );

    if (filePaths.length > 0) {

      await supabase.storage

        .from("interview-audios")

        .remove(filePaths);

    }

    await prisma.$transaction([

      prisma.answer.deleteMany({

        where: {
          sessionId,
        },

      }),

      prisma.session.delete({

        where: {
          id: sessionId,
        },

      }),

    ]);

    console.log(`[SESSION] s=${sessionId} deleted (participant quit or withdrew)`);

    res.json({
      success: true,
    });

  } catch (err) {

    console.error(`[ERROR] s=${req.body?.sessionId} delete session: ${why(err)}`);

    res.status(500).json({
      error:
        "Delete failed",
    });

  }

});

/**
 * ==========================================================
 * Feedback Viewed
 * ==========================================================
 */

router.post("/viewed", async (req, res) => {

  try {

    const {
      sessionId,
      questionIndex,
      type,
    } = req.body;

    await prisma.answer.update({

      where: {

        sessionId_questionIndex: {

          sessionId,

          questionIndex,

        },

      },

      data:

        type === "A"

          ? {
              viewedFeedbackA: true,
            }

          : {
              viewedFeedbackB: true,
            },

    });

    res.json({
      success: true,
    });

  } catch (err) {

    console.error(`[ERROR] s=${req.body?.sessionId} q=${req.body?.questionIndex} save feedback viewed: ${why(err)}`);

    res.status(500).json({

      error:
        "Failed to update viewed status",

    });

  }

});

/**
 * ==========================================================
 * Update Current Question
 * ==========================================================
 */

router.post("/update-index", async (req, res) => {

  try {

    const {
      sessionId,
      questionIndex,
    } = req.body;

    if (!sessionId) {

      res.status(400).json({
        error:
          "Missing sessionId",
      });

      return;

    }

    await prisma.session.update({

      where: {
        id: sessionId,
      },

      data: {
        currentIndex:
          questionIndex,
      },

    });

    console.log(`[SESSION] s=${sessionId} moved on to question ${questionIndex}`);

    res.json({
      success: true,
    });

  } catch (err) {

    console.error(`[ERROR] s=${req.body?.sessionId} update question index: ${why(err)}`);

    res.status(500).json({
      error:
        "Failed to update index",
    });

  }

});

/**
 * ==========================================================
 * Complete Session
 * ==========================================================
 */

router.post("/complete", async (req, res) => {

  try {

    const { sessionId } = req.body;

    if (!sessionId) {

      res.status(400).json({
        error:
          "Missing sessionId",
      });

      return;

    }

    await prisma.session.update({

      where: {
        id: sessionId,
      },

      data: {
        status: "complete",
      },

    });

    console.log(`[SESSION] s=${sessionId} completed`);

    res.json({
      success: true,
    });

  } catch (err) {

    console.error(`[ERROR] s=${req.body?.sessionId} complete session: ${why(err)}`);

    res.status(500).json({
      error:
        "We couldn't finish your interview. Please try again.",
    });

  }

});

export default router;