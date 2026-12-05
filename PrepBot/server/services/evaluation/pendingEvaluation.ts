// ==========================================================
// Pending evaluation results (kept on the server only)
// ==========================================================
// /api/evaluate must NOT send the experiment condition (wrong/correct),
// the wrongness type or the manipulation log to the browser, because
// a participant could read them in the browser dev tools.
//
// Instead, evaluate.ts keeps them here, and /api/session/answer picks
// them up when it saves the answer. The browser only ever sees the
// two feedback texts and the uncertainty setting (which it needs).
//
// Note: this lives in the server's memory, so it assumes ONE server
// process. If the server restarts between "evaluate" and "answer"
// (a few seconds), the answer is not saved and the participant is
// asked to record again.
// ==========================================================

export type PendingEvaluation = {
  uncertainty: string;
  errorCondition: string;
  wrongExplanation: string | null;
};

const ONE_HOUR = 60 * 60 * 1000;

const pending = new Map<string, { value: PendingEvaluation; savedAt: number }>();

const keyOf = (sessionId: string, questionIndex: number) =>
  `${sessionId}:${questionIndex}`;

export function stashEvaluation(
  sessionId: string,
  questionIndex: number,
  value: PendingEvaluation,
): void {
  const now = Date.now();

  // Drop old entries so the map cannot grow forever.
  for (const [key, entry] of pending) {
    if (now - entry.savedAt > ONE_HOUR) pending.delete(key);
  }

  // Re-recording an answer simply overwrites the old entry.
  pending.set(keyOf(sessionId, questionIndex), { value, savedAt: now });
}

export function getEvaluation(
  sessionId: string,
  questionIndex: number,
): PendingEvaluation | null {
  return pending.get(keyOf(sessionId, questionIndex))?.value ?? null;
}

export function clearEvaluation(sessionId: string, questionIndex: number): void {
  pending.delete(keyOf(sessionId, questionIndex));
}