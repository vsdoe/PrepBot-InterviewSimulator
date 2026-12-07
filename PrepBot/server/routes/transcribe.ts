import express from "express";
import { AssemblyAI } from "assemblyai";
import { LOW_CONFIDENCE_WORD_THRESHOLD } from "../versionControl";

const router = express.Router();

const client = new AssemblyAI({
  apiKey: process.env.ASSEMBLY_API_KEY!,
  baseUrl: "https://api.eu.assemblyai.com",
});

router.post("/", async (req, res) => {
  const startedAt = Date.now();
  const who = `s=${req.body?.sessionId ?? "-"} q=${req.body?.questionIndex ?? "-"}`;

  try {
    let transcriptId: string | null = null;
    const audioBase64 = req.body.audioBase64;

    if (!audioBase64 || !audioBase64.includes("base64")) {
      console.warn(`[ERROR] ${who} transcribe: invalid audio data received`);
      res.status(400).json({ error: "Invalid audio data" });
      return;
    }

    const base64Data = audioBase64.split(";base64,").pop();

    if (!base64Data) {
      console.warn(`[ERROR] ${who} transcribe: malformed base64 audio`);
      res.status(400).json({ error: "Malformed base64" });
      return;
    }

    const buffer = Buffer.from(base64Data, "base64");

    const uploadResponse = await client.files.upload(buffer);

    const transcriptData = await client.transcripts.transcribe({
      audio_url: uploadResponse,
      speech_models: ["universal"],
    });
    transcriptId = transcriptData.id; 

    if (transcriptData.language_code && transcriptData.language_code !== "en") {

      try {
        await fetch(
          `https://api.eu.assemblyai.com/v2/transcript/${transcriptData.id}`,
          {
            method: "DELETE",
            headers: {
              Authorization: process.env.ASSEMBLY_API_KEY!,
            },
          },
        );
        console.log(`[TRANSCRIBE] ${who} non-English audio (${transcriptData.language_code}), transcript deleted at AssemblyAI`);
      } catch (err) {
         if (transcriptId) {                     
        try {
          await fetch(
            `https://api.eu.assemblyai.com/v2/transcript/${transcriptId}`,
            { method: "DELETE", headers: { Authorization: process.env.ASSEMBLY_API_KEY! } },
          );
        } catch (cleanupErr) {
          console.error(`[ERROR] ${who} transcribe: could not delete AssemblyAI transcript ${transcriptId} after error:`, cleanupErr);
        }
      }
        console.error(
          `[ERROR] ${who} transcribe: could not delete non-English AssemblyAI transcript ${transcriptData.id}:`,
          err,
        );
      }

      res.json({
        transcript: "",
        error: "NON_ENGLISH",
      });
      return;
    }
    const words = transcriptData.words || [];
    const avgConfidence =
      words.length > 0
        ? words.reduce((sum: number, w: any) => sum + (w.confidence || 0), 0) /
          words.length
        : null;

    const LOW_CONF_THRESHOLD = LOW_CONFIDENCE_WORD_THRESHOLD;

    const lowConfidenceRaw = words.filter(
      (w: any) => (w.confidence || 0) < LOW_CONF_THRESHOLD,
    );

    const normalize = (text: string) =>
      text.toLowerCase().replace(/[.,!?]/g, "");

    const lowConfidenceWords = lowConfidenceRaw.map((w: any, i: number) => ({
  word: normalize(w.text),
  index: words.indexOf(w), 
}));

    const lowConfidenceRatio =
      words.length > 0 ? lowConfidenceRaw.length / words.length : 0;

    let deleted = true;

    try {
      await fetch(
        `https://api.eu.assemblyai.com/v2/transcript/${transcriptData.id}`,
        {
          method: "DELETE",
          headers: {
            Authorization: process.env.ASSEMBLY_API_KEY!,
          },
        },
      );
    } catch (err) {
      deleted = false;
      console.error(
        `[ERROR] ${who} transcribe: could not delete AssemblyAI transcript ${transcriptData.id}:`,
        err,
      );
    }

    console.log(
      `[TRANSCRIBE] ${who} ok, ${words.length} words, ` +
        `${lowConfidenceRaw.length} low-confidence, took ${((Date.now() - startedAt) / 1000).toFixed(1)}s` +
        (deleted ? "" : ", AssemblyAI transcript NOT deleted"),
    );

    res.json({
      transcript: transcriptData.text || "",
      transcriptId: transcriptData.id,
      confidence: avgConfidence,
      lowConfidenceWords,
      lowConfidenceRatio,
    });
  } catch (error) {
    console.error(`[ERROR] ${who} transcribe: ${error instanceof Error ? error.message : String(error)}`);

    res.status(500).json({
      error: "We couldn't process your recording. Please check your microphone and try again." ,
    });
  }
});

export default router;