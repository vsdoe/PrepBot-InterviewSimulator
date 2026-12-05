import OpenAI from "openai";

// GWDG Chat AI is shared with other people, so we are polite:
// every model call waits in ONE line, and after each call we
// pause a moment before the next one starts.

const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
  baseURL: process.env.OPENAI_BASE_URL || "https://chat-ai.academiccloud.de/v1",
  timeout: 90_000, // a stuck call must not block the line forever
});

export const MODEL =
  process.env.OPENAI_MODEL || "gemma-4-31b-it";

// Pause after every call, in milliseconds (default 1.5 seconds).
const PAUSE_MS = Number(process.env.LLM_PAUSE_MS || 1500);

const sleep = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));

const realCreate = client.chat.completions.create.bind(
  client.chat.completions
) as (...args: any[]) => Promise<any>;

let line: Promise<unknown> = Promise.resolve(); // the waiting line
let callCount = 0; // calls since the server started

(client.chat.completions as any).create = (...args: any[]) => {
  const myTurn = line.then(async () => {
    callCount++;
    console.log(`[LLM] call #${callCount} since server start`);
    try {
      return await realCreate(...args);
    } finally {
      await sleep(PAUSE_MS);
    }
  });
  line = myTurn.catch(() => undefined); // an error must not stop the line
  return myTurn;
};

export default client;