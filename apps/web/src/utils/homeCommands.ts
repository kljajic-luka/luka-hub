/**
 * Home's one-tap commands on this device (ADR 0067, Calm slice 10c): answer a waiting question or
 * retry a failed turn, as the hub offered them. Pure apart from the transport it is given.
 *
 * - One command per target at a time: a second tap, Enter or native echo while one is out is
 *   the same command, not another one.
 * - A lost answer is unknown, never failed. Asking again sends the original command with its
 *   original send id, so the hub answers "already done" instead of doing it twice.
 * - A refusal fetches the current state; the competing answer wins once.
 * - What is still out stays listed until the hub settles it, so nothing pending disappears.
 */
import type { HomeActionResponse } from "./homeActionsApi.ts";
import type { HomeAnswerOffer, HomeOffers, HomeRetryOffer } from "../shared/types/homeActions.ts";

export type HomeCommand =
  | { kind: "answer"; offer: HomeAnswerOffer; optionId: "a" | "b" }
  | { kind: "retry"; offer: HomeRetryOffer };

export type HomeCommandPhase = "pending" | "accepted" | "conflict" | "unknown" | "refused";

export interface HomeCommandState {
  key: string;
  /** The command as first sent. Asking again never changes it. */
  command: HomeCommand;
  clientSendId: string;
  phase: HomeCommandPhase;
  /** The hub's reason code on a refusal. */
  code?: string;
  /** One line to announce for this phase; a new phase brings a new line, never a repeat. */
  notice: string;
  /** The run the hub started, when it says so. Running is shown from the run itself. */
  runId?: string | null;
}

export interface HomeCommandTransport {
  answer(body: { threadId: string; workspaceId: string; messageId: string; questionId: string; optionId: string; revision: string; clientSendId: string }): Promise<HomeActionResponse>;
  retry(body: { threadId: string; workspaceId: string; failedMessageId: string; revision: string }): Promise<HomeActionResponse>;
}

/** One target, one key: the wait's message or the failed message, on its thread. */
export function commandKey(command: HomeCommand): string {
  return command.kind === "answer"
    ? `answer:${command.offer.threadId}:${command.offer.messageId}`
    : `retry:${command.offer.threadId}:${command.offer.failedMessageId}`;
}

/** The keys the hub offers now, to tell a settled command from a live one. */
export function offeredKeys(offers: HomeOffers | null | undefined): Set<string> {
  const keys = new Set<string>();
  for (const o of offers?.answers ?? []) keys.add(`answer:${o.threadId}:${o.messageId}`);
  for (const o of offers?.retries ?? []) keys.add(`retry:${o.threadId}:${o.failedMessageId}`);
  return keys;
}

const CONFLICT_NOTICE: Record<string, string> = {
  answered_elsewhere: "Answered on another device",
  moved_on: "Already answered",
  stale: "The question changed",
  wrong_workspace: "This moved to another project",
  not_offered: "Answer this one in the thread",
  inspect: "Open the failure to see what happened"
};

function acceptedNotice(command: HomeCommand): string {
  if (command.kind === "retry") return "Trying again";
  return `${command.offer.options.find((o) => o.id === command.optionId)?.label ?? "Answer"} selected`;
}

export class HomeCommandRunner {
  private readonly states = new Map<string, HomeCommandState>();

  constructor(
    private readonly transport: HomeCommandTransport,
    private readonly hooks: {
      /** The list changed: show it. */
      changed: (states: readonly HomeCommandState[]) => void;
      /** Fetch the hub's current state (after a refusal or a lost answer). */
      refresh: () => void;
      newId: () => string;
    }
  ) {}

  list(): HomeCommandState[] {
    return [...this.states.values()];
  }

  /**
   * Sends a command, or returns the one already out for that target. Synchronous up to the send,
   * so a double tap in one tick sends once.
   */
  run(command: HomeCommand): HomeCommandState {
    const key = commandKey(command);
    const held = this.states.get(key);
    if (held && (held.phase === "pending" || held.phase === "accepted")) return held;
    const again = held?.phase === "unknown";
    const original = again ? held.command : command;
    const state: HomeCommandState = {
      key,
      command: original,
      // A lost answer is asked again under the same name, so the hub can say it already has it.
      clientSendId: again ? held.clientSendId : `home-${this.hooks.newId()}`,
      phase: "pending",
      notice: again ? "Checking whether it went through" : original.kind === "answer" ? "Sending your answer" : "Starting again"
    };
    this.put(state);
    void this.send(state).then((res) => this.settle(key, state, res));
    return state;
  }

  /**
   * Settles this device's commands against a current snapshot of the hub's offers.
   * - A lost answer whose target the hub no longer offers is asked about once more under its own
   *   send id: the hub says it has it, or who answered first. Nothing new can happen there.
   * - A lost answer whose target is still offered did not land: it can be chosen again.
   * - Settled commands the hub no longer offers are forgotten. Anything still out stays.
   */
  reconcile(offered: ReadonlySet<string>): void {
    let changed = false;
    for (const [key, s] of this.states) {
      if (s.phase === "pending") continue;
      if (s.phase === "unknown") {
        if (offered.has(key)) {
          this.states.set(key, { ...s, phase: "conflict", code: "not_sent", notice: "It did not go through. Choose again" });
          changed = true;
        } else {
          this.run(s.command);
        }
        continue;
      }
      if (!offered.has(key)) {
        this.states.delete(key);
        changed = true;
      }
    }
    if (changed) this.hooks.changed(this.list());
  }

  private send(state: HomeCommandState): Promise<HomeActionResponse> {
    const c = state.command;
    if (c.kind === "answer") {
      const { threadId, workspaceId, messageId, questionId, revision } = c.offer;
      return this.transport.answer({ threadId, workspaceId, messageId, questionId, optionId: c.optionId, revision, clientSendId: state.clientSendId });
    }
    const { threadId, workspaceId, failedMessageId, revision } = c.offer;
    return this.transport.retry({ threadId, workspaceId, failedMessageId, revision });
  }

  private settle(key: string, sent: HomeCommandState, res: HomeActionResponse): void {
    // A newer send for this target owns it now.
    if (this.states.get(key) !== sent) return;
    const runId = res.body.runId ?? res.body.attemptId ?? null;
    if (res.status === 200 && res.body.outcome === "accepted") {
      this.put({ ...sent, phase: "accepted", notice: acceptedNotice(sent.command), runId });
      return;
    }
    if (res.status === 0) {
      this.put({ ...sent, phase: "unknown", notice: "Not sure it went through. Checking" });
      this.hooks.refresh();
      return;
    }
    const code = res.body.code ?? "conflict";
    if (res.status === 409) {
      this.put({ ...sent, phase: "conflict", code, notice: CONFLICT_NOTICE[code] ?? "Something changed. Here is the latest" });
      this.hooks.refresh();
      return;
    }
    this.put({ ...sent, phase: "refused", code, notice: res.body.error ?? "The hub refused this" });
  }

  private put(state: HomeCommandState): void {
    this.states.set(state.key, state);
    this.hooks.changed(this.list());
  }
}
