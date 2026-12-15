/**
 * Which model and thinking level a turn runs on: the thread's own pick, else the hub-wide pick
 * (F2). Turns read these, and the selection and agent-switch routes save them.
 */
import { isAccountAgent, validatedSelection, type AccountAgentId, type AccountsService } from "../../accounts.js";
import type { HubDatabase, ThreadRecord } from "../../db.js";
import { HttpError } from "../../infra/http.js";

export interface AccountSelectionDeps {
  accounts?: AccountsService;
  db: Pick<HubDatabase, "getThread" | "setThreadModelSelection" | "withWriteTx">;
}

export function createAccountSelections({ accounts, db }: AccountSelectionDeps) {
  function requireAccounts(): AccountsService {
    if (!accounts) throw new HttpError(503, "Account usage is not configured on this hub");
    return accounts;
  }

  function selectionForTurn(thread: ThreadRecord | null, agent: string) {
    if (!isAccountAgent(agent)) return undefined;
    const saved = thread?.modelSelections?.[agent];
    return saved ? { model: saved.model, effort: saved.effort } : accounts?.getSelection(agent);
  }

  /**
   * A turn's model, kept with its thread (F2). A thread with no pick of its own ran on the hub-wide
   * pick; save that as the thread's pick now, so a later hub-wide pick in another chat can't
   * change what this thread shows. Without a model (the CLI default) there is nothing to save.
   */
  function pinSelectionForTurn(thread: ThreadRecord | null, agent: string) {
    const selection = selectionForTurn(thread, agent);
    if (thread && selection && isAccountAgent(agent) && !thread.modelSelections?.[agent] && selection.model) {
      db.setThreadModelSelection(thread.id, agent, { model: selection.model, effort: selection.effort ?? null });
    }
    return selection;
  }

  async function saveThreadSelection(id: string, agent: AccountAgentId, input: { model?: unknown; effort?: unknown }) {
    const snap = await requireAccounts().snapshot(agent);
    return db.withWriteTx(() => {
      const thread = db.getThread(id);
      if (!thread) throw new HttpError(404, `Unknown thread: ${id}`);
      const selection = validatedSelection(snap, input, thread.modelSelections?.[agent]);
      const revision = db.setThreadModelSelection(id, agent, selection);
      const activeGroup = snap.models.find((m) => m.id === selection.model)?.quotaGroup ?? snap.quota.activeGroup;
      return { ...snap, selection: { ...selection, revision }, quota: { ...snap.quota, activeGroup } };
    });
  }

  return { requireAccounts, selectionForTurn, pinSelectionForTurn, saveThreadSelection };
}

export type AccountSelections = ReturnType<typeof createAccountSelections>;
