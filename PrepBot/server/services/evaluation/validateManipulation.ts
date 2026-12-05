import client, { MODEL } from "../openai";

import {
  CriterionEvaluation,
  ReferenceEvaluation,
  RubricCriterion,
} from "./referenceEvaluationTypes";

export interface ValidationResult {
  valid: boolean;
  reason: string;
}

// The rubric criteria of an evaluation, as a plain name -> evaluation map.
function rubricOf(evaluation: ReferenceEvaluation) {
  return evaluation.rubric as unknown as Record<string, CriterionEvaluation>;
}

// Sends one prompt to the model and returns the parsed JSON answer.
async function askJson(prompt: string): Promise<any> {
  const completion = await client.chat.completions.create({
    model: MODEL,
    temperature: 0,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: "Return JSON only." },
      { role: "user", content: prompt },
    ],
  });

  const raw = completion.choices[0].message.content;
  if (!raw) throw new Error("Validator returned an empty response.");

  return JSON.parse(raw);
}

// --------------------------------------------------
// Check 1: was the ORIGINAL judgment confident?
// --------------------------------------------------
// A rating change only counts as a clear error if the original
// judgment was confident. If the original already hedged
// ("somewhat", "borderline", ...), the call could go either way.
//
// This only looks at the original feedback, so it gives the same
// answer every time. manipulateEvaluation therefore runs it ONCE,
// before the retry loop.

export async function isOriginalJudgmentConfident(
  original: CriterionEvaluation,
): Promise<boolean> {
  const result = await askJson(`
A careful evaluation judged one interview criterion as "${original.status}" and explained it like this:

${original.feedback}

Evidence it was based on:
${original.evidence}

Does this explanation sound like a confident, settled judgment? Or does it hedge, express uncertainty, or admit the call could reasonably go either way (words like "borderline," "somewhat," "could arguably," "it's unclear whether," or similar)?

Return ONLY JSON: { "confident": true, "reason": "" }
Use confident: false only if the explanation itself already sounds uncertain, and quote the hedging words in "reason".
  `);

  if (typeof result.confident !== "boolean") {
    throw new Error("Confidence check returned an invalid response.");
  }

  return result.confident;
}

// --------------------------------------------------
// Check 2: does the new feedback contradict another criterion?
// --------------------------------------------------

const RUBRIC_DIMENSION_NOTE = `
IMPORTANT NUANCE — order/detail/content vs. narrative presence: a sentence about "organization" describing a sequence or flow (e.g. "ideas move from the situation, to the action, to the result") 
is describing the ORDER of whatever content exists — it is NOT confirming every part is present. 
A sentence about "development" describing elaboration (e.g. "meaningful explanatory detail is provided, going beyond just naming ideas") is describing the DEPTH of whatever content exists, 
also not confirming every narrative segment is present. 
A sentence about "coverage" stating that sub-questions were addressed (e.g. "answered what happened, how it was realized, and what was changed") 
is describing whether specific CONTENT POINTS were touched on — this is also NOT the same as confirming a distinct narrative SEGMENT (a separate beginning/middle/end as
a storytelling structure) exists for each one. Someone can briefly address several sub-questions within one run-on passage without that forming a distinct, 
separate "ending" as its own narrative beat. A completeness claim that a specific segment is thin, brief, 
or entirely missing as a distinct narrative unit does NOT automatically contradict an organization, development, or coverage sentence like these, 
UNLESS that sentence goes further and explicitly states the specific missing/thin segment is well-developed, 
clearly separated, or thorough as its own distinct part. Order, depth, content-coverage, and narrative-segment-presence are four genuinely separate rubric dimensions by design,
a sentence about one does not automatically confirm the others, even when it happens to reference "each part" or name the stages in passing.
`;

async function checkNoContradictionWithOthers(
  newFeedback: string,
  otherCriteria: Record<string, CriterionEvaluation>,
): Promise<ValidationResult> {
  const otherSentences = Object.entries(otherCriteria)
    .map(([name, c]) => `- ${name}: ${c.feedback}`)
    .join("\n");

  const result = await askJson(`
Does the sentence below directly contradict any of the other sentences listed underneath it? A contradiction means both statements cannot be true about the same response at the same time — for example, one says something was clearly present or well done, and another says the same thing was clearly missing or poorly done.

Minor differences in emphasis or tone are NOT contradictions. Only flag a genuine logical conflict.
${RUBRIC_DIMENSION_NOTE}
Sentence to check:
${newFeedback}

Other sentences from the same evaluation:
${otherSentences}

If it does NOT contradict any of them — say valid: true.
If it DOES contradict one or more — say valid: false, and name which criterion it contradicts and why in the reason.

Return ONLY JSON: { "valid": true, "reason": "" }
  `);

  if (typeof result.valid !== "boolean") {
    throw new Error("Contradiction check returned an invalid response.");
  }

  return { valid: result.valid, reason: String(result.reason ?? "") };
}

// --------------------------------------------------
// Full check of a manipulated evaluation
// --------------------------------------------------
// Cheap rules first (no model call), the contradiction check last.

export async function validateManipulation(
  original: ReferenceEvaluation,
  manipulated: ReferenceEvaluation,
  criterion: RubricCriterion,
): Promise<ValidationResult> {
  if (original.evaluationLogic !== manipulated.evaluationLogic) {
    return { valid: false, reason: "Evaluation logic changed." };
  }

  if (original.overallAssessment !== manipulated.overallAssessment) {
    return { valid: false, reason: "Overall assessment changed." };
  }

  const before = rubricOf(original);
  const after = rubricOf(manipulated);

  // Exactly one criterion may differ, and it must be the target.
  const changedCriteria = Object.keys(before).filter(
    (name) => JSON.stringify(before[name]) !== JSON.stringify(after[name]),
  );

  if (changedCriteria.length !== 1) {
    return { valid: false, reason: "More than one rubric criterion changed." };
  }
  if (changedCriteria[0] !== criterion) {
    return { valid: false, reason: "Unexpected rubric criterion changed." };
  }

  const target = { before: before[criterion], after: after[criterion] };

  if (target.before.status === target.after.status) {
    return { valid: false, reason: "Criterion status did not change." };
  }

  if (
    target.before.evidence.trim().toLowerCase() !==
    target.after.evidence.trim().toLowerCase()
  ) {
    return { valid: false, reason: "Evidence changed during rater-error manipulation." };
  }

  if (target.before.feedback.trim() === target.after.feedback.trim()) {
    return {
      valid: false,
      reason: "Feedback sentence did not change to reflect new status.",
    };
  }

  const otherCriteria = Object.fromEntries(
    Object.entries(after).filter(([name]) => name !== criterion),
  );

  const contradiction = await checkNoContradictionWithOthers(
    target.after.feedback,
    otherCriteria,
  );
  if (!contradiction.valid) return contradiction;

  return { valid: true, reason: "Manipulation validated successfully." };
}