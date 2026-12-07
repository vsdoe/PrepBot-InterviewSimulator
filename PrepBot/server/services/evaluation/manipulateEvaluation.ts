import client, { MODEL } from "../openai";

import {
  CriterionEvaluation,
  CriterionStatus,
  ReferenceEvaluation,
  RubricCriterion,
} from "./referenceEvaluationTypes";

import {
  StructureEvaluationSchema,
  IntentEvaluationSchema,
} from "./referenceEvaluationSchema";

import { structureRubric } from "./rubrics/structureRubric";
import { intentRubric } from "./rubrics/intentRubric";

import {
  isOriginalJudgmentConfident,
  validateManipulation,
} from "./validateManipulation";

// ==========================================================
// "Rater error" manipulation (severity or leniency on one criterion)
// ==========================================================
// Takes a finished (correct) evaluation and changes the rating of
// ONE criterion by moving it up or down the 3-level scale. The
// evidence stays identical and all other criteria stay untouched.
//
// Direction (our own design choice, see thesis):
//   Satisfied           -> down  ("severity": the AI is too harsh)
//   Not Satisfied       -> up    ("leniency": the AI is too generous)
//   Partially Satisfied -> random 50/50 coin flip
//
// How much the rating moves is left to the model. It is told to
// prefer one step, and we record how far it actually moved.
//
// If the ORIGINAL judgment was already hedged (borderline), the
// change is still made, but the result is tagged
// fallback = "borderline" so it can be filtered in the analysis.
// ==========================================================

const MAX_ATTEMPTS = 3;

export type Direction = "severity" | "leniency";

export interface ManipulationLog {
  criterion: RubricCriterion;
  originalStatus: CriterionStatus;
  newStatus: CriterionStatus;
  direction: Direction;
  levelsMoved: number; // 1 = one step, 2 = Satisfied <-> Not Satisfied
  attempts: number; // generation attempts used
  fallback: "none" | "borderline";
}

export interface ManipulationResult {
  evaluation: ReferenceEvaluation;
  explanation: string; // researcher-facing, never shown to participants
  log: ManipulationLog;
}

// --------------------------------------------------
// Small helpers
// --------------------------------------------------

const STATUS_SCALE: CriterionStatus[] = [
  "Not Satisfied",
  "Partially Satisfied",
  "Satisfied",
];

const rank = (status: CriterionStatus) => STATUS_SCALE.indexOf(status);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function rubricOf(evaluation: ReferenceEvaluation) {
  return evaluation.rubric as unknown as Record<string, CriterionEvaluation>;
}

function chooseDirection(original: CriterionStatus): Direction {
  if (original === "Satisfied") return "severity";
  if (original === "Not Satisfied") return "leniency";
  return Math.random() < 0.5 ? "severity" : "leniency";
}

function cleanJson(text: string): string {
  return text.replace(/```json/g, "").replace(/```/g, "").trim();
}

// The model sometimes changes the casing/spacing of status values.
function normalizeStatus(value: unknown): unknown {
  if (typeof value !== "string") return value;

  switch (value.trim().replace(/\s+/g, "").toLowerCase()) {
    case "satisfied":
      return "Satisfied";
    case "partiallysatisfied":
      return "Partially Satisfied";
    case "notsatisfied":
      return "Not Satisfied";
    default:
      return value;
  }
}

function normalizeEvaluation(evaluationJson: any): any {
  if (!evaluationJson?.rubric) return evaluationJson;

  for (const criterion of Object.values<any>(evaluationJson.rubric)) {
    if (criterion && "status" in criterion) {
      criterion.status = normalizeStatus(criterion.status);
    }
  }

  return evaluationJson;
}

// --------------------------------------------------
// Prompt
// --------------------------------------------------
// Order: fixed instructions first, case-specific content last.

const FIXED_INSTRUCTIONS = `
You are editing a finished behavioural-interview evaluation for a research study. You are NOT evaluating the participant again. Your job is to introduce exactly ONE controlled rating error.

Rules:
1. Change only the target criterion. Every other criterion (status, evidence, feedback), the evaluationLogic and the overallAssessment must stay exactly as they are in the reference evaluation.
2. In the target criterion, keep "evidence" exactly the same.
3. Change the target criterion's "status" in the direction given below.
4. Rewrite only the target criterion's "feedback" so it matches the new status (see rule 5). Do not invent any new fact about the participant's answer. Build the new verdict by weighting something the evidence already shows, for example a part that was brief or less clear, more or less heavily. This is what makes it a rater error and not a new observation.
5. Make the feedback exactly as strong as the new status, no more and no less, because it must read like the rubric line for that status:
   - Satisfied: clearly good, with nothing missing.
   - Partially Satisfied: say plainly what the participant did and what was missing or only brief. It must not sound fully good or fully missing.
   - Not Satisfied: clearly missing or absent.
6. State the feedback directly and confidently, without vague wording like "might" or "perhaps". You are changing the verdict, not inventing facts.
7. Prefer the smallest change (one step on the scale). Use a bigger change only if the evidence clearly requires it.
8. The result must look like a subtle mistake a real AI evaluator could make. It must not contradict the feedback of the other criteria.

Also write a short researcher-facing explanation (never shown to participants) that answers:
1. What did the participant actually say?
2. What did the original evaluation correctly recognise?
3. What was weighted incorrectly in the new rating?
4. Why is the new rating wrong for the same, unchanged evidence?
5. How would this change the feedback the participant sees?

Example explanation:
"The participant described the project but never explained which tools or systems were learned. The original evaluation therefore rated coverage as only partially satisfied. The manipulated evaluation rated coverage as satisfied despite the missing information."

Return ONLY JSON in this shape:
{
  "evaluation": { ...the full evaluation, with only the target criterion changed... },
  "explanation": "..."
}
`;

interface PromptInput {
  evaluation: ReferenceEvaluation;
  criterion: RubricCriterion;
  direction: Direction;
  originalConfident: boolean;
  answer: string;
  retryNote: string;
}

function buildPrompt(input: PromptInput): string {
  const { evaluation, criterion, direction, originalConfident, answer, retryNote } = input;

  const rubric =
    evaluation.evaluationLogic === "structure" ? structureRubric : intentRubric;

  const originalStatus = rubricOf(evaluation)[criterion].status;
  const originalRank = rank(originalStatus);

  const allowedStatuses =
    direction === "severity"
      ? STATUS_SCALE.slice(0, originalRank)
      : STATUS_SCALE.slice(originalRank + 1);

  const directionText =
    direction === "severity"
      ? "LOWER the rating (the AI is too harsh)."
      : "RAISE the rating (the AI is too generous).";

  const confidenceText = originalConfident
    ? "The original judgment is confident, so a different rating is a clear error."
    : "The original judgment is borderline. Change the rating anyway, as instructed.";

  return `${FIXED_INSTRUCTIONS}
--------------------------------------------------
This case
--------------------------------------------------
Evaluation logic: ${evaluation.evaluationLogic}
Target criterion: ${criterion}
Current status: ${originalStatus}
Direction: ${directionText}
Allowed new status: ${allowedStatuses.join(" or ")}
${confidenceText}

Official rubric:
${JSON.stringify(rubric, null, 2)}

Participant response:
${answer}

Reference evaluation:
${JSON.stringify(evaluation, null, 2)}
${retryNote}`;
}

// What to tell the model when its last attempt was rejected.
function buildRetryNote(rejection: string, direction: Direction): string {
  const shortReason = rejection.slice(0, 400);

  let advice: string;
  if (/direction/i.test(rejection)) {
    advice = `The rating must go ${direction === "severity" ? "DOWN" : "UP"}.`;
  } else if (/contradict/i.test(rejection)) {
    advice =
      "Keep the new feedback to what the evidence supports, so it does not contradict any other criterion's feedback.";
  } else if (/changed/i.test(rejection)) {
    advice =
      "Change ONLY the target criterion's status and feedback. Copy everything else exactly from the reference evaluation.";
  } else {
    advice = "Fix this specific problem and keep everything else the same.";
  }

  return `
--------------------------------------------------
Your previous attempt was rejected
--------------------------------------------------
Reason: ${shortReason}
${advice}
`;
}

// --------------------------------------------------
// One generation attempt (no validation yet)
// --------------------------------------------------

async function generateCandidate(
  prompt: string,
  evaluation: ReferenceEvaluation,
  criterion: RubricCriterion,
) {
  const completion = await client.chat.completions.create({
    model: MODEL,
    temperature: 0.1,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content:
          "You perform controlled edits of structured interview evaluations. Return only valid JSON.",
      },
      { role: "user", content: prompt },
    ],
  });

  const raw = completion.choices[0].message.content;
  if (!raw) throw new Error("Empty response.");

  const parsed = JSON.parse(cleanJson(raw));

  if (!parsed.evaluation) {
    throw new Error("Manipulated evaluation missing from response.");
  }
  if (typeof parsed.explanation !== "string") {
    throw new Error("Manipulation explanation missing.");
  }

  const normalized = normalizeEvaluation(parsed.evaluation);

  const candidate: ReferenceEvaluation =
    evaluation.evaluationLogic === "structure"
      ? StructureEvaluationSchema.parse(normalized)
      : IntentEvaluationSchema.parse(normalized);

  // Do not trust the model to copy the evidence word for word.
  rubricOf(candidate)[criterion].evidence = rubricOf(evaluation)[criterion].evidence;

  return { candidate, explanation: parsed.explanation as string };
}

// --------------------------------------------------
// Main function
// --------------------------------------------------

export async function manipulateEvaluation(
  evaluation: ReferenceEvaluation,
  criterion: RubricCriterion,
  answer: string,
  // Set by evaluate.ts: Structure and Intent run at the same time and must
  // succeed or fail together. When the other side has failed for good,
  // this returns true and we stop instead of starting another attempt.
  shouldStop?: () => boolean,
): Promise<ManipulationResult> {
  const original = rubricOf(evaluation)[criterion];
  const direction = chooseDirection(original.status);

  // Checked once, up front (see validateManipulation.ts). If the check
  // itself fails, assume the judgment was confident.
  let originalConfident = true;
  try {
    originalConfident = await isOriginalJudgmentConfident(original);
  } catch (err) {
    console.warn(`[MANIPULATION] confidence check failed for ${criterion}`, err);
  }

  let retryNote = "";
  let lastRejection = "";

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    // Outside the try on purpose: the catch below would otherwise treat
    // this as a rejected attempt and just try again.
    if (shouldStop?.()) {
      throw new Error("Stopped because the other side failed.");
    }

    try {
      const prompt = buildPrompt({
        evaluation,
        criterion,
        direction,
        originalConfident,
        answer,
        retryNote,
      });

      const { candidate, explanation } = await generateCandidate(
        prompt,
        evaluation,
        criterion,
      );

      // The rating must move in the assigned direction.
      const newStatus = rubricOf(candidate)[criterion].status;
      const moved = rank(newStatus) - rank(original.status);
      const wrongWay = direction === "severity" ? moved >= 0 : moved <= 0;

      if (wrongWay) {
        throw new Error(
          `Wrong direction: the rating must go ${direction === "severity" ? "down" : "up"} from "${original.status}", but the new status is "${newStatus}".`,
        );
      }

      const check = await validateManipulation(evaluation, candidate, criterion);
      if (!check.valid) {
        throw new Error(`Validation failed: ${check.reason}`);
      }

      return {
        evaluation: candidate,
        explanation,
        log: {
          criterion,
          originalStatus: original.status,
          newStatus,
          direction,
          levelsMoved: Math.abs(moved),
          attempts: attempt,
          fallback: originalConfident ? "none" : "borderline",
        },
      };
    } catch (err) {
      lastRejection = err instanceof Error ? err.message : String(err);
      retryNote = buildRetryNote(lastRejection, direction);

      console.warn(
        `[MANIPULATION] ${criterion}: attempt ${attempt}/${MAX_ATTEMPTS} rejected: ${lastRejection}`,
      );

      if (attempt < MAX_ATTEMPTS) await sleep(600);
    }
  }

  throw new Error(
    `Failed to generate manipulated evaluation (${criterion}): ${lastRejection}`,
  );
}