import * as Popover from "@radix-ui/react-popover";
import { Loader2, Mic, Moon, RotateCcw, Square, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchVoiceStatus, transcribeAudio, warmVoice, type VoiceStatus } from "../api.ts";
import { joinTranscripts, pickRecorderMimeType, recordingToWavSegments } from "../utils/audio.ts";
import {
  importNativeRecording,
  nativeVoice,
  type ImportStore,
  type NativeRecording,
  type NativeVoiceEvent
} from "../utils/nativeVoice.ts";
import {
  appendChunk,
  createRecording,
  deleteRecording,
  listPendingRecordings,
  loadRecordingBlob,
  updateRecording,
  voiceStoreAvailable,
  type StoredRecording
} from "../utils/voiceStore.ts";
import { PocketMode } from "./PocketMode.tsx";

/**
 * Tap-to-talk dictation for the composer (ADR 0007, ADR 0021). Tap (or ⌘⇧Space /
 * Ctrl⇧Space) to start, tap again to stop; the recording is transcribed by the hub's
 * local whisper.cpp and the text is handed to `onTranscript`. Nothing is sent to an agent.
 *
 * Long walks: up to 30 minutes, transcribed in ~4-minute pieces. Every chunk is saved
 * on the device as it arrives and deleted only once its text is in the composer, so a
 * failed transcription can be retried. Pocket mode keeps the screen awake but black,
 * because iOS stops a web app's microphone when the phone locks.
 *
 * Inside the Luka Hub iPhone app (ADR 0022) the app's native recorder is used instead: it
 * keeps recording while the phone is locked, so Pocket mode is not offered there. The
 * finished m4a is copied into the same IndexedDB store and goes through the same pieces →
 * /api/transcribe → composer flow.
 */

type Phase = "idle" | "starting" | "recording" | "transcribing";

const MAX_SECONDS = 30 * 60;
/** Below this peak level the recording is treated as silence. */
const SILENCE_PEAK = 0.01;

type WakeLockSentinelLike = { release: () => Promise<void>; released?: boolean };
type WakeLockNavigator = Navigator & {
  wakeLock?: { request: (type: "screen") => Promise<WakeLockSentinelLike> };
};

const idbStore: ImportStore = {
  available: voiceStoreAvailable,
  create: createRecording,
  append: appendChunk,
  update: updateRecording
};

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

function formatWhen(ts: number): string {
  const d = new Date(ts);
  const sameDay = d.toDateString() === new Date().toDateString();
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return sameDay ? `Today ${time}` : `${d.toLocaleDateString([], { month: "short", day: "numeric" })} ${time}`;
}

function isTouchDevice(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches === true;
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
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [pocket, setPocket] = useState(false);
  const [wakeLockHeld, setWakeLockHeld] = useState(false);
  const [pending, setPending] = useState<StoredRecording[]>([]);
  const [pendingOpen, setPendingOpen] = useState(false);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const phaseRef = useRef<Phase>("idle");
  const storedRef = useRef<StoredRecording | null>(null);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  const hiddenAtRef = useRef<number | null>(null);
  const startedAtRef = useRef(0);
  const nativePollRef = useRef<number | null>(null);
  const nativeHandledRef = useRef<Set<string>>(new Set());
  phaseRef.current = phase;

  const native = useMemo(() => nativeVoice(), []);
  const browserReason = native ? undefined : unsupportedReason();

  const refreshPending = useCallback(async () => {
    try {
      setPending(await listPendingRecordings(storedRef.current?.id));
    } catch {
      setPending([]);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchVoiceStatus()
      .then((s) => !cancelled && setStatus(s))
      .catch(() => !cancelled && setStatus({ available: false, running: false, reason: "Hub unreachable" }));
    void refreshPending();
    return () => {
      cancelled = true;
    };
  }, [refreshPending]);

  // ---- wake lock: keep the screen (and so the mic) on while recording ----
  const acquireWakeLock = useCallback(async () => {
    const wl = (navigator as WakeLockNavigator).wakeLock;
    if (!wl) {
      setWakeLockHeld(false);
      return;
    }
    try {
      wakeLockRef.current = await wl.request("screen");
      setWakeLockHeld(true);
    } catch {
      setWakeLockHeld(false);
    }
  }, []);

  const releaseWakeLock = useCallback(() => {
    void wakeLockRef.current?.release().catch(() => undefined);
    wakeLockRef.current = null;
    setWakeLockHeld(false);
  }, []);

  const releaseMic = useCallback(() => {
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    recorderRef.current = null;
    releaseWakeLock();
    setPocket(false);
  }, [releaseWakeLock]);

  useEffect(() => releaseMic, [releaseMic]);

  /**
   * Transcribes a recording piece by piece; keeps it on the device if anything fails.
   * Resolves true once the recording is no longer needed (text in the composer, or silence).
   */
  const transcribeStored = useCallback(
    async (blob: Blob, stored: StoredRecording | null): Promise<boolean> => {
      setPhase("transcribing");
      setProgress(null);
      try {
        const { segments, seconds, peak } = await recordingToWavSegments(blob);
        if (seconds < 0.3 || peak < SILENCE_PEAK) {
          if (stored) await deleteRecording(stored.id).catch(() => undefined);
          onError("Didn't catch anything. Check the microphone and try again.");
          return true;
        }
        if (stored) await updateRecording(stored.id, { seconds, status: "recorded" }).catch(() => undefined);
        const parts: string[] = [];
        setProgress({ done: 0, total: segments.length });
        for (let i = 0; i < segments.length; i += 1) {
          const { text } = await transcribeAudio(segments[i]);
          parts.push(text);
          setProgress({ done: i + 1, total: segments.length });
        }
        const text = joinTranscripts(parts);
        if (!text) {
          onError("No speech recognised");
          return false;
        }
        onTranscript(text);
        if (stored) await deleteRecording(stored.id).catch(() => undefined);
        return true;
      } catch (err) {
        const message = err instanceof Error ? err.message : "Voice input failed";
        if (stored) {
          await updateRecording(stored.id, { status: "recorded", lastError: message }).catch(() => undefined);
          onError(`Voice: ${message}. Your recording is saved on this device: tap the mic to try again.`);
        } else {
          onError(`Voice: ${message}`);
        }
        return false;
      } finally {
        setPhase("idle");
        setProgress(null);
        void refreshPending();
      }
    },
    [onError, onTranscript, refreshPending]
  );

  // ---- iPhone app: native recorder (ADR 0022) ----
  const stopNativePolling = useCallback(() => {
    if (nativePollRef.current !== null) window.clearInterval(nativePollRef.current);
    nativePollRef.current = null;
  }, []);

  useEffect(() => stopNativePolling, [stopNativePolling]);

  /** Latest syncNative, so the poll timer and listeners never hold a stale one. */
  const syncNativeRef = useRef<() => Promise<void>>(async () => undefined);
  const startNativePolling = useCallback(() => {
    stopNativePolling();
    nativePollRef.current = window.setInterval(() => void syncNativeRef.current(), 500);
  }, [stopNativePolling]);

  /** Copies a finished native recording into IndexedDB, then transcribes it. */
  const finishNative = useCallback(
    async (rec: NativeRecording) => {
      if (!native || nativeHandledRef.current.has(rec.id)) return;
      nativeHandledRef.current.add(rec.id);
      stopNativePolling();
      phaseRef.current = "transcribing"; // before the next render, so a racing sync doesn't finish it twice
      setPhase("transcribing");
      try {
        const imported = await importNativeRecording(native, rec, idbStore);
        if (!imported) {
          setPhase("idle");
          return;
        }
        const finished = await transcribeStored(imported.blob, imported.stored);
        // IndexedDB refused it, so the app kept its copy: drop that too once the text is in.
        if (finished && !imported.stored) await native.remove(rec.id).catch(() => undefined);
      } catch (err) {
        setPhase("idle");
        onError(
          `Voice: ${err instanceof Error ? err.message : "could not copy the recording"}. It is still saved in the app.`
        );
      }
    },
    [native, onError, stopNativePolling, transcribeStored]
  );

  /** Saved-in-the-app recordings (e.g. the page was reloaded) go to the saved list. */
  const importNativePending = useCallback(
    async (pendingNative: NativeRecording[]) => {
      if (!native) return;
      let imported = 0;
      for (const rec of pendingNative) {
        if (nativeHandledRef.current.has(rec.id)) continue;
        nativeHandledRef.current.add(rec.id);
        const result = await importNativeRecording(native, rec, idbStore).catch(() => null);
        if (result?.stored) imported += 1;
        else nativeHandledRef.current.delete(rec.id);
      }
      if (imported > 0) {
        void refreshPending();
        onError(`${imported === 1 ? "A voice note" : `${imported} voice notes`} from the app ${imported === 1 ? "is" : "are"} saved: tap the mic to transcribe.`);
      }
    },
    [native, onError, refreshPending]
  );

  /** Brings the page in line with the app: adopt a running recording, finish one stopped elsewhere. */
  const syncNative = useCallback(async () => {
    if (!native) return;
    let s;
    try {
      s = await native.status();
    } catch {
      return;
    }
    if (s.state === "recording" || s.state === "paused" || s.state === "starting") {
      setElapsed(s.elapsed);
      if (phaseRef.current === "idle") {
        setPhase("recording");
        startNativePolling();
      }
      return;
    }
    if (phaseRef.current === "recording") {
      // Stopped from the lock screen, by the 30-minute limit or an error: transcribe the newest.
      const newest = [...s.pending].sort((a, b) => b.createdAt - a.createdAt)[0];
      if (newest) {
        void finishNative(newest);
        await importNativePending(s.pending.filter((r) => r.id !== newest.id));
      } else {
        stopNativePolling();
        setPhase("idle");
      }
      return;
    }
    if (phaseRef.current === "idle" && s.pending.length > 0) await importNativePending(s.pending);
  }, [finishNative, importNativePending, native, startNativePolling, stopNativePolling]);
  syncNativeRef.current = syncNative;

  useEffect(() => {
    if (!native) return;
    const syncNative = () => syncNativeRef.current();
    void syncNative();
    function onNativeEvent(e: Event) {
      const detail = (e as CustomEvent<NativeVoiceEvent>).detail;
      if (detail?.event === "started" || detail?.event === "paused" || detail?.event === "resumed") {
        setElapsed(detail.elapsed);
      } else {
        void syncNative();
      }
    }
    function onVisible() {
      if (document.visibilityState === "visible") void syncNative();
    }
    window.addEventListener("lukavoice", onNativeEvent);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("lukavoice", onNativeEvent);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [native]);

  const stop = useCallback(() => {
    if (native) {
      if (phaseRef.current !== "recording") return;
      stopNativePolling();
      phaseRef.current = "transcribing";
      setPhase("transcribing");
      native
        .stop()
        .then((rec) => finishNative(rec))
        .catch((err: unknown) => {
          setPhase("idle");
          onError(`Voice: ${err instanceof Error ? err.message : "could not stop the recorder"}`);
          void syncNative();
        });
      return;
    }
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") rec.stop();
  }, [finishNative, native, onError, stopNativePolling, syncNative]);

  const startNative = useCallback(async () => {
    if (!native) return;
    setPhase("starting");
    void warmVoice();
    try {
      await native.start();
      setElapsed(0);
      setPhase("recording");
      startNativePolling();
    } catch (err) {
      setPhase("idle");
      onError(`Microphone: ${err instanceof Error ? err.message : "could not start the recorder"}`);
    }
  }, [native, onError, startNativePolling]);

  const start = useCallback(async () => {
    if (native) return startNative();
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
      saveChainRef.current = Promise.resolve();
      storedRef.current = null;
      if (voiceStoreAvailable()) {
        storedRef.current = await createRecording(rec.mimeType || mimeType || "audio/mp4").catch(() => null);
      }
      let seq = 0;
      rec.ondataavailable = (e) => {
        if (e.data.size === 0) return;
        chunksRef.current.push(e.data);
        const stored = storedRef.current;
        if (stored) {
          const n = seq;
          seq += 1;
          saveChainRef.current = saveChainRef.current.then(() => appendChunk(stored.id, n, e.data)).catch(() => undefined);
        }
      };
      rec.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || mimeType || "audio/webm" });
        const stored = storedRef.current;
        releaseMic();
        void saveChainRef.current.then(() => {
          storedRef.current = null;
          return transcribeStored(blob, stored);
        });
      };
      // If iOS ends the track (phone locked, call, Siri), finish with what we have.
      stream.getAudioTracks().forEach((track) => {
        track.onended = () => stop();
      });
      rec.start(1000);
      startedAtRef.current = Date.now();
      hiddenAtRef.current = null;
      setElapsed(0);
      timerRef.current = window.setInterval(() => {
        const secs = (Date.now() - startedAtRef.current) / 1000;
        setElapsed(secs);
        if (secs >= MAX_SECONDS) stop();
      }, 250);
      void acquireWakeLock();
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
  }, [acquireWakeLock, native, onError, releaseMic, startNative, stop, transcribeStored]);

  // Phone locked or app switched mid-recording: re-take the wake lock on return and
  // tell Luka what iOS did to the microphone.
  useEffect(() => {
    if (native) return; // the app's recorder keeps going while locked
    function onVisibility() {
      if (phaseRef.current !== "recording") return;
      if (document.visibilityState === "hidden") {
        hiddenAtRef.current = Date.now();
        return;
      }
      void acquireWakeLock();
      const hiddenAt = hiddenAtRef.current;
      hiddenAtRef.current = null;
      if (hiddenAt === null) return;
      const away = (Date.now() - hiddenAt) / 1000;
      const track = streamRef.current?.getAudioTracks()[0];
      const recorder = recorderRef.current;
      const cutOff = !track || track.readyState === "ended" || !recorder || recorder.state === "inactive";
      const at = formatElapsed((hiddenAt - startedAtRef.current) / 1000);
      if (cutOff) {
        onError(`The phone locked and iOS stopped the mic at ${at}. Everything up to then is saved. Use Pocket mode to keep going.`);
        stop();
      } else if (away > 3) {
        onError(`The hub was in the background for ${formatElapsed(away)} from ${at}; that part may be missing. Pocket mode avoids this.`);
      }
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [acquireWakeLock, native, onError, stop]);

  const toggle = useCallback(() => {
    if (phaseRef.current === "recording") stop();
    else if (phaseRef.current === "idle") void start();
  }, [start, stop]);

  const retryPending = useCallback(
    async (rec: StoredRecording) => {
      setPendingOpen(false);
      try {
        const blob = await loadRecordingBlob(rec);
        await transcribeStored(blob, rec);
      } catch (err) {
        onError(err instanceof Error ? `Voice: ${err.message}` : "Could not load the saved recording");
      }
    },
    [onError, transcribeStored]
  );

  const discardPending = useCallback(
    async (rec: StoredRecording) => {
      if (!window.confirm("Delete this saved recording? It can't be recovered.")) return;
      await deleteRecording(rec.id).catch(() => undefined);
      void refreshPending();
    },
    [refreshPending]
  );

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
      <span className="mr-1 inline-flex items-center gap-1">
        {isTouchDevice() && !native && (
          <button
            type="button"
            onClick={() => setPocket(true)}
            aria-label="Pocket mode"
            title="Pocket mode: black screen, ignores touches, keeps recording"
            className="hit-44 inline-flex h-8 items-center gap-1 rounded-full bg-[var(--bg-active)] px-2.5 text-[12.5px] text-[var(--text-primary)]"
          >
            <Moon className="h-3.5 w-3.5" />
            Pocket
          </button>
        )}
        <button
          type="button"
          onClick={stop}
          aria-label="Stop dictation"
          title="Stop and transcribe (⌘⇧Space)"
          className="hit-44 inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--bg-active)] pl-2.5 pr-3 text-[13px] tabular-nums text-[var(--text-primary)] transition-opacity hover:opacity-85"
        >
          <span className="voice-dot h-2 w-2 rounded-full bg-[var(--status-err)]" aria-hidden />
          {formatElapsed(elapsed)}
          <Square className="ml-0.5 h-3 w-3 fill-current" />
        </button>
        {pocket && (
          <PocketMode
            elapsed={elapsed}
            maxSeconds={MAX_SECONDS}
            wakeLockHeld={wakeLockHeld}
            onExit={() => setPocket(false)}
          />
        )}
      </span>
    );
  }

  if (phase === "transcribing" && progress && progress.total > 1) {
    return (
      <span
        className="mr-1 inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--bg-active)] px-2.5 text-[12.5px] tabular-nums text-[var(--text-secondary)]"
        aria-live="polite"
      >
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        {progress.done}/{progress.total}
      </span>
    );
  }

  const busy = phase === "starting" || phase === "transcribing";
  const micButton = (
    <button
      type="button"
      onClick={pending.length > 0 && !busy ? undefined : toggle}
      disabled={!usable || busy}
      aria-label={
        phase === "transcribing" ? "Transcribing" : pending.length > 0 ? `Dictate (${pending.length} saved)` : "Dictate"
      }
      title={disabledReason ?? (phase === "transcribing" ? "Transcribing…" : "Dictate (⌘⇧Space)")}
      className="btn-icon btn-icon-sm relative mr-1 !h-8 !w-8"
    >
      {busy ? <Loader2 className="h-[18px] w-[18px] animate-spin" /> : <Mic className="h-[18px] w-[18px]" />}
      {pending.length > 0 && !busy && (
        <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--status-warn)] px-1 text-[10px] font-semibold text-black">
          {pending.length}
        </span>
      )}
    </button>
  );

  if (pending.length === 0 || busy) return micButton;

  return (
    <Popover.Root open={pendingOpen} onOpenChange={setPendingOpen}>
      <Popover.Trigger asChild>{micButton}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="end"
          sideOffset={10}
          collisionPadding={12}
          className="menu anim-pop w-[min(20rem,calc(100vw-24px))] p-1.5"
        >
          <div className="menu-label">Saved recordings</div>
          {pending.map((rec) => (
            <div key={rec.id} className="flex items-center gap-2 px-2.5 py-1.5">
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium">
                  {formatWhen(rec.createdAt)}
                  {rec.seconds ? ` · ${formatElapsed(rec.seconds)}` : ""}
                </span>
                {rec.lastError && (
                  <span className="block truncate text-[11.5px] text-[var(--status-warn)]">{rec.lastError}</span>
                )}
              </span>
              <button type="button" className="btn btn-sm min-h-[44px] !px-2 !text-[12px] sm:min-h-0 sm:!h-7" onClick={() => void retryPending(rec)}>
                <RotateCcw className="h-3 w-3" />
                Transcribe
              </button>
              <button
                type="button"
                aria-label="Delete saved recording"
                className="btn-icon btn-icon-sm !h-7 !w-7"
                onClick={() => void discardPending(rec)}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
          <div className="menu-sep" />
          <button
            type="button"
            className="menu-item"
            onClick={() => {
              setPendingOpen(false);
              void start();
            }}
          >
            <Mic className="h-4 w-4" />
            New recording
          </button>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
