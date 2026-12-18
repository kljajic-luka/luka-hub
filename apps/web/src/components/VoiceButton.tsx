import * as Popover from "@radix-ui/react-popover";
import { Check, Copy, History, Loader2, Mic, Moon, Play, RotateCcw, Square, Trash2 } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import {
  deleteVoiceRecording,
  fetchVoiceRecordingBlob,
  fetchVoiceRecordings,
  fetchVoiceStatus,
  saveVoiceRecording,
  transcribeAudio,
  updateVoiceRecording,
  warmVoice,
  type HubVoiceRecording,
  type HubVoiceRecordingStatus,
  type VoiceStatus
} from "../api.ts";
import { joinTranscripts, pickRecorderMimeType, recordingToWavSegments, type PreRoll } from "../utils/audio.ts";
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
import { MIC_CONSTRAINTS, warmMic } from "../utils/warmMic.ts";
import { claimVoice, releaseVoice, voiceBusyMessage, voiceHolder } from "../utils/voiceOwner.ts";
import { PocketMode } from "./PocketMode.tsx";

/**
 * Tap-to-talk dictation for the composer (ADR 0007, ADR 0021, ADR 0037).
 *
 * Every recording's chunks are written to IndexedDB while talking, then uploaded
 * to the hub's `.hub/voice/` folder as soon as recording stops — before decoding,
 * silence checking, or whisper inference. Both the audio and transcript stay on
 * the hub for 7 days and appear in Recent recordings across devices.
 *
 * Instant start (browser and Mac app): the mic is opened when the pointer reaches the
 * button and stays warm for a minute after each note (`warmMic.ts`), recording starts
 * before the IndexedDB entry exists, and the 1.5 s heard just before the tap is put in
 * front of the transcript. That pre-roll is transcribed but not part of the saved audio,
 * so a later retry from Recent recordings works on the recording alone.
 */

type Phase = "idle" | "starting" | "recording" | "transcribing";

export interface VoiceRemoteState {
  phase: Phase;
  elapsed: number;
  /** False while the hub's transcriber is unknown or off. */
  usable: boolean;
  reason?: string;
  /** Saved or recent recordings exist. */
  hasSaved: boolean;
}

export interface VoiceRemoteApi {
  toggle: () => void;
  /** Finger down on the mic: open the audio session ahead of the tap. */
  prepare: () => void;
  openRecent: () => void;
  /** Ends the recording and throws it away: nothing is saved or transcribed. */
  cancel: () => void;
  /** Ends a recording, if one is running, and keeps it: the same as the Stop button. */
  stop: () => void;
}

const MAX_SECONDS = 30 * 60;
/** Below this peak level the automatic pass treats the recording as silent (manual retry bypasses it). */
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

export function formatVoiceElapsed(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function formatVoiceWhen(ts: number | string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  const sameDay = d.toDateString() === new Date().toDateString();
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return sameDay ? `Today ${time}` : `${d.toLocaleDateString([], { month: "short", day: "numeric" })} ${time}`;
}

export function voiceStatusTag(status: HubVoiceRecordingStatus): string | null {
  if (status === "transcribed") return null;
  if (status === "silent") return "Quiet";
  if (status === "error") return "Failed";
  return "Audio saved";
}

function isTouchDevice(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches === true;
}

export function appendTranscriptText(current: string, text: string): string {
  const clean = text.trim();
  if (!clean) return current;
  return current.trim() ? `${current.replace(/\s+$/, "")} ${clean}` : clean;
}

export function VoiceButton({
  onTranscript,
  onError,
  onBusyChange,
  workspaceId,
  threadId,
  plain = false,
  phone = false,
  remote,
  place = "the message bar"
}: {
  onTranscript: (text: string) => void;
  onError: (message: string) => void;
  onBusyChange?: (busy: boolean) => void;
  workspaceId?: string;
  threadId?: string | null;
  /** Render only the tap-to-talk mic button: no Recent recordings history, Pocket mode, or global shortcut. */
  plain?: boolean;
  phone?: boolean;
  /**
   * The iPhone app's native mic (ADR 0048 F4): told the recorder's state on every change,
   * with the calls its button needs. The web button stays mounted, out of sight.
   */
  remote?: (state: VoiceRemoteState, api: VoiceRemoteApi) => void;
  /** Where this button records, named to the other button while it holds the recorder (ADR 0079). */
  place?: string;
}) {
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const [phase, setPhaseState] = useState<Phase>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [pocket, setPocket] = useState(false);
  const [wakeLockHeld, setWakeLockHeld] = useState(false);
  const [pending, setPending] = useState<StoredRecording[]>([]);
  const [recent, setRecent] = useState<HubVoiceRecording[]>([]);
  const [retentionDays, setRetentionDays] = useState(7);
  const [recentOpen, setRecentOpen] = useState(false);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [playUrl, setPlayUrl] = useState<string | null>(null);
  const [loadingAudioId, setLoadingAudioId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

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
  const playUrlRef = useRef<string | null>(null);
  phaseRef.current = phase;
  const ownerId = useId();
  const cancelRef = useRef(false);
  // Every way back to idle gives the recorder back, even after this button left the screen.
  const setPhase = useCallback((next: Phase) => {
    phaseRef.current = next;
    if (next === "idle") releaseVoice(ownerId);
    setPhaseState(next);
  }, [ownerId]);
  useEffect(() => () => {
    if (phaseRef.current === "idle") releaseVoice(ownerId);
  }, [ownerId]);

  const native = useMemo(() => nativeVoice(), []);
  const browserReason = native ? undefined : unsupportedReason();
  const mic = useMemo(() => (native ? null : warmMic()), [native]);

  useEffect(() => {
    onBusyChange?.(phase !== "idle");
  }, [onBusyChange, phase]);

  const stopPlayback = useCallback(() => {
    if (playUrlRef.current) {
      URL.revokeObjectURL(playUrlRef.current);
      playUrlRef.current = null;
    }
    setPlayUrl(null);
    setPlayingId(null);
  }, []);

  useEffect(() => stopPlayback, [stopPlayback]);

  useEffect(() => {
    if (!recentOpen) stopPlayback();
  }, [recentOpen, stopPlayback]);

  const refreshPending = useCallback(async () => {
    try {
      setPending(await listPendingRecordings(storedRef.current?.id));
    } catch {
      setPending([]);
    }
  }, []);

  const refreshRecent = useCallback(async () => {
    try {
      const data = await fetchVoiceRecordings();
      setRecent(data.recordings ?? []);
      if (typeof data.retentionDays === "number") setRetentionDays(data.retentionDays);
    } catch {
      // Keep any previously loaded list when offline or restarting.
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchVoiceStatus()
      .then((s) => !cancelled && setStatus(s))
      .catch(() => !cancelled && setStatus({ available: false, running: false, reason: "Hub unreachable" }));
    if (!plain) {
      void refreshPending();
      void refreshRecent();
    }
    return () => {
      cancelled = true;
    };
  }, [plain, refreshPending, refreshRecent]);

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
    const stream = streamRef.current;
    stream?.getAudioTracks().forEach((t) => {
      t.onended = null;
    });
    // The warm mic stays open for the next note; a one-off stream is closed now.
    if (mic) mic.release();
    else stream?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    recorderRef.current = null;
    releaseWakeLock();
    setPocket(false);
  }, [mic, releaseWakeLock]);

  useEffect(() => releaseMic, [releaseMic]);

  /**
   * Saves the raw recording to `.hub/voice/` first (so decoding/whisper failures
   * or quiet mic levels never lose audio), then transcribes piece by piece.
   */
  const transcribeStored = useCallback(
    async (
      blob: Blob,
      stored: StoredRecording | null,
      opts?: { hubRec?: HubVoiceRecording | null; ignoreSilence?: boolean; createdAt?: number; preRoll?: PreRoll | null }
    ): Promise<boolean> => {
      setPhase("transcribing");
      setProgress(null);
      let hubRec = opts?.hubRec ?? null;
      try {
        if (!hubRec) {
          if (blob.size === 0) {
            if (stored) await deleteRecording(stored.id).catch(() => undefined);
            onError("Didn't catch anything. Check the microphone and try again.");
            return true;
          }
          try {
            hubRec = await saveVoiceRecording(blob, {
              mimeType: blob.type || stored?.mimeType || "audio/webm",
              createdAt: stored?.createdAt ?? opts?.createdAt ?? Date.now(),
              workspaceId,
              threadId: threadId ?? undefined
            });
            if (stored) await deleteRecording(stored.id).catch(() => undefined);
            if (!plain) void refreshRecent();
          } catch (err) {
            const message = err instanceof Error ? err.message : "Could not save recording to hub";
            if (stored) {
              await updateRecording(stored.id, { status: "recorded", lastError: message }).catch(() => undefined);
              onError(`Voice: ${message}. Saved on this device — open Recent recordings to retry.`);
            } else {
              onError(`Voice: ${message}`);
            }
            return false;
          }
        }

        let decoded: Awaited<ReturnType<typeof recordingToWavSegments>>;
        try {
          decoded = await recordingToWavSegments(blob, opts?.preRoll);
        } catch (err) {
          const message = err instanceof Error ? err.message : "Could not decode the recording";
          await updateVoiceRecording(hubRec.id, { status: "error", lastError: message }).catch(() => undefined);
          onError(`Voice: ${message}. Audio is saved in Recent recordings.`);
          return false;
        }

        const { segments, seconds, peak } = decoded;
        if (!opts?.ignoreSilence && (seconds < 0.3 || peak < SILENCE_PEAK)) {
          await updateVoiceRecording(hubRec.id, {
            status: "silent",
            seconds,
            lastError: "Didn't catch anything (sound was very quiet)"
          }).catch(() => undefined);
          onError("Didn't catch anything — audio is saved in Recent recordings.");
          return true;
        }

        const parts: string[] = [];
        let missed = 0;
        setProgress({ done: 0, total: segments.length });
        try {
          for (let i = 0; i < segments.length; i += 1) {
            const { text, missedSeconds } = await transcribeAudio(segments[i]);
            parts.push(text);
            missed += missedSeconds ?? 0;
            setProgress({ done: i + 1, total: segments.length });
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : "Transcription failed";
          const partial = joinTranscripts(parts);
          await updateVoiceRecording(hubRec.id, {
            status: "error",
            seconds,
            lastError: message,
            ...(partial ? { transcript: partial } : {})
          }).catch(() => undefined);
          onError(`Voice: ${message}. Audio is saved in Recent recordings — tap Transcribe to retry.`);
          return false;
        }

        const text = joinTranscripts(parts);
        if (!text) {
          await updateVoiceRecording(hubRec.id, {
            status: "silent",
            seconds,
            lastError: "No speech recognised"
          }).catch(() => undefined);
          onError("No speech recognised — audio is saved in Recent recordings.");
          return false;
        }

        await updateVoiceRecording(hubRec.id, {
          status: "transcribed",
          seconds,
          transcript: text,
          lastError: null,
          transcribedAt: new Date().toISOString()
        }).catch(() => undefined);
        onTranscript(text);
        if (missed > 0) {
          onError(`About ${Math.round(missed)} s of speech may be missing from this text. The audio is in Recent recordings.`);
        }
        return true;
      } finally {
        setPhase("idle");
        setProgress(null);
        if (!plain) {
          void refreshPending();
          void refreshRecent();
        }
      }
    },
    [onError, onTranscript, plain, refreshPending, refreshRecent, threadId, workspaceId]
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

  /** Copies a finished native recording into IndexedDB, then uploads & transcribes it. */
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
        const finished = await transcribeStored(imported.blob, imported.stored, { createdAt: rec.createdAt });
        // IndexedDB refused it, so the app kept its copy: drop that too once saved on the hub / finished.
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
        onError(`${imported === 1 ? "A voice note" : `${imported} voice notes`} from the app ${imported === 1 ? "is" : "are"} saved: open Recent recordings to transcribe.`);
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
      // The app's recorder is one for the page: only its holder (or a first claim) follows it.
      if (phaseRef.current === "idle" && !claimVoice(ownerId, place)) return;
      setElapsed(s.elapsed);
      if (phaseRef.current === "idle") {
        setPhase("recording");
        startNativePolling();
      }
      return;
    }
    if (phaseRef.current === "recording") {
      if (cancelRef.current) return;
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
    // Saved-in-the-app recordings are collected by the message bar, and never while a recording is
    // being finished by the button that made it.
    if (phaseRef.current === "idle" && !plain && !voiceHolder() && s.pending.length > 0) await importNativePending(s.pending);
  }, [finishNative, importNativePending, native, ownerId, place, plain, startNativePolling, stopNativePolling]);
  syncNativeRef.current = syncNative;

  useEffect(() => {
    if (!native) return;
    const sync = () => syncNativeRef.current();
    void sync();
    function onNativeEvent(e: Event) {
      const detail = (e as CustomEvent<NativeVoiceEvent>).detail;
      if (detail?.event === "started" || detail?.event === "paused" || detail?.event === "resumed") {
        setElapsed(detail.elapsed);
      } else {
        void sync();
      }
    }
    function onVisible() {
      if (document.visibilityState === "visible") void sync();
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
    if (!claimVoice(ownerId, place)) {
      onError(voiceBusyMessage());
      return;
    }
    cancelRef.current = false;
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
  }, [native, onError, ownerId, place, setPhase, startNativePolling]);

  const start = useCallback(async () => {
    if (native) return startNative();
    if (!claimVoice(ownerId, place)) {
      onError(voiceBusyMessage());
      return;
    }
    cancelRef.current = false;
    setPhase("starting");
    void warmVoice();
    try {
      const stream = mic ? await mic.acquire() : await navigator.mediaDevices.getUserMedia({ audio: MIC_CONSTRAINTS });
      streamRef.current = stream;
      const preRoll = mic?.hold() ?? null;
      const mimeType = pickRecorderMimeType();
      const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recorderRef.current = rec;
      chunksRef.current = [];
      storedRef.current = null;
      // Record first, create the IndexedDB entry alongside: chunks wait for it in order.
      const storedReady: Promise<StoredRecording | null> = voiceStoreAvailable()
        ? createRecording(rec.mimeType || mimeType || "audio/mp4").catch(() => null)
        : Promise.resolve(null);
      void storedReady.then((stored) => {
        if (recorderRef.current === rec) storedRef.current = stored;
      });
      saveChainRef.current = storedReady.then(() => undefined);
      let seq = 0;
      rec.ondataavailable = (e) => {
        if (e.data.size === 0) return;
        chunksRef.current.push(e.data);
        const n = seq;
        seq += 1;
        saveChainRef.current = saveChainRef.current
          .then(async () => {
            const stored = await storedReady;
            if (stored) await appendChunk(stored.id, n, e.data);
          })
          .catch(() => undefined);
      };
      rec.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || mimeType || "audio/webm" });
        const createdAt = startedAtRef.current || Date.now();
        releaseMic();
        if (cancelRef.current) {
          // Cancelled: the chunks saved on this device go too, and nothing reaches the hub.
          cancelRef.current = false;
          chunksRef.current = [];
          void saveChainRef.current.then(async () => {
            const stored = await storedReady;
            storedRef.current = null;
            if (stored) await deleteRecording(stored.id).catch(() => undefined);
          });
          setPhase("idle");
          return;
        }
        void saveChainRef.current.then(async () => {
          const stored = await storedReady;
          storedRef.current = null;
          return transcribeStored(blob, stored, { createdAt, preRoll });
        });
      };
      // If iOS ends the track (phone locked, call, Siri), finish with what we have.
      stream.getAudioTracks().forEach((track) => {
        track.onended = () => stop();
      });
      rec.start(1000);
      // Cancelled while the microphone was opening.
      if (cancelRef.current) {
        rec.stop();
        return;
      }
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
  }, [acquireWakeLock, mic, native, onError, ownerId, place, releaseMic, setPhase, startNative, stop, transcribeStored]);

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
      const at = formatVoiceElapsed((hiddenAt - startedAtRef.current) / 1000);
      if (cutOff) {
        onError(
          plain
            ? `The phone locked and iOS stopped the mic at ${at}. Everything up to then is saved.`
            : `The phone locked and iOS stopped the mic at ${at}. Everything up to then is saved. Use Pocket mode to keep going.`
        );
        stop();
      } else if (away > 3) {
        onError(
          plain
            ? `The hub was in the background for ${formatVoiceElapsed(away)} from ${at}; that part may be missing.`
            : `The hub was in the background for ${formatVoiceElapsed(away)} from ${at}; that part may be missing. Pocket mode avoids this.`
        );
      }
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [acquireWakeLock, native, onError, plain, stop]);

  const toggle = useCallback(() => {
    if (phaseRef.current === "recording") stop();
    else if (phaseRef.current === "idle") void start();
  }, [start, stop]);

  const cancel = useCallback(() => {
    if (phaseRef.current !== "recording" && phaseRef.current !== "starting") return;
    cancelRef.current = true;
    if (native) {
      stopNativePolling();
      native
        .stop()
        .then((rec) => native.remove(rec.id))
        .catch(() => undefined)
        .finally(() => {
          cancelRef.current = false;
          setPhase("idle");
        });
      return;
    }
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") rec.stop();
  }, [native, setPhase, stopNativePolling]);

  const retryPending = useCallback(
    async (rec: StoredRecording) => {
      setRecentOpen(false);
      try {
        const blob = await loadRecordingBlob(rec);
        await transcribeStored(blob, rec, { ignoreSilence: true });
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

  const retryHubRecording = useCallback(
    async (rec: HubVoiceRecording) => {
      setRecentOpen(false);
      setPhase("transcribing");
      try {
        const blob = await fetchVoiceRecordingBlob(rec.id);
        await transcribeStored(blob, null, { hubRec: rec, ignoreSilence: true });
      } catch (err) {
        setPhase("idle");
        onError(err instanceof Error ? `Voice: ${err.message}` : "Could not load the saved recording");
      }
    },
    [onError, transcribeStored]
  );

  const discardHubRecording = useCallback(
    async (rec: HubVoiceRecording) => {
      if (!window.confirm("Delete this saved recording? It can't be recovered.")) return;
      if (playingId === rec.id) stopPlayback();
      try {
        await deleteVoiceRecording(rec.id);
        void refreshRecent();
      } catch (err) {
        onError(err instanceof Error ? err.message : "Could not delete recording");
      }
    },
    [onError, playingId, refreshRecent, stopPlayback]
  );

  const togglePlayback = useCallback(
    async (rec: HubVoiceRecording) => {
      if (playingId === rec.id) {
        stopPlayback();
        return;
      }
      stopPlayback();
      setLoadingAudioId(rec.id);
      try {
        const blob = await fetchVoiceRecordingBlob(rec.id);
        const url = URL.createObjectURL(blob);
        playUrlRef.current = url;
        setPlayUrl(url);
        setPlayingId(rec.id);
      } catch (err) {
        onError(err instanceof Error ? err.message : "Could not play recording");
      } finally {
        setLoadingAudioId((cur) => (cur === rec.id ? null : cur));
      }
    },
    [onError, playingId, stopPlayback]
  );

  const copyTranscript = useCallback(
    async (rec: HubVoiceRecording) => {
      if (!rec.transcript) return;
      try {
        await navigator.clipboard.writeText(rec.transcript);
        setCopiedId(rec.id);
        window.setTimeout(() => {
          setCopiedId((cur) => (cur === rec.id ? null : cur));
        }, 1500);
      } catch {
        onError("Could not copy transcript to clipboard");
      }
    },
    [onError]
  );

  const disabledReason = browserReason ?? (status ? (!status.available ? status.reason : undefined) : plain ? "Checking microphone…" : undefined);
  const usable = !browserReason && status?.available === true;
  const reason = usable ? undefined : disabledReason || (status ? "Transcription is unavailable." : "Checking microphone…");
  const transcribeReady = status?.available === true;

  // ⌘⇧Space / Ctrl⇧Space toggles dictation while the hub is focused.
  useEffect(() => {
    if (!usable || plain) return;
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.code === "Space") {
        e.preventDefault();
        toggle();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [plain, toggle, usable]);

  const savedCount = pending.length + recent.length;
  useEffect(() => {
    remote?.(
      { phase, elapsed, usable, reason, hasSaved: savedCount > 0 },
      {
        toggle,
        prepare: () => (native ? native.prepare() : mic?.arm()),
        openRecent: () => {
          void refreshPending();
          void refreshRecent();
          setRecentOpen(true);
        },
        cancel,
        stop
      }
    );
  }, [remote, phase, elapsed, usable, reason, savedCount, toggle, cancel, stop, native, mic, refreshPending, refreshRecent]);

  if (!plain && !phone && status === null && !browserReason) return null;

  const slotMargin = plain ? "" : "mr-1 ";

  // The mic keeps its 32 px slot in every phase (ADR 0048 C6): the timer and the progress float
  // above it, so no composer control moves while you dictate.
  let micSlot: ReactNode = null;
  if (phase === "recording") {
    micSlot = (
      <span className={`relative ${slotMargin}inline-flex`}>
        <span className="absolute bottom-full right-0 mb-2 inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full bg-surface-overlay pl-2.5 pr-1 text-meta tabular-nums text-fg shadow-[var(--shadow-elevated)]">
          <span className="voice-dot h-2 w-2 rounded-full bg-danger" aria-hidden />
          <span>{formatVoiceElapsed(elapsed)}</span>
          {!plain && isTouchDevice() && !native ? (
            <button
              type="button"
              onClick={() => setPocket(true)}
              aria-label="Pocket mode"
              title="Pocket mode: black screen, ignores touches, keeps recording"
              className="hit-44 inline-flex h-6 items-center gap-1 rounded-full px-2 text-caption text-fg-2 hover:bg-surface-hover"
            >
              <Moon className="h-3 w-3" />
              Pocket
            </button>
          ) : (
            <span className="pr-1.5" />
          )}
        </span>
        <button
          type="button"
          onClick={stop}
          aria-label="Stop dictation"
          title={plain ? "Stop and transcribe" : "Stop and transcribe (⌘⇧Space)"}
          className="hit-44 inline-flex h-8 w-8 items-center justify-center rounded-full bg-surface-selected text-fg transition-opacity hover:opacity-85"
        >
          <Square className="h-3 w-3 fill-current" />
        </button>
        {!plain && pocket && (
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

  const busy = phase === "starting" || phase === "transcribing";
  const attentionCount = pending.length + recent.filter((r) => r.status !== "transcribed").length;
  const hasSaved = pending.length > 0 || recent.length > 0;

  const micButton = (
    <button
      type="button"
      onClick={usable ? toggle : () => onError([reason, "You can type your message instead."].join(" "))}
      onPointerEnter={() => { if (usable) void mic?.armIfAllowed(); }}
      onPointerDown={() => { if (!usable) return; if (native) native.prepare(); else mic?.arm(); }}
      onFocus={() => { if (usable) void mic?.armIfAllowed(); }}
      disabled={(!usable && !phone) || busy}
      aria-description={phone ? reason : undefined}
      aria-label={phase === "transcribing" ? "Transcribing" : "Dictate"}
      title={disabledReason ?? (phase === "transcribing" ? "Transcribing…" : plain ? "Dictate" : "Dictate (⌘⇧Space)")}
      className="btn-icon btn-icon-sm hit-44 relative !h-8 !w-8"
    >
      {busy ? <Loader2 className="h-[18px] w-[18px] animate-spin" /> : <Mic className="h-[18px] w-[18px]" />}
    </button>
  );

  if (!micSlot) {
    micSlot = phase === "transcribing" && progress && progress.total > 1 ? (
      <span className={`relative ${slotMargin}inline-flex`}>
        <span
          className="absolute bottom-full right-0 mb-2 inline-flex h-7 items-center whitespace-nowrap rounded-full bg-surface-overlay px-2.5 text-meta tabular-nums text-fg-2 shadow-[var(--shadow-elevated)]"
          aria-live="polite"
        >
          Transcribing {progress.done}/{progress.total}
        </span>
        {micButton}
      </span>
    ) : (
      <span className={`${slotMargin}inline-flex`}>{micButton}</span>
    );
  }

  if (plain || !hasSaved) return micSlot;

  // Recent recordings sit at the start of the composer's right-hand controls (`order-first`):
  // appearing there moves nothing that is already on screen.
  return (
    <>
      <Popover.Root
        open={recentOpen}
        onOpenChange={(open) => {
          setRecentOpen(open);
          if (open) {
            void refreshPending();
            void refreshRecent();
          }
        }}
      >
        <Popover.Trigger asChild>
          <button
            type="button"
            aria-label={
              attentionCount > 0 ? `Recent recordings (${attentionCount} untranscribed)` : "Recent recordings"
            }
            title={`Recent recordings (${recent.length + pending.length})`}
            className="btn-icon btn-icon-sm hit-44 relative order-first !h-8 !w-8"
          >
            <History className="h-[16px] w-[16px]" />
            {attentionCount > 0 && (
              <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-attention px-1 text-caption font-semibold text-black">
                {attentionCount}
              </span>
            )}
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            side="top"
            align="end"
            sideOffset={10}
            collisionPadding={12}
            className="menu anim-pop w-[min(22rem,calc(100vw-24px))] p-1.5"
          >
            <div className="flex items-center justify-between px-2.5 pb-1 pt-1">
              <span className="text-caption font-medium text-fg-3">Recent recordings</span>
              <span className="text-caption text-fg-3">Kept {retentionDays} days</span>
            </div>

            <div className="max-h-[min(24rem,60dvh)] overflow-y-auto">
              {pending.length > 0 && (
                <>
                  <div className="menu-label">On this device</div>
                  {pending.map((rec) => (
                    <div key={rec.id} className="rounded-md px-2.5 py-2 hover:bg-surface-hover">
                      <div className="flex items-center gap-2">
                        <span className="min-w-0 flex-1">
                          <span className="block text-ui font-medium">
                            {formatVoiceWhen(rec.createdAt)}
                            {rec.seconds ? ` · ${formatVoiceElapsed(rec.seconds)}` : ""}
                          </span>
                          {rec.lastError && (
                            <span className="block truncate text-caption text-attention">
                              {rec.lastError}
                            </span>
                          )}
                        </span>
                        <button
                          type="button"
                          className="btn btn-sm min-h-[44px] !px-2 !text-meta sm:min-h-0 sm:!h-7"
                          onClick={() => void retryPending(rec)}
                        >
                          <RotateCcw className="h-3 w-3" />
                          Transcribe
                        </button>
                        <button
                          type="button"
                          aria-label="Delete saved recording"
                          className="btn-icon btn-icon-sm hit-44 !h-7 !w-7"
                          onClick={() => void discardPending(rec)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                  {recent.length > 0 && <div className="menu-sep" />}
                </>
              )}

              {recent.map((rec) => {
                const tag = voiceStatusTag(rec.status);
                const isPlaying = playingId === rec.id;
                const isLoadingAudio = loadingAudioId === rec.id;
                return (
                  <div key={rec.id} className="rounded-md px-2.5 py-2 hover:bg-surface-hover">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-ui font-medium">
                          <span>{formatVoiceWhen(rec.createdAt)}</span>
                          {typeof rec.seconds === "number" && rec.seconds > 0 && (
                            <span className="tabular-nums text-fg-2">
                              · {formatVoiceElapsed(rec.seconds)}
                            </span>
                          )}
                          {tag && (
                            <span className="rounded-full bg-surface-selected px-1.5 py-0.5 text-caption font-medium text-attention">
                              {tag}
                            </span>
                          )}
                        </div>
                        {rec.transcript ? (
                          <p className="mt-0.5 line-clamp-2 text-meta leading-snug text-fg-2">
                            {rec.transcript}
                          </p>
                        ) : rec.lastError ? (
                          <p className="mt-0.5 truncate text-caption text-attention">{rec.lastError}</p>
                        ) : null}
                      </div>

                      <button
                        type="button"
                        aria-label="Delete saved recording"
                        title="Delete recording"
                        className="btn-icon btn-icon-sm hit-44 !h-7 !w-7 shrink-0"
                        onClick={() => void discardHubRecording(rec)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {rec.transcript && (
                        <>
                          <button
                            type="button"
                            className="btn btn-sm min-h-[44px] !px-2.5 !text-meta sm:min-h-0 sm:!h-7"
                            onClick={() => {
                              onTranscript(rec.transcript as string);
                              setRecentOpen(false);
                            }}
                          >
                            Use
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm min-h-[44px] !px-2 !text-meta sm:min-h-0 sm:!h-7"
                            onClick={() => void copyTranscript(rec)}
                          >
                            {copiedId === rec.id ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                            {copiedId === rec.id ? "Copied" : "Copy"}
                          </button>
                        </>
                      )}

                      <button
                        type="button"
                        disabled={isLoadingAudio}
                        className="btn btn-ghost btn-sm min-h-[44px] !px-2 !text-meta sm:min-h-0 sm:!h-7"
                        onClick={() => void togglePlayback(rec)}
                      >
                        {isLoadingAudio ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : isPlaying ? (
                          <Square className="h-3 w-3 fill-current" />
                        ) : (
                          <Play className="h-3 w-3" />
                        )}
                        {isPlaying ? "Stop" : "Play"}
                      </button>

                      {transcribeReady && (
                        <button
                          type="button"
                          className={
                            rec.status === "transcribed"
                              ? "btn btn-ghost btn-sm min-h-[44px] !px-2 !text-meta sm:min-h-0 sm:!h-7"
                              : "btn btn-sm min-h-[44px] !px-2.5 !text-meta sm:min-h-0 sm:!h-7"
                          }
                          onClick={() => void retryHubRecording(rec)}
                        >
                          <RotateCcw className="h-3 w-3" />
                          {rec.status === "transcribed" ? "Re-transcribe" : "Transcribe"}
                        </button>
                      )}
                    </div>

                    {isPlaying && playUrl && (
                      <audio controls autoPlay src={playUrl} className="mt-2 h-8 w-full" />
                    )}
                  </div>
                );
              })}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {micSlot}
    </>
  );
}
