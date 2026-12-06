import { Loader2, Mic, Square } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchVoiceStatus, transcribeAudio, warmVoice, type VoiceStatus } from "../api.ts";
import { pickRecorderMimeType, recordingToWav } from "../utils/audio.ts";

/**
 * Tap-to-talk dictation for the composer (ADR 0007). Tap (or ⌘⇧Space / Ctrl⇧Space)
 * to start, tap again to stop; the recording is transcribed by the hub's local
 * whisper.cpp and the text is handed to `onTranscript`. Nothing is sent to an agent.
 */

type Phase = "idle" | "starting" | "recording" | "transcribing";

/** Stops before the server's 12 MB limit (~6 min of 16 kHz WAV). */
const MAX_SECONDS = 5 * 60;
/** Below this peak level the recording is treated as silence. */
const SILENCE_PEAK = 0.01;

function unsupportedReason(): string | undefined {
  if (typeof window === "undefined") return "Not in a browser";
  if (!window.isSecureContext) {
    return "The microphone needs HTTPS: open the hub through its Tailscale (https://…ts.net) address";
  }
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    return "This browser cannot record audio";
  }
  return undefined;
}

function formatElapsed(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function VoiceButton({
  onTranscript,
  onError
}: {
  onTranscript: (text: string) => void;
  onError: (message: string) => void;
}) {
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [elapsed, setElapsed] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const phaseRef = useRef<Phase>("idle");
  phaseRef.current = phase;

  const browserReason = unsupportedReason();

  useEffect(() => {
    let cancelled = false;
    fetchVoiceStatus()
      .then((s) => !cancelled && setStatus(s))
      .catch(() => !cancelled && setStatus({ available: false, running: false, reason: "Hub unreachable" }));
    return () => {
      cancelled = true;
    };
  }, []);

  const releaseMic = useCallback(() => {
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    recorderRef.current = null;
  }, []);

  useEffect(() => releaseMic, [releaseMic]);

  const finish = useCallback(
    async (recording: Blob) => {
      setPhase("transcribing");
      try {
        const { wav, seconds, peak } = await recordingToWav(recording);
        if (seconds < 0.3 || peak < SILENCE_PEAK) {
          onError("Didn't catch anything. Check the microphone and try again.");
          return;
        }
        const { text } = await transcribeAudio(wav);
        if (text.trim()) {
          onTranscript(text.trim());
        } else {
          onError("No speech recognised");
        }
      } catch (err) {
        onError(err instanceof Error ? `Voice: ${err.message}` : "Voice input failed");
      } finally {
        setPhase("idle");
      }
    },
    [onError, onTranscript]
  );

  const stop = useCallback(() => {
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") rec.stop();
  }, []);

  const start = useCallback(async () => {
    setPhase("starting");
    void warmVoice();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 }
      });
      streamRef.current = stream;
      const mimeType = pickRecorderMimeType();
      const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recorderRef.current = rec;
      chunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || mimeType || "audio/webm" });
        releaseMic();
        void finish(blob);
      };
      rec.start(1000);
      const startedAt = Date.now();
      setElapsed(0);
      timerRef.current = window.setInterval(() => {
        const secs = (Date.now() - startedAt) / 1000;
        setElapsed(secs);
        if (secs >= MAX_SECONDS) stop();
      }, 250);
      setPhase("recording");
    } catch (err) {
      releaseMic();
      setPhase("idle");
      const name = err instanceof DOMException ? err.name : "";
      onError(
        name === "NotAllowedError"
          ? "Microphone access was denied. Allow it for this site in the browser settings."
          : err instanceof Error
            ? `Microphone: ${err.message}`
            : "Could not start the microphone"
      );
    }
  }, [finish, onError, releaseMic, stop]);

  const toggle = useCallback(() => {
    if (phaseRef.current === "recording") stop();
    else if (phaseRef.current === "idle") void start();
  }, [start, stop]);

  const disabledReason = browserReason ?? (status && !status.available ? status.reason : undefined);
  const usable = !disabledReason && status !== null;

  // ⌘⇧Space / Ctrl⇧Space toggles dictation while the hub is focused.
  useEffect(() => {
    if (!usable) return;
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.code === "Space") {
        e.preventDefault();
        toggle();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggle, usable]);

  if (status === null && !browserReason) return null;

  if (phase === "recording") {
    return (
      <button
        type="button"
        onClick={stop}
        aria-label="Stop dictation"
        title="Stop and transcribe (⌘⇧Space)"
        className="mr-1 inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--bg-active)] pl-2.5 pr-3 text-[13px] tabular-nums text-[var(--text-primary)] transition-opacity hover:opacity-85"
      >
        <span className="voice-dot h-2 w-2 rounded-full bg-[var(--status-err)]" aria-hidden />
        {formatElapsed(elapsed)}
        <Square className="ml-0.5 h-3 w-3 fill-current" />
      </button>
    );
  }

  const busy = phase === "starting" || phase === "transcribing";
  return (
    <button
      type="button"
      onClick={toggle}
      disabled={!usable || busy}
      aria-label={phase === "transcribing" ? "Transcribing" : "Dictate"}
      title={disabledReason ?? (phase === "transcribing" ? "Transcribing…" : "Dictate (⌘⇧Space)")}
      className="btn-icon btn-icon-sm mr-1 !h-8 !w-8"
    >
      {busy ? <Loader2 className="h-[18px] w-[18px] animate-spin" /> : <Mic className="h-[18px] w-[18px]" />}
    </button>
  );
}
