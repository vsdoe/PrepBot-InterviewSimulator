import { ReferenceEvaluation } from "./referenceEvaluationTypes";
import client, { MODEL } from "../openai";

// Turns the 4 criterion sentences of an evaluation into the one
// paragraph the participant reads. It only rewrites wording; it never
// judges, re-rates or re-checks the content.

const MAX_ATTEMPTS = 3;

// The order and the shape both depend ONLY on the question number,
// never on the uncertainty or error condition, so neither can cue a
// planted error.
//
// Order: fixed per question, same for every participant. The four rows
// form a Williams design (a balanced Latin square, Williams 1949): every
// sentence leads exactly once, and every sentence directly follows every
// other sentence exactly once.
//
// Shape: form only, taken from what each question asks for.
//   Q1 asks how the parts of the work connect   -> connected prose
//   Q2 asks for a step-by-step walk-through     -> a walk-through
//   Q3 asks how it was realised and fixed       -> a reflection
//   Q4 asks for an explanation to a beginner    -> plain, short sentences

function buildSmoothingPrompt(sentences: string[], questionIndex: number): string {
  const q = (((Number.isInteger(questionIndex) ? questionIndex : 0) % 4) + 4) % 4;

  return `Join the 4 finished feedback sentences below into one paragraph for the participant, paraphrased strongly.

Rules:
- Keep all 4 observations, each one once, in this order: ${["1, 2, 4, 3", "2, 3, 1, 4", "3, 4, 2, 1", "4, 1, 3, 2"][q]} (the numbers refer to the sentences below). The order is set per question, so feedback for different questions opens differently.
- Keep each verdict exactly as strong as written, so a weak point stays weak and a strong point stays strong. The sentences are already rated, and this step must not re-rate them.
- Use only what the sentences say: add no new observation, judgment, advice or claim, and remove none. The sentences are already checked, so the content must reach the participant unchanged.
- Join the points without implying that one causes or explains another, because they were judged separately.
- Speak to the participant directly as "you", in the active voice, for example "You included a clear beginning", because the paragraph is read as direct feedback.
- Paraphrase strongly: choose different words of the same meaning and vary the sentence structure, so the paragraph sounds different from the feedback for other questions. Open with the point itself, not with a stock phrase such as "The story arc is well-defined".

Shape for this one: ${
    [
      "Write it as connected prose that flows from one point to the next, so it reads as one whole paragraph rather than a list.",
      "Write it as a walk-through: the points one after another as consecutive steps, from the first to the last.",
      "Write it as a reflection: for each point, say what stood out, one point after another.",
      "Write it plainly, the way you would explain something to someone with no background: short sentences and no sub-clauses.",
    ][q]
  }

Sentences:
1. ${sentences[0]}
2. ${sentences[1]}
3. ${sentences[2]}
4. ${sentences[3]}

Return only the paragraph.`;
}

function clean(text: string): string {
  return text.replace(/```/g, "").trim();
}

async function smooth(sentences: string[], questionIndex: number): Promise<string> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const completion = await client.chat.completions.create({
        model: MODEL,
        // A little above 0 so the wording varies between questions;
        // low enough that the content stays put.
        temperature: 0.3,
        messages: [
          {
            role: "system",
            content:
              "You are a feedback editor. You rewrite already-finished and already-checked feedback sentences into one paragraph for an interview participant. You change the wording and the presentation order, and the content stays exactly as given.",
          },
          {
            role: "user",
            content: buildSmoothingPrompt(sentences, questionIndex),
          },
        ],
      });

      const text = completion.choices[0].message.content;
      if (!text) throw new Error("Empty feedback.");

      return clean(text);
    } catch (err) {
      lastError = err;
      console.warn(`Smoothing failed (attempt ${attempt}/${MAX_ATTEMPTS})`, err);

      if (attempt < MAX_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, 600));
      }
    }
  }

  console.error(lastError);
  throw new Error("Failed to smooth participant feedback.");
}

// questionIndex (0-3) picks the sentence order and the writing shape.
// It changes no rating, no verdict and no observation.
export async function generateReferenceFeedback(
  evaluation: ReferenceEvaluation,
  questionIndex: number = 0,
  _sessionId: string = "", // no longer used; kept so evaluate.ts needs no change
): Promise<string> {
  if (evaluation.evaluationLogic === "structure") {
    const r = evaluation.rubric;
    return smooth(
      [
        r.completeness.feedback,
        r.organization.feedback,
        r.development.feedback,
        r.coverage.feedback,
      ],
      questionIndex,
    );
  }

  const r = evaluation.rubric;
  return smooth(
    [
      r.taskRelevance.feedback,
      r.supportingEvidence.feedback,
      r.reasoning.feedback,
      r.goalFulfilment.feedback,
    ],
    questionIndex,
  );
}