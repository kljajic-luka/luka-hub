import { Loader2, Mic, Square, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { formatVoiceElapsed, VoiceButton, type VoiceRemoteApi, type VoiceRemoteState } from "../VoiceButton.tsx";

/** What a question's microphone is doing, for the flow that holds it. */
export interface QuestionMicControl {
  phase: VoiceRemoteState["phase"];
  /** Stops and keeps: the words still arrive in the question that was recording. */
  stop: () => void;
}

interface Props {
  /** The question the next recording writes to; read when the recording starts. */
  questionId: string;
  /** Puts words into the question that was showing when the recording started. */
  onWords: (questionId: string, text: string) => void;
  /** Starting, recording or transcribing: the flow holds Next and Send meanwhile. */
  onPhaseChange: (phase: VoiceRemoteState["phase"]) => void;
  /** What the microphone could not do, shown by the flow under the field; null clears it. */
  onError: (message: string | null) => void;
  /** The flow reads the phase and stops from Esc. */
  control: MutableRefObject<QuestionMicControl | null>;
  disabled: boolean;
  workspaceId?: string;
  threadId?: string;
  /** Reply in the dock or the card in the thread: the other button names it while recording. */
  place: string;
}

/**
 * The microphone beside a question's field (ADR 0079 decision 4). It is the message bar's
 * recorder (VoiceButton: local capture, the hub's own transcriber, saved recordings and their
 * retention), driven from here, with a recording bound to the question it started on. Stop keeps
 * the words, Cancel throws the recording away, and nothing is sent when the words arrive.
 */
export function QuestionMic({ questionId, onWords, onPhaseChange, onError, control, disabled, workspaceId, threadId, place }: Props) {
  const [state, setState] = useState<VoiceRemoteState>({ phase: "idle", elapsed: 0, usable: false, hasSaved: false });
  const setError = useRef(onError);
  setError.current = onError;
  const api = useRef<VoiceRemoteApi | null>(null);
  const boundTo = useRef<string | null>(null);
  const current = useRef(questionId);
  current.current = questionId;
  const words = useRef(onWords);
  words.current = onWords;

  // Stable: a new function each render would rebuild the recorder's calls, call `remote` again
  // and render this again, without end.
  const reportError = useCallback((message: string) => setError.current(message), []);
  const remote = useCallback((next: VoiceRemoteState, nextApi: VoiceRemoteApi) => {
    api.current = nextApi;
    setState(next);
  }, []);

  useEffect(() => {
    onPhaseChange(state.phase);
  }, [state.phase, onPhaseChange]);
  // A recording binds to the question on screen when its button is pressed; idle spends it.
  useEffect(() => {
    if (state.phase === "idle") boundTo.current = null;
  }, [state.phase]);
  useEffect(() => {
    control.current = { phase: state.phase, stop: () => { if (state.phase === "recording") api.current?.toggle(); } };
  }, [control, state.phase]);
  // Leaving (Reply closed, the card answered elsewhere) stops and keeps: the words still reach
  // the question that was recording, through its draft.
  useEffect(() => () => {
    control.current = null;
    api.current?.stop();
  }, [control]);

  const onTranscript = useCallback((text: string) => {
    const target = boundTo.current ?? current.current;
    // Once: a duplicate callback finds the binding spent.
    boundTo.current = null;
    setError.current(null);
    words.current(target, text);
  }, []);

  const recording = state.phase === "recording";
  const elsewhere = boundTo.current !== null && boundTo.current !== questionId;
  const label = state.phase === "starting" ? "Starting the microphone"
    : recording ? "Stop and keep the words"
    : state.phase === "transcribing" ? "Transcribing"
    : "Dictate";

  return (
    <div className="flex shrink-0 items-center gap-[6px]">
      {/* The recorder itself: the message bar's, out of sight, driven from the buttons here. */}
      <div className="pointer-events-none absolute h-px w-px overflow-hidden opacity-0" inert aria-hidden>
        <VoiceButton plain place={place} workspaceId={workspaceId} threadId={threadId}
          onTranscript={onTranscript} onError={reportError} remote={remote} />
      </div>
      <span role="status" aria-live="polite" className="sr-only">
        {recording ? "Recording. Stop keeps the words, Cancel throws them away." : state.phase === "transcribing" ? "Transcribing" : ""}
      </span>
      {recording && (
        <>
          <span data-mic-elapsed className="inline-flex items-center gap-[6px] text-meta tabular-nums text-fg-2" aria-hidden>
            <span className="voice-dot size-2 rounded-full bg-danger" />
            {formatVoiceElapsed(state.elapsed)}
          </span>
          <button type="button" data-mic-cancel aria-label="Cancel recording" title="Cancel recording"
            onClick={() => api.current?.cancel()}
            className="btn-icon shrink-0 !h-11 !w-11 sm:pointer-fine:!h-8 sm:pointer-fine:!w-8">
            <X className="size-4" aria-hidden />
          </button>
        </>
      )}
      <button
        type="button"
        data-question-mic={state.phase}
        aria-label={label}
        title={!state.usable && state.reason ? state.reason : elsewhere ? "Recording for another question" : label}
        aria-pressed={recording}
        disabled={disabled || state.phase === "starting" || state.phase === "transcribing"}
        onPointerEnter={() => { if (state.usable) api.current?.prepare(); }}
        onClick={() => {
          setError.current(null);
          if (state.phase === "idle") {
            if (!state.usable) {
              setError.current(`${state.reason ?? "Dictation is not available."} You can type your answer instead.`);
              return;
            }
            boundTo.current = questionId;
          }
          api.current?.toggle();
        }}
        className={`hit-44 relative inline-flex size-[42px] shrink-0 items-center justify-center rounded-full transition-colors duration-[var(--dur-hover)] disabled:opacity-60 ${
          recording ? "bg-danger-tint text-danger-fg" : "bg-accent-tint text-accent-fg hover:bg-accent-tint/80"
        }`}
      >
        {state.phase === "starting" || state.phase === "transcribing" ? <Loader2 className="size-[19px] animate-spin" aria-hidden />
          : recording ? <Square className="size-[13px] fill-current" aria-hidden />
          : <Mic className="size-[21px]" aria-hidden />}
      </button>
    </div>
  );
}
