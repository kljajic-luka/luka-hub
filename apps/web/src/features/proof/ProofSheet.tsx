import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { SheetGrabber } from "../../components/SheetGrabber.tsx";
import { useNativeSheet } from "../../hooks/useNativeSheet.ts";
import type { ProofView } from "../../shared/types/proof.ts";
import { noteFor, proofLabel, proofSummary, type ProofNote } from "./proofText.ts";

const TITLES: Partial<Record<ProofView["state"], string>> = { failed: "The check failed", checking: "Checking" };
const BUTTON = "btn btn-sm min-h-[44px] sm:pointer-fine:min-h-0";
const MONO = "font-mono text-meta leading-relaxed";
/** One button takes another one's place here. A second click this soon was meant for the first. */
const SETTLE_MS = 500;

export interface ProofSheetProps {
  view: ProofView;
  busy: boolean;
  note: ProofNote | null;
  /** True once the hub took it. */
  onRun: (command?: string, confirmed?: boolean) => Promise<boolean>;
  onStop: () => void;
  onConfirm: (runId: string) => void;
  onFix: () => void;
  onClose: () => void;
}

/** The project's check, one level under the finished line: which command, what it said, what to do. */
export function ProofSheet({ view, busy, note, onRun, onStop, onConfirm, onFix, onClose }: ProofSheetProps) {
  const sheetRoot = useNativeSheet(true, onClose, { id: "proof", detent: "large" });
  const { run, check, state } = view;
  const [typed, setTyped] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const picking = state !== "checking" && (choosing || (!check && !run));
  const command = typed ?? view.suggestions[0]?.command ?? run?.command ?? "";
  // The command stays in view until the hub took it: what it asks about has to be readable.
  const start = async (text?: string, confirmed?: boolean) => { if (await onRun(text, confirmed)) setChoosing(false); };
  const asked = noteFor(note, picking ? command : null);
  // He tried another command than the project's check, and may want either one again.
  const other = Boolean(check && run && run.command !== check.command);
  const actions = [asked?.risky, state === "checking", picking, state === "failed", run?.confirmable, other].join();
  const settledAt = useRef(0);
  useLayoutEffect(() => { settledAt.current = performance.now() + SETTLE_MS; }, [actions]);

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()} modal={!sheetRoot}>
      <Dialog.Portal container={sheetRoot ?? undefined}>
        {!sheetRoot && <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-[var(--scrim)] md:bg-[color-mix(in_srgb,var(--scrim)_55%,transparent)]" />}
        <Dialog.Content
          aria-describedby={undefined}
          data-proof-sheet={state}
          onInteractOutside={sheetRoot ? (e) => e.preventDefault() : undefined}
          className={sheetRoot
            ? "mdfile-sheet native-sheet-content"
            : "mdfile-sheet anim-sheet fixed inset-x-0 bottom-0 z-50 flex h-[92dvh] flex-col rounded-t-2xl bg-surface-raised shadow-[var(--shadow-elevated)] md:inset-y-0 md:left-auto md:right-0 md:h-auto md:w-[min(620px,94vw)] md:rounded-none md:border-l md:border-hairline"}
        >
          {!sheetRoot && <SheetGrabber className="md:hidden" />}
          <header className="border-b border-hairline px-3.5 pb-2.5 pt-1 md:px-5 md:py-3">
            <div className="flex items-center gap-2.5">
              <Dialog.Title className="min-w-0 flex-1 truncate text-title font-semibold leading-tight text-fg">
                {TITLES[state] ?? proofLabel(view)?.text ?? "The project's check"}
              </Dialog.Title>
              <Dialog.Close asChild>
                <button type="button" aria-label="Close" className="btn-icon btn-icon-sm hit-44"><X className="h-4 w-4" /></button>
              </Dialog.Close>
            </div>
            <p className="mt-0.5 min-h-[1.25rem] break-words text-meta text-fg-3">{proofSummary(view)}</p>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3.5 py-3.5 md:px-5" data-selectable>
            {view.reason && <p className="text-ui text-fg-2">{view.reason}</p>}
            {view.checkChanged.length > 0 && (
              <div className="mt-2 text-ui text-fg-2">
                <p>Part of the check is different here than when you confirmed it:</p>
                <ul className={`mt-1 ${MONO} text-fg`}>{view.checkChanged.map((file) => <li key={file}>{file}</li>)}</ul>
              </div>
            )}
            {picking && (
              <form className="mt-3 flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); if (command.trim() && !asked?.risky) void start(command.trim()); }}>
                <label htmlFor="proof-command" className="text-ui text-fg">Which command says that this project works?</label>
                <input id="proof-command" value={command} onChange={(e) => setTyped(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false}
                  className={`min-h-11 w-full rounded-md bg-surface-overlay px-3 hairline ${MONO} text-fg`} />
                {view.suggestions.length > 1 && (
                  <div className="flex flex-wrap gap-1.5">
                    {view.suggestions.map((s) => (
                      <button key={s.command} type="button" aria-pressed={s.command === command} title={s.detail} onClick={() => setTyped(s.command)}
                        className={`${BUTTON} btn-ghost ${MONO}`}>{s.command}</button>
                    ))}
                  </div>
                )}
                <p className="text-meta text-fg-3">The hub runs it once in a copy of this thread&apos;s code. You then say whether it is the check.</p>
              </form>
            )}
            {!picking && run?.log && (
              <pre data-proof-log className={`mt-3 whitespace-pre-wrap rounded-md bg-surface-overlay p-3 ${MONO} text-fg [overflow-wrap:anywhere]`}>{run.log}</pre>
            )}
          </div>

          <footer onClickCapture={(e) => { if (performance.now() < settledAt.current) { e.preventDefault(); e.stopPropagation(); } }}
            className="flex flex-wrap items-center gap-2 border-t border-hairline px-3.5 py-2.5 pb-[max(10px,env(safe-area-inset-bottom))] md:px-5">
            {asked && <p role="alert" className="w-full text-ui text-fg-2">{asked.text}</p>}
            {asked?.risky && !picking && <p className={`w-full break-words ${MONO} text-fg`}>{asked.about}</p>}
            {asked?.risky ? (
              <button type="button" disabled={busy} className={`${BUTTON} btn-primary`} onClick={() => void start(asked.about, true)}>Run it anyway</button>
            ) : state === "checking" ? (
              <button type="button" disabled={busy} className={`${BUTTON} hairline`} onClick={onStop}>Stop</button>
            ) : picking ? (
              <button type="button" disabled={busy || !command.trim()} className={`${BUTTON} btn-primary`} onClick={() => void start(command.trim())}>Run it once</button>
            ) : (
              <>
                {run?.confirmable && (
                  <button type="button" disabled={busy} className={`${BUTTON} btn-primary`} onClick={() => onConfirm(run.id)}>
                    {check ? "Confirm this check" : "Use this check"}
                  </button>
                )}
                {state === "failed" && (
                  <button type="button" disabled={busy} className={`${BUTTON} ${run?.confirmable ? "hairline" : "btn-primary"}`} onClick={onFix}>Fix it</button>
                )}
                <button type="button" disabled={busy} className={`${BUTTON} ${run?.confirmable || state === "failed" || state === "proven" ? "hairline" : "btn-primary"}`}
                  onClick={() => void start(other || !check ? run?.command : undefined)}>{run ? "Run again" : "Run the check"}</button>
                {other && (
                  <button type="button" disabled={busy} className={`${BUTTON} hairline`} onClick={() => void start()}>Run the project&apos;s check</button>
                )}
                <button type="button" disabled={busy} className={`${BUTTON} btn-ghost ml-auto`} onClick={() => { setTyped(check?.command ?? run?.command ?? null); setChoosing(true); }}>
                  Other command
                </button>
              </>
            )}
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
