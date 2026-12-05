import { ReferenceEvaluation } from "./referenceEvaluationTypes";
import client, { MODEL } from "../openai";

// Turns the 4 criterion sentences of an evaluation into one smooth
// paragraph. It only polishes wording; it never judges the content.

const MAX_ATTEMPTS = 3;

function clean(text: string): string {
  return text.replace(/```/g, "").trim();
}

function buildSmoothingPrompt(sentences: string[]): string {
  return `You are given 4 sentences. Each one is already finalized and correct. Do not judge, verify, evaluate, or reconsider any of them.

Your ONLY task is smoothing: fix capitalization at sentence boundaries, vary the transition words so they do not repeat mechanically, and lightly merge sentences where it reads more naturally. The specific fact and verdict in each sentence must still clearly appear in your output, unchanged in meaning.

Do NOT add any new observation, judgment, or claim.
Do NOT remove any observation.
Do NOT soften a negative sentence or inflate a positive one.
Do NOT imply a cause-and-effect relationship between sentences that was not already stated.
Do NOT reorder the sentences.

Sentences:
1. ${sentences[0]}
2. ${sentences[1]}
3. ${sentences[2]}
4. ${sentences[3]}

Return ONLY the smoothed paragraph, nothing else.`;
}

async function smooth(sentences: string[]): Promise<string> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const completion = await client.chat.completions.create({
        model: MODEL,
        temperature: 0.1,
        messages: [
          {
            role: "system",
            content:
              "You lightly smooth already-finalized sentences into flowing prose. You never judge, verify, or reconsider their content.",
          },
          { role: "user", content: buildSmoothingPrompt(sentences) },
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

export async function generateReferenceFeedback(
  evaluation: ReferenceEvaluation,
): Promise<string> {
  if (evaluation.evaluationLogic === "structure") {
    const r = evaluation.rubric;
    return smooth([
      r.completeness.feedback,
      r.organization.feedback,
      r.development.feedback,
      r.coverage.feedback,
    ]);
  }

  const r = evaluation.rubric;
  return smooth([
    r.taskRelevance.feedback,
    r.supportingEvidence.feedback,
    r.reasoning.feedback,
    r.goalFulfilment.feedback,
  ]);
}