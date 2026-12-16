import { useEffect, useState } from "react";
import type { AttachmentDraftItem, AttachmentSendItemInput } from "@luka-ai-hub/core/attachments";
import { apiJson } from "../../shared/api/client.ts";

type Selection = NonNullable<AttachmentSendItemInput["workspaceCopy"]>;
type Scope = { workspaceId: string; threadId?: string | null };
type Target = { targetName: string | null; worktree: boolean; folderName?: string; relPath?: string; approvalKey?: string; collision?: boolean };
type Check = { target: Target; path: string } | { error: string; path: string };

async function inspectDestination(scope: Scope, relPath: string | null, opts?: { prepare?: boolean; keepBoth?: boolean; signal?: AbortSignal }) {
  return apiJson<Target>("/api/attachments/workspace-copy", {
    method: "POST",
    signal: opts?.signal,
    body: JSON.stringify({ ...scope, relPath: relPath || undefined, prepare: opts?.prepare, keepBoth: opts?.keepBoth })
  });
}

export function AttachmentWorkspaceDestination({ item, scope, approval, onPath, onApprove }: {
  item: AttachmentDraftItem;
  scope: Scope;
  approval?: Selection;
  onPath: (path: string | null) => void;
  onApprove: (selection: Selection) => void;
}) {
  const enabled = item.destination === "workspace_copy";
  const relPath = item.workspaceRelPath ?? "";
  const { workspaceId, threadId } = scope;
  const [check, setCheck] = useState<Check | null>(null);
  const [working, setWorking] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void inspectDestination({ workspaceId, threadId }, relPath, { signal: controller.signal }).then(
        (target) => { if (!controller.signal.aborted) setCheck({ target, path: relPath }); },
        (err: unknown) => {
          if (!controller.signal.aborted) setCheck({ path: relPath, error: err instanceof Error ? err.message : "Could not check the workspace." });
        }
      );
    }, 220);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [enabled, relPath, workspaceId, threadId, refresh]);
  const current = check?.path === relPath ? check : null;
  const target = current && "target" in current ? current.target : null;
  const confirmed = Boolean(approval && target?.approvalKey === approval.approvalKey && approval.relPath === relPath);
  const approve = (collision?: Selection["collision"]) => {
    if (target?.approvalKey && target.relPath) onApprove({ relPath: target.relPath, approvalKey: target.approvalKey, collision });
  };
  const resolve = async (action: "prepare" | "keepBoth") => {
    setWorking(true);
    try {
      const result = await inspectDestination(scope, relPath, { [action]: true });
      if (action === "keepBoth" && result.relPath && result.approvalKey) {
        onPath(result.relPath);
        onApprove({ relPath: result.relPath, approvalKey: result.approvalKey });
      }
      setCheck({ target: result, path: result.relPath ?? relPath });
      setRefresh((n) => n + 1);
    } catch (err) {
      setCheck({ path: relPath, error: err instanceof Error ? err.message : "Could not check the workspace." });
    } finally {
      setWorking(false);
    }
  };

  return (
    <div className="min-w-0 space-y-2 sm:col-span-2" data-attachment-workspace-destination>
      <div role="group" aria-label="Destination">
        <div className="mb-1 text-caption text-fg-3">Destination</div>
        <div className="flex flex-wrap gap-2">
          <button className="att-page" type="button" aria-pressed={!enabled} onClick={() => onPath(null)}>Agent only</button>
          <button className="att-page" type="button" aria-pressed={enabled}
            onClick={() => { if (!enabled) onPath(item.filename); }}
          >Also add to workspace</button>
        </div>
      </div>
      {enabled && (
        <>
          {target?.targetName && <p className="break-all" title={target.folderName}>
            {target.worktree ? "Worktree" : "Workspace"} <strong>{target.targetName}</strong>
          </p>}
          <label className="block">
            <span className="block text-caption text-fg-3">Relative path</span>
            <input className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-fg"
              type="text" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={512}
              value={relPath} disabled={working} onChange={(e) => onPath(e.target.value)}
            />
          </label>
          {current && "error" in current && <p role="status">{current.error}</p>}
          {target && !target.targetName && (
            threadId
              ? <button className="btn-secondary" type="button" disabled={working} onClick={() => void resolve("prepare")}>Prepare worktree</button>
              : <p>Press Send to create the thread, then review its workspace destination.</p>
          )}
          {target?.approvalKey && (confirmed ? (
            <p role="status">{approval?.collision === "skip" ? "Workspace copy skipped for this send." : "Workspace destination confirmed."}</p>
          ) : target.collision ? (
            <>
              <p role="status">A file already exists at this path.</p>
              <div className="flex flex-wrap gap-2">
                <button className="btn-secondary" type="button" disabled={working} onClick={() => void resolve("keepBoth")}>Keep both</button>
                <button className="btn-secondary" type="button" disabled={working} onClick={() => approve("replace")}>Replace</button>
                <button className="btn-secondary" type="button" disabled={working} onClick={() => approve("skip")}>Skip</button>
              </div>
            </>
          ) : (
            <button className="btn-secondary" type="button" onClick={() => approve()}>Confirm workspace destination</button>
          ))}
        </>
      )}
    </div>
  );
}
