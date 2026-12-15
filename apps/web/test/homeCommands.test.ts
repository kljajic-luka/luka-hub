import { describe, expect, it } from "vitest";
import type { HomeActionResponse } from "../src/utils/homeActionsApi.ts";
import type { HomeAnswerOffer, HomeOffers, HomeRetryOffer } from "../src/shared/types/homeActions.ts";
import { commandKey, HomeCommandRunner, offeredKeys, type HomeCommandState, type HomeCommandTransport } from "../src/utils/homeCommands.ts";
import { projectHome, homeStateSummary, type HomeFact, type HomeSource } from "../src/utils/homeState.ts";

const offer: HomeAnswerOffer = {
  threadId: "t1",
  workspaceId: "rhythm",
  messageId: "m1",
  questionId: "undo",
  question: "How long should Undo stay visible?",
  options: [{ id: "a", label: "5 seconds" }, { id: "b", label: "10 seconds" }],
  revision: "r1",
  effect: "reply-only"
};
const retryOffer: HomeRetryOffer = { threadId: "t2", workspaceId: "rhythm", failedMessageId: "f1", agent: "claude", diagnosis: "The simulator disconnected", unit: "turn", sideEffects: "none-recorded", revision: "rf" };
const offersWith = (answers: HomeAnswerOffer[] = [offer], retries: HomeRetryOffer[] = []): HomeOffers => ({ answers, retries, refused: [] });

/** A transport whose answers the test hands out one by one. */
function fakeHub() {
  const sent: Array<{ kind: "answer" | "retry"; body: Record<string, string> }> = [];
  const waiting: Array<(res: HomeActionResponse) => void> = [];
  const respond = (kind: "answer" | "retry") => (body: Record<string, string>) => {
    sent.push({ kind, body });
    return new Promise<HomeActionResponse>((resolve) => waiting.push(resolve));
  };
  const transport: HomeCommandTransport = { answer: respond("answer"), retry: respond("retry") };
  const reply = async (res: HomeActionResponse) => {
    waiting.shift()!(res);
    await new Promise((r) => setTimeout(r, 0));
  };
  return { sent, transport, reply };
}

function device(hub = fakeHub()) {
  let n = 0;
  let refreshes = 0;
  let states: readonly HomeCommandState[] = [];
  const runner = new HomeCommandRunner(hub.transport, { changed: (s) => (states = s), refresh: () => (refreshes += 1), newId: () => `id${++n}` });
  return { hub, runner, states: () => states, refreshes: () => refreshes };
}

describe("one-tap commands on one device", () => {
  it("sends a double tap once, ids only, and keeps the question until the hub settles it", async () => {
    const d = device();
    const first = d.runner.run({ kind: "answer", offer, optionId: "a" });
    const second = d.runner.run({ kind: "answer", offer, optionId: "a" });
    expect(second).toBe(first);
    expect(d.hub.sent).toEqual([{ kind: "answer", body: { threadId: "t1", workspaceId: "rhythm", messageId: "m1", questionId: "undo", optionId: "a", revision: "r1", clientSendId: "home-id1" } }]);
    expect(d.states()[0]).toMatchObject({ phase: "pending", notice: "Sending your answer" });
    await d.hub.reply({ status: 200, body: { outcome: "accepted", runId: "run-1" } });
    expect(d.states()[0]).toMatchObject({ phase: "accepted", notice: "5 seconds selected", runId: "run-1" });
    // Accepted is final on this device: another tap sends nothing.
    d.runner.run({ kind: "answer", offer, optionId: "b" });
    expect(d.hub.sent).toHaveLength(1);
    // Once the hub stops offering it, it is forgotten.
    d.runner.reconcile(offeredKeys(offersWith([])));
    expect(d.states()).toEqual([]);
  });

  it("treats a lost answer as unknown, asks again under the same id once the wait is gone, and never sends the other option", async () => {
    const d = device();
    d.runner.run({ kind: "answer", offer, optionId: "a" });
    await d.hub.reply({ status: 0, body: {} });
    expect(d.states()[0]).toMatchObject({ phase: "unknown" });
    expect(d.refreshes()).toBe(1);
    // A tap on the other choice while unknown asks about the first one, not the new one.
    d.runner.run({ kind: "answer", offer, optionId: "b" });
    expect(d.hub.sent[1]!.body).toMatchObject({ optionId: "a", clientSendId: "home-id1" });
    await d.hub.reply({ status: 0, body: {} });
    // The snapshot says the wait is gone: the hub is asked, under the same name, what happened.
    d.runner.reconcile(offeredKeys(offersWith([])));
    expect(d.hub.sent[2]!.body).toMatchObject({ optionId: "a", clientSendId: "home-id1" });
    await d.hub.reply({ status: 200, body: { outcome: "accepted", duplicate: true } });
    expect(d.states()[0]).toMatchObject({ phase: "accepted" });
  });

  it("lets a lost answer be chosen again when the hub still offers the wait", async () => {
    const d = device();
    d.runner.run({ kind: "answer", offer, optionId: "a" });
    await d.hub.reply({ status: 0, body: {} });
    d.runner.reconcile(offeredKeys(offersWith()));
    expect(d.states()[0]).toMatchObject({ phase: "conflict", code: "not_sent" });
    d.runner.run({ kind: "answer", offer, optionId: "b" });
    expect(d.hub.sent[1]!.body).toMatchObject({ optionId: "b", clientSendId: "home-id2" });
  });

  it("refreshes on a refusal, says what changed, and allows a fresh choice on the new offer", async () => {
    const d = device();
    d.runner.run({ kind: "answer", offer, optionId: "a" });
    await d.hub.reply({ status: 409, body: { code: "answered_elsewhere" } });
    expect(d.states()[0]).toMatchObject({ phase: "conflict", notice: "Answered on another device" });
    expect(d.refreshes()).toBe(1);
    d.runner.run({ kind: "answer", offer: { ...offer, revision: "r2" }, optionId: "b" });
    expect(d.hub.sent).toHaveLength(2);
  });

  it("retries once per failure and reports the hub's attempt", async () => {
    const d = device();
    d.runner.run({ kind: "retry", offer: retryOffer });
    d.runner.run({ kind: "retry", offer: retryOffer });
    expect(d.hub.sent).toEqual([{ kind: "retry", body: { threadId: "t2", workspaceId: "rhythm", failedMessageId: "f1", revision: "rf" } }]);
    await d.hub.reply({ status: 200, body: { outcome: "accepted", attemptId: "run-2" } });
    expect(d.states()[0]).toMatchObject({ phase: "accepted", runId: "run-2", key: commandKey({ kind: "retry", offer: retryOffer }) });
    const inspect = device();
    inspect.runner.run({ kind: "retry", offer: retryOffer });
    await inspect.hub.reply({ status: 409, body: { code: "inspect", reason: "did-work" } });
    expect(inspect.states()[0]).toMatchObject({ phase: "conflict", notice: "Open the failure to see what happened" });
  });
});

describe("Home's lead with one-tap offers", () => {
  const sources: HomeSource[] = [{ id: "activity", owner: "poll", freshness: "current", required: true }];
  const wait = (threadId: string, since: number, answer?: HomeAnswerOffer): HomeFact => ({
    source: "activity", key: `wait:${threadId}`, kind: "wait", target: { threadId }, revision: since, since, freshness: "current",
    actions: answer ? ["answer-on-home", "answer-in-thread"] : ["answer-in-thread"], ...(answer ? { answer } : {})
  });
  const failure = (retry?: HomeRetryOffer): HomeFact => ({
    source: "activity", key: "failure:t2", kind: "failure", target: { threadId: "t2" }, revision: 1, since: 1, freshness: "current",
    actions: retry ? ["retry-turn", "inspect-failure"] : ["inspect-failure"], ...(retry ? { retry } : {})
  });

  it("offers the two choices for the single decision, and only then", () => {
    const one = projectHome({ facts: [wait("t1", 1, offer)], sources });
    expect(one.inline).toMatchObject({ kind: "answer", phase: "ready", offer: { revision: "r1" } });
    expect(homeStateSummary(one)).toContain("inline=answer:ready");
    // Two waits: Home shows the count and Context, never choices for one of them.
    expect(projectHome({ facts: [wait("t1", 1, offer), wait("t3", 2)], sources }).inline).toBeNull();
    // A wait the hub did not offer: Context.
    expect(projectHome({ facts: [wait("t1", 1)], sources }).inline).toBeNull();
    // An offer from a stale poll is not acted on.
    expect(projectHome({ facts: [{ ...wait("t1", 1, offer), freshness: "stale" }], sources }).inline).toBeNull();
  });

  it("keeps a sent answer's question in view while it is out, even after the wait leaves the poll", () => {
    const out: HomeCommandState = { key: "answer:t1:m1", command: { kind: "answer", offer, optionId: "b" }, clientSendId: "home-1", phase: "unknown", notice: "Not sure it went through. Checking" };
    const p = projectHome({ facts: [], sources, commands: [out] });
    expect(p.inline).toMatchObject({ kind: "answer", phase: "unknown", chosen: "b", offer: { question: offer.question } });
    expect(p.pending).toHaveLength(1);
    expect(homeStateSummary(p)).toContain("pending=1");
    // Accepted shows no choices and no Running of its own: the run fact says Running.
    const accepted = { ...out, phase: "accepted" as const };
    expect(projectHome({ facts: [wait("t1", 1, offer)], sources, commands: [accepted] }).inline).toMatchObject({ phase: "accepted" });
  });

  it("offers Retry only for a verified failure; otherwise Inspect is the action", () => {
    expect(projectHome({ facts: [failure(retryOffer)], sources }).inline).toMatchObject({ kind: "retry", phase: "ready" });
    const plain = projectHome({ facts: [failure()], sources });
    expect(plain.inline).toBeNull();
    expect(plain.primary?.actions).toEqual(["inspect-failure"]);
  });
});

describe("the hub's offers on Home's facts", () => {
  it("puts the answer on its wait and the retry on its failure, and nothing on threads it did not offer", async () => {
    const { homeState } = await import("../src/utils/homeSources.ts");
    const status = (threadId: string, s: "needs-you" | "error", since: string) => [threadId, { threadId, status: s, reason: null, since }] as const;
    const thread = (id: string) => ({ id, title: id, workspaceId: "rhythm", mode: "edit" as const, activeAgent: "claude", worktreePath: null, worktreeBranch: null, createdAt: "2026-12-15T08:00:00.000Z", updatedAt: "2026-12-15T08:00:00.000Z" });
    const p = homeState({
      threads: { freshness: "current", list: [thread("t1"), thread("t2"), thread("t3")] },
      activity: {
        freshness: "current",
        statuses: new Map([status("t1", "needs-you", "2026-12-15T09:00:00.000Z"), status("t2", "error", "2026-12-15T09:01:00.000Z"), status("t3", "error", "2026-12-15T09:02:00.000Z")]),
        runs: [], awaitingReply: new Set(), unseen: [], pendingReviews: [],
        home: { answers: [offer], retries: [retryOffer], refused: [{ threadId: "t3", kind: "retry", reason: "did-work" }] }
      },
      unreadDone: new Set(), drafts: {}, worktrees: { freshness: "current", byThread: {} }, autoRuns: { freshness: "unavailable", state: null },
      health: { freshness: "current", alerts: [] }, usage: { freshness: "current", accounts: [] }, now: Date.parse("2026-12-15T09:05:00.000Z")
    });
    const fact = (key: string) => p.rows.flatMap((r) => r.facts).find((f) => f.key === key)!;
    expect(fact("wait:t1")).toMatchObject({ actions: ["answer-on-home", "answer-in-thread"], answer: { revision: "r1" } });
    expect(fact("failure:t2")).toMatchObject({ actions: ["retry-turn", "inspect-failure"], retry: { failedMessageId: "f1" } });
    expect(fact("failure:t3").actions).toEqual(["inspect-failure"]);
    expect(fact("failure:t3").retry).toBeUndefined();
    expect(p.inline).toMatchObject({ kind: "answer", phase: "ready" });
  });
});
