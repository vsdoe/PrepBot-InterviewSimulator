import express from "express";

import { generateReferenceEvaluation } from "../services/evaluation/generateReferenceEvaluation";
import { generateReferenceFeedback } from "../services/evaluation/generateReferenceFeedback";
import {
  manipulateEvaluation,
  ManipulationResult,
} from "../services/evaluation/manipulateEvaluation";
import { isEvaluableResponse } from "../services/evaluation/isEvaluableResponse";
import { getExperimentCondition } from "../services/evaluation/getExperimentCondition";
import { stashEvaluation } from "../services/evaluation/pendingEvaluation";

const router = express.Router();

// TESTING ONLY. With EVALUATE_DEBUG=true in .env, the response also
// contains the condition and the manipulation log, so the test scripts
// can read them. It MUST be off (not set) during the real study.
const DEBUG = process.env.EVALUATE_DEBUG === "true";

// Without this, a participant could tell "wrong" trials from "correct"
// ones by the wait alone: wrong trials run the manipulation and take
// about 55-95 s, correct ones about 25-30 s.
//
// So every trial waits until a target time drawn at random from the
// range the wrong trials actually take. Both conditions then show the
// same spread of waits, and nobody waits for the worst case every
// time. A trial that already took longer than its target is sent
// straight away. Skipped when testing (EVALUATE_DEBUG).
const PAD_MIN_SECONDS = 55;
const PAD_MAX_SECONDS = 95;

async function padWaitingTime(startedAt: number): Promise<void> {
  if (DEBUG) return;

  const target =
    (PAD_MIN_SECONDS + Math.random() * (PAD_MAX_SECONDS - PAD_MIN_SECONDS)) * 1000;
  const remaining = target - (Date.now() - startedAt);

  if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
}

// --------------------------------------------------
// Flags stored in the `wrongExplanation` field of an answer.
// Use them in the analysis to find trials that did not go as planned.
// --------------------------------------------------

// Manipulation failed completely: the participant saw the CORRECT
// feedback, although the trial is labelled "wrong". Exclude these.
const FAILED_FLAG = "MANIPULATION_FAILED_FALLBACK_TO_REFERENCE";

// The error was made on a criterion whose original judgment was
// borderline (hedged). Keep, but check in a sensitivity analysis.
const BORDERLINE_TAG = "[BORDERLINE_FALLBACK]";

// First line: tag + a machine-readable log (original/new rating,
// direction, levels moved, attempts). Then the readable explanations.
function buildWrongExplanation(
  structure: ManipulationResult,
  intent: ManipulationResult,
): string {
  const borderline =
    structure.log.fallback === "borderline" ||
    intent.log.fallback === "borderline";

  const log = { structure: structure.log, intent: intent.log };

  return [
    `${borderline ? BORDERLINE_TAG + " " : ""}[MANIPULATION_LOG] ${JSON.stringify(log)}`,
    "",
    `Structure:\n${structure.explanation}`,
    "",
    `Intent:\n${intent.explanation}`,
  ].join("\n");
}

router.post("/", async (req, res) => {
  const startedAt = Date.now();

  try {
    const { sessionId, question, answer, questionIndex } = req.body;

    const condition = await getExperimentCondition(sessionId, questionIndex);

    // Keeps the condition and the manipulation log on the SERVER, so
    // they cannot be read in the browser. /api/session/answer saves them.
    const keepOnServer = (wrongExplanation: string | null) =>
      stashEvaluation(sessionId, questionIndex, {
        uncertainty: condition.uncertainty,
        errorCondition: condition.error,
        wrongExplanation,
      });

    // Extra fields for the test scripts (empty during the real study).
    const debugFields = (wrongExplanation: string | null) =>
      DEBUG ? { errorCondition: condition.error, wrongExplanation } : {};

    // --------------------------------------------------
    // 1. Is there enough in the answer to evaluate?
    // --------------------------------------------------

    const structureEvaluable = await isEvaluableResponse(question, answer, "structure");
    const intentEvaluable = await isEvaluableResponse(question, answer, "intent");

    if (!structureEvaluable || !intentEvaluable) {
      keepOnServer("Evaluation skipped because the response was not evaluable.");

      res.json({
        uncertainty: condition.uncertainty,
        feedbackA:
          "Your response did not contain enough observable information to generate meaningful structured feedback.",
        feedbackB:
          "Your response did not contain enough observable information to generate meaningful content feedback.",
        ...debugFields("Evaluation skipped because the response was not evaluable."),
      });
      return;
    }

    // --------------------------------------------------
    // 2. Reference (correct) evaluations
    // --------------------------------------------------

    const structureReference = await generateReferenceEvaluation(question, answer, "structure");
    const intentReference = await generateReferenceEvaluation(question, answer, "intent");

    let structureEvaluation = structureReference;
    let intentEvaluation = intentReference;
    let wrongExplanation: string | null = null;

    // --------------------------------------------------
    // 3. "Wrong" trials: introduce the rating error
    // --------------------------------------------------
    // Structure and Intent succeed or fail TOGETHER. A "wrong" trial
    // means both feedback texts contain an error, so there is no valid
    // state where only one side is manipulated.

    if (condition.error === "wrong") {
      if (!condition.structureCriterion || !condition.intentCriterion) {
        throw new Error("Manipulation criteria missing.");
      }

      try {
        const structure = await manipulateEvaluation(
          structureReference,
          condition.structureCriterion,
          answer,
        );
        const intent = await manipulateEvaluation(
          intentReference,
          condition.intentCriterion,
          answer,
        );

        structureEvaluation = structure.evaluation;
        intentEvaluation = intent.evaluation;
        wrongExplanation = buildWrongExplanation(structure, intent);
      } catch (manipulationErr) {
        // Last resort: the participant gets the correct feedback on both
        // sides instead of an error. The trial keeps its "wrong" label
        // and carries FAILED_FLAG so it can be excluded.
        console.error(
          `[MANIPULATION_FALLBACK] session=${sessionId} questionIndex=${questionIndex}: ` +
            `manipulation failed, serving reference feedback. Flag this trial.`,
          manipulationErr,
        );

        wrongExplanation = FAILED_FLAG;
      }
    }

    // --------------------------------------------------
    // 4. Participant-facing feedback paragraphs
    // --------------------------------------------------

    // questionIndex picks the writing shape, and sessionId counterbalances
    // which point is read first (see generateReferenceFeedback.ts).
    // Neither changes any rating.
    const feedbackA = await generateReferenceFeedback(
      structureEvaluation,
      questionIndex
    );
    const feedbackB = await generateReferenceFeedback(
      intentEvaluation,
      questionIndex
    );

    console.log(
      `[EVALUATE] session=${sessionId} q=${questionIndex} condition=${condition.error} ` +
        `took ${((Date.now() - startedAt) / 1000).toFixed(1)}s`,
    );

    keepOnServer(wrongExplanation);
    await padWaitingTime(startedAt);

    // The browser only gets the feedback texts and the uncertainty setting.
    res.json({
      uncertainty: condition.uncertainty,
      feedbackA,
      feedbackB,
      ...debugFields(wrongExplanation),
    });
  } catch (err) {
    console.error("Evaluation error:", err);

    res.status(500).json({
      error:
        "We couldn't generate feedback for that answer. Please try recording it again.",
    });
  }
});

export default router;