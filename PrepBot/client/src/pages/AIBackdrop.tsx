import React, { useEffect, useState } from "react";
import { Backdrop, Box, CircularProgress, Typography } from "@mui/material";
import { useTheme } from "@mui/material/styles";

type Props = {
  open: boolean;
  stage?: "transcribing" | "evaluating" | "loading" | "quitting" | "preparing-questions" | "starting" | "submitting";
};

// Shown one after the other while the feedback is being prepared. They run
// on a fixed timer and are the same for every question, so they never show
// which condition a question belongs to. The last one stays until done.
const EVALUATING_STEPS = [
  "Reading your answer",
  "Looking at the structure of your answer",
  "Looking at the content and reasoning",
  "Putting your feedback together",
  "Almost there, thank you for your patience",
];
const STEP_SECONDS = 11;

const AIBackdrop: React.FC<Props> = ({ open, stage = "loading" }) => {
  const theme = useTheme();
  const [step, setStep] = useState(0);

  useEffect(() => {
    setStep(0);
    if (!open || stage !== "evaluating") return;

    const timer = setInterval(
      () => setStep((s) => Math.min(s + 1, EVALUATING_STEPS.length - 1)),
      STEP_SECONDS * 1000,
    );
    return () => clearInterval(timer);
  }, [open, stage]);

  const getText = () => {
    switch (stage) {
      case "transcribing":
        return "Transcribing";
      case "evaluating":
        return "Evaluating";
      case "quitting":
        return "Quitting study";
      case "starting":
        return "Starting interview";
    case "preparing-questions":
        return "Preparing next question";
    case "submitting":
        return "Submitting feedback";
      default:
        return "Loading";
    }
  };

  return (
    <Backdrop
      open={open}
      sx={{
        color: "#fff",
        zIndex: theme.zIndex.drawer + 3,
        background: "rgba(0,0,0,0.85)",
        backdropFilter: "blur(8px)",
        flexDirection: "column",
      }}
    >
      {stage === "transcribing" && (
        <Box sx={{ display: "flex", gap: 0.6, mb: 3 }}>
          {[...Array(6)].map((_, i) => (
            <Box
              key={i}
              sx={{
                width: 4,
                height: 20,
                background: "#fff",
                borderRadius: 2,
                animation: "wave 1s infinite ease-in-out",
                animationDelay: `${i * 0.1}s`,
                "@keyframes wave": {
                  "0%,100%": { transform: "scaleY(0.4)" },
                  "50%": { transform: "scaleY(1.2)" },
                },
              }}
            />
          ))}
        </Box>
      )}
      {stage === "evaluating" && (
        <Box
          sx={{
            mb: 3,
            width: 60,
            height: 60,
            borderRadius: "50%",
            border: "3px solid rgba(255,255,255,0.2)",
            borderTop: "3px solid #fff",
            animation: "spin 1s linear infinite, pulse 2s ease-in-out infinite",
            "@keyframes spin": {
              "0%": { transform: "rotate(0deg)" },
              "100%": { transform: "rotate(360deg)" },
            },
            "@keyframes pulse": {
              "0%": { transform: "scale(1)", opacity: 0.7 },
              "50%": { transform: "scale(1.1)", opacity: 1 },
              "100%": { transform: "scale(1)", opacity: 0.7 },
            },
          }}
        />
      )}
      {stage !== "transcribing" && stage !== "evaluating" && (
        <Box
          sx={{
            mb: 3,
            animation: "pulse 1.5s infinite ease-in-out",
            "@keyframes pulse": {
              "0%": { transform: "scale(1)", opacity: 0.7 },
              "50%": { transform: "scale(1.15)", opacity: 1 },
              "100%": { transform: "scale(1)", opacity: 0.7 },
            },
          }}
        >
          <CircularProgress color="inherit" size={50} />
        </Box>
      )}
      <Typography
      component="div"
        sx={{
          fontSize:
            stage === "evaluating"
              ? "1.6rem"
              : stage === "transcribing"
              ? "1.4rem"
              : "1.2rem",
          fontWeight: stage === "evaluating" ? 600 : 400,
          display: "flex",
          alignItems: "center",
          gap: 0.5,
        }}
      >
        {getText()}
        <Box sx={{ display: "flex", gap: 0.3, ml: 0.5 }}>
          {[0, 1, 2].map((i) => (
            <Box
              key={i}
              sx={{
                width: 5,
                height: 5,
                borderRadius: "50%",
                background: "#fff",
                opacity: 0.3,
                animation: "dots 1.4s infinite",
                animationDelay: `${i * 0.2}s`,
                "@keyframes dots": {
                  "0%, 80%, 100%": { opacity: 0.2, transform: "scale(0.8)" },
                  "40%": { opacity: 1, transform: "scale(1.2)" },
                },
              }}
            />
          ))}
        </Box>
      </Typography>

      {stage === "evaluating" && (
        <>
          <Typography
            key={step}
            sx={{
              mt: 2,
              fontSize: "1rem",
              opacity: 0.85,
              animation: "stepFade 0.8s ease-in",
              "@keyframes stepFade": {
                "0%": { opacity: 0, transform: "translateY(6px)" },
                "100%": { opacity: 0.85, transform: "translateY(0)" },
              },
            }}
          >
            {EVALUATING_STEPS[step]}
          </Typography>
          <Typography sx={{ mt: 3, fontSize: "0.85rem", opacity: 0.6, textAlign: "center", maxWidth: 360 }}>
            This can take a minute or two. Please keep this page open.
          </Typography>
        </>
      )}
    </Backdrop>
  );
};

export default AIBackdrop;