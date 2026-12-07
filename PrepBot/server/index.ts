import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import bodyParser from "body-parser";
import sessionRouter from "./routes/session";
import evaluateRoute from "./routes/evaluate";
import questionsRoute from "./routes/questions";
import * as transcribeModule from "./routes/transcribe";
import { prisma } from "./db";

const transcribeRouter = transcribeModule.default;

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors({
  // origin: '*'
  origin: process.env.FRONTEND_URL || "https://prepbot-interview-simulator.vercel.app"
}));

app.get("/health", async (_, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;

    res.json({
      status: "ok",
      console: "Database connection successful.",
    });

  } 
  catch (err) {
    console.error("Health check failed:", err);

    res.status(500).json({
      status: "error",
    });
  }
});

app.use(bodyParser.json({ limit: "10mb" }));


app.use("/api/evaluate", evaluateRoute);
app.use("/api/questions", questionsRoute);
app.use("/api/transcribe", transcribeRouter); 
app.use("/api/session", sessionRouter);

// Errors that happen in the participant's browser are sent here, so they
// show up in the server log next to everything else for that session.
app.post("/api/log", (req, res) => {
  const { sessionId, questionIndex, where, message } = req.body ?? {};
  console.error(
    `[CLIENT-ERROR] s=${sessionId ?? "-"} q=${questionIndex ?? "-"} where=${String(where).slice(0, 60)} message=${String(message).slice(0, 300)}`,
  );
  res.json({ ok: true });
});


app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});