import { MODEL } from "./services/openai";

// ==========================================================
// STUDY LOCK — PrepBot Main Study
// ==========================================================
// This file is the single source of truth for every setting that
// could change the participant's experience if edited mid-collection
// — the model, prompt/rubric logic, and the confidence threshold.
//
// RULE: once the main study starts, do NOT edit the *behavior* behind
// these versions (prompts, rubric definitions, thresholds) without
// also bumping the relevant version number below. Every session
// records which versions were active when that participant went
// through the study (see session.ts), so if anything ever needs to
// change mid-collection, there's a permanent record of exactly which
// participants experienced which version — instead of finding out
// after the fact that participants 1–15 and 16–40 weren't actually
// in the same study.
//
// Bump the version number, don't just silently edit the behavior.
// ==========================================================

export const VERSION = "1.0";

// Prompt logic version — bump if structurePrompt.ts, intentPrompt.ts,
// or the manipulation prompt in manipulateEvaluation.ts change in any
// way that could affect what a participant sees.
//   1.0 -> 1.1: Selective Blindness removed; direction chosen by code
//               (coin flip for "Partially Satisfied"); 3 retries;
//               borderline fallback; prompt reordered and shortened.
//   1.1 -> 1.2: final wording step rewritten so the feedback is less
//               repetitive: words may be varied within each criterion's
//               own territory, and each question gets the writing shape
//               that its own question type asks for (connected prose /
//               ordered steps / observation-then-change / plain short
//               sentences). The shape depends on the question number
//               only, never on the condition. Smoothing temperature
//               0.1 -> 0.3. Ratings, verdicts and observations unchanged.
//   1.2 -> 1.3: Q1 and Q3 shapes made concrete (Gemma ignored the soft
//               versions and wrote the same paragraph for both), and the
//               feedback must address the participant as "you" instead
//               of drifting into the passive voice.
//   1.3 -> 1.4: writing shapes tightened (each question now has one
//               checkable signature and bans the other three, so two
//               questions cannot drift into the same paragraph), and
//               which of the 4 points leads is counterbalanced per
//               session: every feedback used to open on narrative shape
//               / staying on topic. Depends on the question number and
//               the session id only, never on the condition; ratings,
//               verdicts and observations unchanged.
//   1.4 -> 1.5: Wording step: strong paraphrase, sentence order fixed per 
//               question (Williams design), form-only shape per question, 
//               rules with reasons."
export const PROMPT_VERSION = "1.5";

// Rubric definition version — bump if structureRubric.ts or
// intentRubric.ts change (criteria added/removed/redefined).
export const RUBRIC_VERSION = "1.0";

// The fixed 4-question set — bump only if the questions themselves
// change (not for unrelated code changes).
export const QUESTION_SET_VERSION = "1.0";

// Below this AssemblyAI word-confidence score, a word is flagged as
// "low confidence" and highlighted in the Visible-uncertainty condition.
export const LOW_CONFIDENCE_WORD_THRESHOLD = 0.92;

// Pulled from openai.ts so there's one place that shows the exact
// model in use for this study version.
export const MODEL_VERSION = MODEL;

export const VERSION_CONTROL = {
  versionControl: VERSION,
  promptVersion: PROMPT_VERSION,
  rubricVersion: RUBRIC_VERSION,
  questionSetVersion: QUESTION_SET_VERSION,
  modelVersion: MODEL_VERSION,
  lowConfidenceWordThreshold: LOW_CONFIDENCE_WORD_THRESHOLD,
};