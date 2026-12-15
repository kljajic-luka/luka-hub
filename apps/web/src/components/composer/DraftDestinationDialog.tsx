import { ConfirmSheet } from "./ConfirmSheet.tsx";

export interface DestinationPromptState {
  workspaceName: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * A draft written before each project kept its own (Calm 10b) is sent only after Luka names its
 * project. Keeping it binds it there; he then sends it himself. Two choices, nothing sent here.
 */
export function DraftDestinationDialog({ prompt }: { prompt: DestinationPromptState | null }) {
  return (
    <ConfirmSheet open={Boolean(prompt)} onCancel={() => prompt?.onCancel()} marker="data-draft-destination-dialog" title="Which project is this draft for?" closeLabel="Not now">
      {prompt && (
        <>
          <p className="text-ui text-fg-2">
            It was written before each project kept its own draft. Keep it for{" "}
            <span className="font-medium text-fg">{prompt.workspaceName}</span>, then send it from there.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
            <button type="button" data-draft-destination-cancel onClick={prompt.onCancel} className="btn btn-ghost btn-sm hit-44">
              Not now
            </button>
            <button type="button" data-draft-destination-confirm onClick={prompt.onConfirm} className="btn btn-primary btn-sm hit-44">
              Keep for {prompt.workspaceName}
            </button>
          </div>
        </>
      )}
    </ConfirmSheet>
  );
}
