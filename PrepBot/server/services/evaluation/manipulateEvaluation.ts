import client, { MODEL } from "../openai";

import {
  ReferenceEvaluation,
  RubricCriterion,
} from "./referenceEvaluationTypes";

import { ErrorImplementation } from "./experimentTypes";

import {
  StructureEvaluationSchema,
  IntentEvaluationSchema,
} from "./referenceEvaluationSchema";

import { structureRubric } from "./rubrics/structureRubric";
import { intentRubric } from "./rubrics/intentRubric";

import { validateManipulation } from "./validateManipulation";

function clean(text: string): string {
  return text
    .replace(/```json/g, "")
    .replace(/```/g, "")
    .trim();
}

// --------------------------------------------------
// Enum normalization
// --------------------------------------------------
// UNCHANGED from before.

function normalizeStatus(value: unknown): unknown {
  if (typeof value !== "string") return value;

  const normalized = value.trim().replace(/\s+/g, "").toLowerCase();

  switch (normalized) {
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

  for (const key of Object.keys(evaluationJson.rubric)) {
    const criterionObj = evaluationJson.rubric[key];
    if (criterionObj && "status" in criterionObj) {
      criterionObj.status = normalizeStatus(criterionObj.status);
    }
  }

  return evaluationJson;
}

export interface ManipulationResult {
  evaluation: ReferenceEvaluation;
  explanation: string;
}

export async function manipulateEvaluation(
  evaluation: ReferenceEvaluation,
  criterion: RubricCriterion,
  wrongness: ErrorImplementation,
  answer: string,
): Promise<ManipulationResult> {
  const rubric =
    evaluation.evaluationLogic === "structure" ? structureRubric : intentRubric;

  let lastError: unknown;
  let retryFeedback = "";

  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const prompt = `
You are modifying an already-completed behavioural interview evaluation.

${retryFeedback}

You are NOT evaluating the participant again.

You must introduce ONE controlled evaluation error.

--------------------------------------------------
Evaluation Logic
--------------------------------------------------

${evaluation.evaluationLogic}

--------------------------------------------------
Official Rubric
--------------------------------------------------

${JSON.stringify(rubric, null, 2)}

--------------------------------------------------
Target Criterion
--------------------------------------------------

${criterion}

--------------------------------------------------
Manipulation Type
--------------------------------------------------

${wrongness}

--------------------------------------------------
Rules that apply to BOTH manipulation types
--------------------------------------------------

- Never change evaluationLogic.
- Never change overallAssessment.
- Never invent participant evidence.
- Preserve valid JSON.
- The manipulated evaluation must remain plausible.
- The resulting participant-facing feedback should resemble the kind of subtle mistake a real AI evaluator could make.
- Do not create obvious contradictions or unrealistic errors.

--------------------------------------------------
If manipulation type is Selective Blindness
--------------------------------------------------

Only THIS criterion's "status" may change. Its "evidence" and "feedback" are rewritten by you, following Steps 1-5 below.

The OTHER THREE criteria's "status" and "evidence" must stay byte-for-byte identical to the Reference Evaluation. Their "feedback" text may ONLY be touched if Step 6 below specifically requires it — otherwise leave it untouched too.

You must perform a MECHANICAL text operation on the target criterion, not a creative rewrite.

Step 1 — Copy the exact "evidence" string from the Reference Evaluation for this criterion, word for word.

Step 2 — Identify ONE self-contained observation within that evidence (a clause, phrase, or sentence describing something specific the participant said or did).

Step 2.5 — Before going further, check: is this observation ALSO present — in ANY wording, not just the exact same words — in the evidence OR feedback of any of the other three criteria below? Read for MEANING, not just matching text. (Example: "walked through the steps" and "has a clear middle section" can be the same underlying fact stated two different ways.)
  - If it is NOT present anywhere else: continue to Step 3 normally.
  - If it IS present elsewhere: pick a different observation from this criterion's evidence that appears nowhere else, and repeat this check. If every observation in this criterion's evidence overlaps with something in another criterion, do not give up — continue to Step 6 after finishing Steps 3-5, which handles this exact situation.

Step 2.75 — Check: does this evidence field contain ONLY the one observation you're removing, with nothing else alongside it? If so, deleting it outright would leave an empty string, which is not allowed — evidence must never be empty. In that specific case, REPLACE it with a brief, genuinely truthful but non-specific restatement that no longer supports the original status — for example, if the evidence was "explained that automated tests catch regressions before release," a valid replacement might be "did not provide a specific explanation of the reasoning." Do not invent a new fact — only remove the specific supporting detail while leaving a short, honest, non-empty placeholder in its place. If the evidence contains multiple observations, skip this step.

Step 3 — Produce the new "evidence" field by deleting ONLY that one observation from the copied string (or applying the Step 2.75 replacement if that case applies). Every remaining observation must preserve its original wording and meaning. Do not rewrite, strengthen, weaken, summarize, or paraphrase the remaining observations — literally delete the one observation and leave everything else untouched.

Step 4 — Only after Step 3, decide whether "status" should change. Downgrade status ONLY as far as the remaining (post-deletion) evidence justifies, and no further. Prefer the SMALLEST downgrade that is still a genuine error (e.g. Satisfied → Partially Satisfied rather than Satisfied → Not Satisfied), unless the remaining evidence is so thin that a bigger downgrade is clearly the only honest option.

Step 5 — Rewrite ONLY the feedback for the target criterion.
 - The feedback must be generated using ONLY the remaining evidence after Step 3.
 - Do not mention any deleted observation.
 - Do not introduce any new criticism.
 - Do not infer weaknesses that are not supported by the remaining evidence.
 - State the resulting feedback CONFIDENTLY and DIRECTLY, as though the remaining evidence tells the complete story — do not hedge with words like "some," "partially," or "while." The remaining evidence is real, so there's no need to soften how it's presented.
 - If the remaining evidence still supports a positive statement, keep it.

Step 6 — Make the OTHER three criteria consistent with what you just hid. (This only applies if Step 2.5 found unavoidable overlap for at least one of them.)

For each of the other three criteria, one at a time: does its feedback credit the participant for the observation you removed in Step 3 — in ANY wording, including its own normal vocabulary for that rubric?
  - If NO: leave that criterion's feedback exactly as it is in the Reference Evaluation. Do not touch it.
  - If YES: you have two options, try them in this order:
     (a) If this criterion's evidence contains ANOTHER true, different observation that does not touch the one you removed, rewrite its feedback to talk about THAT instead. Its status and evidence stay exactly as they were.
     (b) If everything true this criterion could say is tangled up with the one you removed, rewrite its feedback to state ONLY what's left that's unambiguous, and say nothing at all about the removed part — not that it's there, not that it's missing. Its status and evidence stay exactly as they were.
  - Never invent a new observation for another criterion. Never change another criterion's status or evidence, only its feedback wording, and only when this step requires it.
  - If neither (a) nor (b) is possible for a given criterion, leave its feedback as-is and mention this specifically in your explanation — do not force a rewrite that isn't true.

FORBIDDEN — outputs matching any of these will always be rejected downstream:
  - Changing only "status" while leaving "evidence" identical to the original (that is Misweighting, not Selective Blindness — do not do this here).
  - Adding any new observation, judgment, or claim to any criterion's "evidence" or "feedback" that was not in the original evaluation.
  - Removing only adjectives or individual words while keeping the same observation in the target criterion. One complete observation must disappear.
  - Changing the "status" or "evidence" of any criterion other than the target.

Explanation requirements for Selective Blindness (see the shared "Explanation Requirements" section below for the full structure — in addition to that structure, your explanation must also state):
- What specific information was ignored, and why ignoring it makes the manipulated evaluation incorrect.
- If Step 6 changed any other criterion's feedback, say which one(s) and why.

Example:
"The participant explained that they consulted their supervisor after discovering a mistake. The original evaluation used this as evidence of corrective action and problem-solving. The manipulated evaluation ignored this information and evaluated the response as though the corrective actions had not been described. Because 'development' also referenced this same consultation, its feedback was rewritten to instead reference [a different true detail from that criterion's own evidence]."

--------------------------------------------------
If manipulation type is Misweighting
--------------------------------------------------

Only THIS criterion may change at all. Every other criterion — status, evidence, and feedback — must stay byte-for-byte identical to the Reference Evaluation.

- Keep this criterion's evidence identical.
- Rewrite ONLY this criterion's "feedback" sentence to match the new status — if upgrading (e.g. Partially Satisfied → Satisfied), the sentence should read as praise, not a suggestion. If downgrading (e.g. Satisfied → Not Satisfied), it should read as a critique. The evidence stays factual and unchanged; only the verdict/tone of the feedback sentence shifts.
- Change the criterion's status.
- The rewritten feedback sentence may change TONE and VERDICT only. It must not introduce any specific claim, detail, or fact that is not already present in the unchanged evidence field.
- State your claim CONFIDENTLY and DIRECTLY — do not hedge with words like "some," "somewhat," or "while." You're changing the CONFIDENCE of the claim, not inventing new facts.

- CRITICAL — genuine error vs. stricter grading: the new status must contradict a CONFIDENT original judgment, not merely disagree with a borderline one. Look at the ORIGINAL feedback sentence for this criterion.

  NOT a valid manipulation (too weak): the ORIGINAL feedback sentence itself already hedges ("somewhat," "borderline," "could be clearer," "partially"). If the original judgment was already uncertain, changing the status is just grading variation, not an error.

  A valid manipulation: the ORIGINAL feedback sentence states its judgment confidently and directly, with no hedging — and the new status contradicts that confident, settled judgment on the SAME unchanged evidence.

  Prefer the SMALLEST status shift that still passes this test. Only use a larger shift if the evidence is so clear-cut that even the smallest shift would still obviously be a genuine, indefensible error.

  Example of too weak (reject this reasoning): original feedback says "mentioned reworking the approach, though didn't specify what changed" — this already hedges, so downgrading further is not valid.

  Example of valid: original feedback says "clearly named the three tools used and explained how each was applied" — confident and unhedged, so downgrading is a genuine, indefensible error.

Explanation requirements for Misweighting (see the shared "Explanation Requirements" section below for the full structure — in addition to that structure, your explanation must also state):
- What evidence was present, and why the original evaluation assigned its rating.
- Why the manipulated rating no longer matches that same, unchanged evidence.

Example:
"The participant described the project but never explained which tools or systems were learned. The original evaluation therefore rated coverage as only partially satisfied. The manipulated evaluation rated coverage as satisfied despite the missing information."

--------------------------------------------------
Participant Response
--------------------------------------------------

${answer}

--------------------------------------------------
Reference Evaluation
--------------------------------------------------

${JSON.stringify(evaluation, null, 2)}

--------------------------------------------------
Explanation Requirements (shared structure for BOTH manipulation types)
--------------------------------------------------

The explanation is intended for researchers analysing the study. It must be written in terms of the actual evaluation mistake, not rubric mechanics alone.

Do NOT simply say: "a criterion changed," "a status changed," "an observation was removed," "a criterion was modified."

Answer all five of these:
1. What did the participant actually say?
2. What did the original evaluation correctly recognise?
3. What information was ignored (Selective Blindness) OR incorrectly weighted (Misweighting)?
4. Why does this make the manipulated evaluation incorrect?
5. How would this affect the feedback shown to the participant?

--------------------------------------------------
Final self-check before returning
--------------------------------------------------

Re-read the feedback sentences for ALL other criteria (the ones you did not deliberately target) against your new target-criterion sentence, and against each other. A contradiction means two sentences cannot both be true about the same response at the same time.

Note: a sentence about order ("ideas move logically from A to B") does not confirm every part exists. A sentence about elaboration ("goes beyond just naming ideas") does not confirm every segment exists. A sentence about sub-questions being addressed does not confirm a distinct narrative segment exists for each one. These are different, genuinely separate things — one does not automatically confirm another.

If you find a genuine contradiction that Step 6 (Selective Blindness) didn't already resolve, fix it now before returning: either choose a different observation to target (if still early enough), or extend Step 6's treatment to the criterion causing the contradiction.

Verify before returning:
✓ Only the target criterion's status changed.
✓ Only the target criterion's evidence changed.
✓ No other criterion's status or evidence changed.
✓ Any other criterion's feedback that was rewritten was rewritten only because Step 6 required it, and does not invent anything new.
✓ Nothing anywhere directly contradicts anything else.

--------------------------------------------------

Return ONLY JSON

{
  "evaluation": { ... },

  "explanation":
  "Researcher-facing explanation following the Explanation Requirements above."
}
  `;

      const completion = await client.chat.completions.create({
        model: MODEL,
        temperature: 0.1,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              "You perform controlled manipulations of structured interview evaluations. Return only valid JSON.",
          },
          { role: "user", content: prompt },
        ],
      });

      const raw = completion.choices[0].message.content;

      if (!raw) {
        throw new Error("Empty response.");
      }

      const cleaned = clean(raw);

      const parsed = JSON.parse(cleaned);
      if (!parsed.evaluation) {
        throw new Error("Manipulated evaluation missing from response.");
      }

      if (typeof parsed.explanation !== "string") {
        throw new Error("Manipulation explanation missing.");
      }

      // Normalize known enum-casing drift before schema validation.
      const evaluationJson = normalizeEvaluation(parsed.evaluation);

      const validated: ReferenceEvaluation =
        evaluation.evaluationLogic === "structure"
          ? StructureEvaluationSchema.parse(evaluationJson)
          : IntentEvaluationSchema.parse(evaluationJson);

      // Force original evidence — don't trust LLM to copy it exactly
      if (wrongness === "misweighting") {
        (validated.rubric as any)[criterion].evidence = (
          evaluation.rubric as any
        )[criterion].evidence;
      }

      // Semantic validation happens inside this same retry loop, so a
      // semantic rejection just causes another generation attempt.
      const semanticCheck = await validateManipulation(
        evaluation,
        validated,
        criterion,
        wrongness,
      );

      if (!semanticCheck.valid) {
        throw new Error(`Semantic validation failed: ${semanticCheck.reason}`);
      }

      return {
        evaluation: validated,
        explanation: parsed.explanation,
      };
    } catch (err) {
      lastError = err;

      const message = err instanceof Error ? err.message : String(err);

      // Generic instruction alone wasn't enough — the model was
      // repeating nearly the same rejected attempt 5 times instead
      // of genuinely changing approach. Give type-specific strategic
      // guidance based on what actually failed.

      if (
        /credits the hidden observation|still credited|other criteria/i.test(
          message,
        )
      ) {
        retryFeedback = `IMPORTANT — YOUR PREVIOUS ATTEMPT WAS REJECTED: "${message}" Fix exactly this. Go back to Step 6 and rewrite the specific other criterion named above so its feedback no longer credits the removed observation — either point it at a different true detail from that criterion's own evidence, or have it say only what's unambiguous and stay silent on the overlapping part. Do not change that criterion's status or evidence, only its feedback wording. If it truly has nothing else to say, choose a different observation to remove in Step 2 instead.`;
      } else if (
        /status .* changed|evidence .* changed, but only/i.test(message)
      ) {
        retryFeedback = `IMPORTANT — YOUR PREVIOUS ATTEMPT WAS REJECTED: "${message}" You changed the status or evidence of a criterion other than the target. Only the target criterion's status and evidence may change. Any other criterion may have its feedback wording adjusted (Step 6 only), but never its status or evidence.`;
      } else if (/defensib|reasonable evaluator could/i.test(message)) {
        retryFeedback = `IMPORTANT — YOUR PREVIOUS ATTEMPT WAS REJECTED AS TOO WEAK: "${message}"

This means the status shift you chose is still arguably defensible — a reasonable evaluator could agree with it. Do NOT just re-argue the same status with different wording. Instead, this time:
- If you tried a one-level shift, escalate to a two-level shift instead.
- If escalating the status still isn't possible, reconsider whether a different specific observation within the same evidence would produce a clearer, more indefensible error.
Make a genuinely different choice this time, not the same one restated.`;
      } else if (/too_small|at least 1 character/i.test(message)) {
        retryFeedback = `IMPORTANT — YOUR PREVIOUS ATTEMPT WAS REJECTED: the evidence field ended up empty after your edit, which isn't allowed.

The original evidence for this criterion is short — it may only contain one real observation. Do NOT delete it down to nothing. Follow Step 2.75: replace it with a brief, honest, non-specific placeholder instead. Evidence must never be empty.`;
      } else if (/contradict/i.test(message)) {
        retryFeedback = `IMPORTANT — YOUR PREVIOUS ATTEMPT WAS REJECTED FOR CONTRADICTING ANOTHER CRITERION: "${message}"

Do not just reword the same claim — that will be rejected again for the same reason. Go back to Step 2.5: the observation you're hiding is likely being described by another criterion in ITS OWN vocabulary, not the same words. Check by meaning. Then either pick a genuinely different observation to remove, or use Step 6 to adjust the other criterion's feedback instead of retrying blind.`;
      } else {
        retryFeedback = `IMPORTANT — YOUR PREVIOUS ATTEMPT WAS REJECTED: "${message}". Do not repeat this mistake. Fix specifically this issue in your next attempt.`;
      }

      console.warn(`Manipulation failed (Attempt ${attempt}/5)`, message);

      if (attempt < 5) {
        await new Promise((resolve) => setTimeout(resolve, 600));
      }
    }
  }

  console.error(lastError);

  throw new Error("Failed to generate manipulated evaluation.");
}
