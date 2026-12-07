import React, { useState, useEffect } from "react";
import { Box, IconButton, Tooltip, Dialog, DialogTitle, DialogContent, DialogActions, Button, Typography, Fade } from "@mui/material";
import { useNavigate } from "react-router-dom";
import HomeIcon from "@mui/icons-material/Home";
import LogoutIcon from "@mui/icons-material/Logout";
import ContentCopyIcon from "@mui/icons-material/ContentCopyRounded";
import CheckIcon from "@mui/icons-material/CheckRounded";
import AIBackdrop from "./AIBackdrop";
import DebriefDialog from "./DebriefDialog";
import { toast } from "react-hot-toast";

const API_URL = import.meta.env.VITE_API_URL || "https://prepbot-server.onrender.com";

// Prints the error in the browser console AND sends a short note to the
// server log (shown there as [CLIENT-ERROR]). Never throws, never blocks.
const reportError = (where: string, err: unknown) => {
  console.error(where, err);
  let sessionId;
  try { sessionId = JSON.parse(localStorage.getItem("userData") || "{}").sessionId; } catch {}
  fetch(`${API_URL}/api/log`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId, where, message: err instanceof Error ? err.message : String(err) }),
  }).catch(() => {});
};

interface TopBarProps {
  color?: string;
}

const TopBar: React.FC<TopBarProps> = ({ color = "#07466E" }) => {
  const navigate = useNavigate();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isQuitting, setIsQuitting] = useState(false);
  const [showDebriefing, setShowDebriefing] = useState(false);
  const [participantId, setParticipantId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    try {
      const storedUser = localStorage.getItem("userData");
      if (storedUser) {
        const parsed = JSON.parse(storedUser);
        if (parsed?.participantId) {
          setParticipantId(parsed.participantId);
        }
      }
    } catch {
      // no-op — badge just won't render
    }
  }, []);

  const handleCopy = async () => {
    if (!participantId) return;
    try {
      await navigator.clipboard.writeText(participantId);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // clipboard blocked — ID is still visible to read manually
    }
  };

  const handleQuitConfirmed = () => {
    setConfirmOpen(false);
    setShowDebriefing(true); // show debrief BEFORE deleting anything
  };

  const handleDebriefClosed = async () => {
    setShowDebriefing(false);
    setIsQuitting(true);

    const storedUser = localStorage.getItem("userData");

    try {
      if (storedUser) {
        const parsed = JSON.parse(storedUser);

        if (parsed?.sessionId) {
          const res = await fetch(`${API_URL}/api/session/delete`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ sessionId: parsed.sessionId }),
          });
          if(!res.ok) {
             toast.error("Something went wrong deleting your data. Please contact the researcher to have your data deleted manually.");
          }
        }
      }
    } catch (err) {
      reportError("quit study (top bar)", err);
      toast.error("Something went wrong deleting your data. Please contact the researcher to have your data deleted manually.");
          
    }
    localStorage.removeItem("userData");

    setTimeout(() => {
      navigate("/", { replace: true });
    }, 500);
  };

  return (
    <>
      <Box
        sx={{
          position: "absolute",
          top: 16,
          left: 16,
          right: 16,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          zIndex: 1000,
        }}
      >
        <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
          <Tooltip title="Home">
            <IconButton onClick={() => navigate("/")} sx={{ color }}>
              <HomeIcon />
            </IconButton>
          </Tooltip>

          <Fade in={!!participantId} timeout={400}>
            <Box
              onClick={handleCopy}
              sx={{
                display: "flex",
                alignItems: "center",
                bgcolor: "#FFFFFF",
                border: "1px solid rgba(15, 23, 42, 0.10)",
                borderRadius: "10px",
                boxShadow: "0 1px 2px rgba(15, 23, 42, 0.05)",
                pl: "12px",
                pr: "6px",
                py: "6px",
                cursor: participantId ? "pointer" : "default",
                transition: "border-color 0.15s ease, box-shadow 0.15s ease",
                "&:hover": {
                  borderColor: "rgba(15, 23, 42, 0.18)",
                  boxShadow: "0 2px 6px rgba(15, 23, 42, 0.08)",
                },
              }}
            >
              <Box sx={{ display: "flex", flexDirection: "column", lineHeight: 1.25, mr: "10px" }}>
                <Typography
                  sx={{
                    fontSize: "10px",
                    fontWeight: 500,
                    color: "#8A8F98",
                  }}
                >
                  Participant ID
                </Typography>
                <Typography
                  sx={{
                    fontSize: "13.5px",
                    fontWeight: 700,
                    fontFamily: "'Roboto Mono', 'SFMono-Regular', Consolas, monospace",
                    letterSpacing: "0.01em",
                    color: "#1F2937",
                    userSelect: "text",
                  }}
                >
                  {participantId}
                </Typography>
              </Box>

              <Box sx={{ width: "1px", height: "26px", bgcolor: "rgba(15, 23, 42, 0.08)", mr: "6px" }} />

              <Tooltip title={copied ? "Copied" : "Copy ID"} placement="top">
                <IconButton size="small" sx={{ p: "6px" }}>
                  {copied ? (
                    <CheckIcon sx={{ fontSize: 16, color: "#16A34A" }} />
                  ) : (
                    <ContentCopyIcon sx={{ fontSize: 15, color: "#9CA3AF" }} />
                  )}
                </IconButton>
              </Tooltip>
            </Box>
          </Fade>
        </Box>

        <Tooltip title="Quit Study">
          <IconButton onClick={() => setConfirmOpen(true)} sx={{ color: "red" }}>
            <LogoutIcon />
          </IconButton>
        </Tooltip>
      </Box>

      <Dialog
        open={confirmOpen}
        PaperProps={{
          sx: {
            position: "absolute", top: "50%", left: "50%",
            transform: "translate(-50%, -50%)", width: "80%",
            maxWidth: 600, maxHeight: "80vh", overflowY: "auto",
            bgcolor: "#fcfcfc", borderRadius: "10px", boxShadow: 24,
            p: 4, border: "1px solid #ddd", fontFamily: "Segoe UI, sans-serif",
          },
        }}
        onClose={() => setConfirmOpen(false)}
      >
        <DialogTitle>Quit Study</DialogTitle>
        <DialogContent>
          <Typography>
            This will end your participation and delete your progress. Are you sure?
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmOpen(false)}>Cancel</Button>
          <Button color="error" variant="contained" onClick={handleQuitConfirmed}>
            Yes, Quit
          </Button>
        </DialogActions>
      </Dialog>

      <DebriefDialog
        open={showDebriefing}
        mode="withdrawn"
        onClose={handleDebriefClosed}
      />

      {isQuitting && <AIBackdrop open={isQuitting} stage="quitting" />}
    </>
  );
};

export default TopBar;