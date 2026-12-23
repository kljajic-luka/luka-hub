/**
 * Home's one-tap answer and retry (ADR 0067 decision 3, Calm slice 10c), in a real hub on a
 * temporary SQLite file with scripted engines. Every case checks what the hub did, not what it said.
 */
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { homeAnswerOffer, homeRetryOffer, registerHomeActionRoutes, type HomeActionDeps } from "../src/modules/homeActions/index.js";
import { startServer, until } from "./helpers/attachmentHub.js";

type Server = Awaited<ReturnType<typeof startServer>>;

const QUESTION = { id: "undo", question: "How long should Undo stay visible?", options: [{ label: "5 seconds", recommended: true }, { label: "10 seconds" }] };

/** A thread whose last reply asks one question, as a finished run leaves it. */
function waitOn(s: Server, threadId: string, metadata: Record<string, unknown> = { questions: [QUESTION] }) {
  s.db.addMessage({ threadId, role: "user", content: "Add Undo to one-tap logging" });
  const card = s.db.addMessage({ threadId, role: "assistant", agent: "claude", content: "Which?", metadata });
  s.db.threadStatus.apply(threadId, { type: "run-finished", outcome: "done", wait: metadata.kickoffPlan && !metadata.questions ? "plan" : "question" });
  return card;
}

async function offers(s: Server) {
  const res = await fetch(`${s.baseUrl}/api/runs/active`);
  return ((await res.json()) as { home: { answers: Array<Record<string, unknown>>; retries: Array<Record<string, unknown>>; refused: Array<Record<string, unknown>> } }).home;
}

async function answer(s: Server, body: Record<string, unknown>) {
  const res = await s.request("/api/home/answer", body);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function retry(s: Server, body: Record<string, unknown>) {
  const res = await s.request("/api/home/retry", body);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const users = (s: Server, threadId: string) => s.db.listMessages(threadId).filter((m) => m.role === "user");
const allRequests = (s: Server) => s.claude.requests.length + s.codex.requests.length + s.antigravity.requests.length;

describe("which waits Home may answer", () => {
  const thread = { id: "t", workspaceId: "w" };
  const wait = { reason: "question", since: "2026-12-15T09:00:00.000Z" };
  const message = (metadata: Record<string, unknown>) => ({ id: "m", role: "assistant", metadata });

  it("offers one short single-choice question with exactly two options, as a reply-only turn", () => {
    const d = homeAnswerOffer({ thread, wait, message: message({ questions: [QUESTION] }) });
    expect(d).toMatchObject({ ok: true, offer: { questionId: "undo", effect: "reply-only", options: [{ id: "a", label: "5 seconds" }, { id: "b", label: "10 seconds" }] } });
    // The revision moves with the wait and the options, so an old tap cannot land on a new question.
    const later = homeAnswerOffer({ thread, wait: { ...wait, since: "2026-12-15T09:05:00.000Z" }, message: message({ questions: [QUESTION] }) });
    expect(d.ok && later.ok && d.offer.revision !== later.offer.revision).toBe(true);
  });

  it.each([
    ["a plan wait", { reason: "plan", since: wait.since }, { questions: [QUESTION] }, "plan"],
    ["a plan on the message", wait, { questions: [QUESTION], kickoffPlan: { v1Summary: "x" } }, "plan"],
    ["two questions", wait, { questions: [QUESTION, { ...QUESTION, id: "two" }] }, "several-questions"],
    ["several picks", wait, { questions: [{ ...QUESTION, multiSelect: true }] }, "multi-select"],
    ["three options", wait, { questions: [{ ...QUESTION, options: [...QUESTION.options, { label: "Never" }] }] }, "option-count"],
    ["one option", wait, { questions: [{ ...QUESTION, options: [{ label: "OK" }] }] }, "option-count"],
    ["the same option twice", wait, { questions: [{ ...QUESTION, options: [{ label: "Yes" }, { label: " Yes " }] }] }, "duplicate-options"],
    ["a long question", wait, { questions: [{ ...QUESTION, question: "Why ".repeat(40) }] }, "too-long"],
    ["a repo preflight card", wait, { questions: [QUESTION], repoGuard: { items: [] } }, "other-card"],
    ["a persona's question", wait, { questions: [QUESTION], personaHandle: "pm" }, "other-card"],
    ["an answered card", wait, { questions: [QUESTION], questionAnswers: { undo: "5 seconds" } }, "answered"],
    ["no wait", null, { questions: [QUESTION] }, "not-waiting"]
  ])("refuses %s", (_name, w, meta, reason) => {
    expect(homeAnswerOffer({ thread, wait: w, message: message(meta) })).toEqual({ ok: false, reason });
  });

  it("refuses auto-run and archived threads, whatever the question", () => {
    expect(homeAnswerOffer({ thread: { ...thread, autoRunId: "a1" }, wait, message: message({ questions: [QUESTION] }) })).toEqual({ ok: false, reason: "auto-run" });
    expect(homeAnswerOffer({ thread: { ...thread, archivedAt: "x" }, wait, message: message({ questions: [QUESTION] }) })).toEqual({ ok: false, reason: "archived" });
  });
});

describe("which failures Home may retry", () => {
  const thread = { id: "t", workspaceId: "w" };
  const request = { id: "u", role: "user", content: "Run FeedLogTests", metadata: {} };
  const failed = (metadata: Record<string, unknown>, agent = "claude") => ({ id: "f", role: "assistant", agent, metadata: { error: "Network error: socket hang up", ...metadata } });
  const decide = (f: ReturnType<typeof failed>, r: typeof request | null = request) =>
    homeRetryOffer({ thread, failed: f, request: r, isUsageLimit: (code) => code === "usage_limit" });

  it("offers a turn the hub saw do nothing, with its diagnosis and no recorded side effects", () => {
    expect(decide(failed({ activity: [{ kind: "thinking", title: "Thinking" }] }))).toMatchObject({
      ok: true,
      offer: { failedMessageId: "f", agent: "claude", diagnosis: "Network error: socket hang up", unit: "turn", sideEffects: "none-recorded" }
    });
  });

  it.each([
    ["a tool step", failed({ activity: [{ kind: "tool", title: "Edit" }] }), request, "did-work"],
    ["changed files", failed({ changedFiles: [{ path: "a.ts" }] }), request, "did-work"],
    ["outputs", failed({ outputs: [{ id: "o" }] }), request, "did-work"],
    ["work a limit cut short", failed({ interruptedWork: { files: 1 } }), request, "did-work"],
    ["a stop by Luka", failed({ error: "Aborted" }), request, "stopped"],
    ["a usage limit", failed({ usage: { code: "usage_limit" } }), request, "usage-limit"],
    ["an engine that does not report its steps", failed({}, "grok"), request, "unverified-engine"],
    ["a persona's turn", failed({ personaHandle: "pm" }), request, "persona"],
    ["a request with files", failed({}), { ...request, metadata: { attachments: [{ attachmentId: "x" }] } }, "files"],
    ["an answer to a card", failed({}), { ...request, metadata: { questionReplyTo: "q" } }, "answer-turn"],
    ["no request before it", failed({}), null, "no-request"]
  ])("sends %s to Inspect", (_name, f, r, reason) => {
    expect(decide(f, r)).toEqual({ ok: false, reason });
  });

  it("does not call a reply without an error a failure", () => {
    expect(decide({ id: "f", role: "assistant", agent: "claude", metadata: {} } as ReturnType<typeof failed>)).toEqual({ ok: false, reason: "not-failed" });
  });
});

describe("answering from Home in a real hub", () => {
  it("answers the one question with ids only, as a read-only turn, and leaves another project's draft and file alone (P03)", async () => {
    const s = await startServer({ alwaysEdit: true });
    // A Luka Hub draft with a staged file, in the other project.
    const staged = await s.upload("plan.txt", "two lines\nof draft", { workspaceId: s.ws2.id, threadId: null });
    const refsBefore = s.refs(staged.id);
    const card = waitOn(s, s.t1.id);
    const { answers } = await offers(s);
    const offer = answers.find((o) => o.threadId === s.t1.id)!;
    expect(offer).toMatchObject({ messageId: card.id, questionId: "undo", effect: "reply-only" });

    const res = await answer(s, { threadId: s.t1.id, workspaceId: s.ws1.id, messageId: card.id, questionId: "undo", optionId: "a", revision: offer.revision, clientSendId: "home-1" });
    expect(res).toMatchObject({ status: 200, body: { outcome: "accepted", duplicate: false } });
    await until(() => s.claude.requests.length === 1);
    // Read-only although every turn on this hub runs in Edit.
    expect(s.claude.requests[0]!.executionMode).toBe("ask");
    expect(s.db.getMessage(card.id)?.metadata?.questionAnswers).toEqual({ undo: "5 seconds" });
    const sent = users(s, s.t1.id).at(-1)!;
    expect(sent.content).toBe('My choice for "How long should Undo stay visible?": 5 seconds');
    expect(sent.metadata?.attachments).toBeUndefined();
    expect(s.refs(staged.id)).toEqual(refsBefore);
    expect(s.db.threadStatus.waitOf(s.t1.id)).toBeNull();

    // The same tap again (a lost answer): the first acceptance stands, nothing runs twice.
    const again = await answer(s, { threadId: s.t1.id, workspaceId: s.ws1.id, messageId: card.id, questionId: "undo", optionId: "a", revision: offer.revision, clientSendId: "home-1" });
    expect(again).toMatchObject({ status: 200, body: { outcome: "accepted", duplicate: true, userMessageId: sent.id } });
    expect(users(s, s.t1.id)).toHaveLength(2);
    expect(s.claude.requests).toHaveLength(1);
  });

  it("lets one of two devices answer the same wait; the other learns it was answered elsewhere (P05)", async () => {
    const s = await startServer();
    const card = waitOn(s, s.t1.id);
    const offer = (await offers(s)).answers[0]!;
    let release!: () => void;
    s.claude.gate = new Promise<void>((resolve) => (release = resolve));
    const base = { threadId: s.t1.id, workspaceId: s.ws1.id, messageId: card.id, questionId: "undo", revision: offer.revision };
    const [mac, phone] = await Promise.all([
      answer(s, { ...base, optionId: "a", clientSendId: "mac-1" }),
      answer(s, { ...base, optionId: "b", clientSendId: "phone-1" })
    ]);
    release();
    const won = [mac, phone].filter((r) => r.status === 200);
    const lost = [mac, phone].filter((r) => r.status !== 200);
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(1);
    expect(lost[0]!.status).toBe(409);
    expect(["answered_elsewhere", "conflict", "moved_on"]).toContain(lost[0]!.body.code);
    expect(users(s, s.t1.id).filter((m) => m.metadata?.questionReplyTo === card.id)).toHaveLength(1);
    const winner = won[0] === mac ? "5 seconds" : "10 seconds";
    expect(s.db.getMessage(card.id)?.metadata?.questionAnswers).toEqual({ undo: winner });
    await until(() => s.claude.requests.length === 1);
    // A late tap from either device changes nothing.
    expect((await answer(s, { ...base, optionId: "b", clientSendId: "phone-2" })).body.code).toBe("moved_on");
    expect(s.claude.requests).toHaveLength(1);
  });

  it("refuses a stale revision, another project, an invented option and a consumed choice without side effects (P05)", async () => {
    const s = await startServer();
    const card = waitOn(s, s.t1.id);
    const offer = (await offers(s)).answers[0]!;
    const base = { threadId: s.t1.id, workspaceId: s.ws1.id, messageId: card.id, questionId: "undo", optionId: "a", revision: offer.revision, clientSendId: "x-1" };
    const stale = await answer(s, { ...base, revision: "0000000000000000" });
    expect(stale).toMatchObject({ status: 409, body: { code: "stale", offer: { revision: offer.revision } } });
    expect((await answer(s, { ...base, workspaceId: s.ws2.id })).body.code).toBe("wrong_workspace");
    expect((await answer(s, { ...base, optionId: "c" })).status).toBe(400);
    expect((await answer(s, { ...base, questionId: "other" })).body.code).toBe("stale");
    expect((await answer(s, { ...base, clientSendId: "" })).status).toBe(400);
    expect(users(s, s.t1.id)).toHaveLength(1);
    expect(allRequests(s)).toBe(0);
    expect(s.db.threadStatus.waitOf(s.t1.id)).toBe("question");
  });

  it.each([
    ["a plan", { kickoffPlan: { v1Summary: "One-tap logging" }, questions: undefined }, "plan"],
    ["a plan with its decision questions", { kickoffPlan: { v1Summary: "One-tap logging" }, questions: [QUESTION] }, "plan"],
    ["two questions", { questions: [QUESTION, { ...QUESTION, id: "two" }] }, "several-questions"],
    ["three options", { questions: [{ ...QUESTION, options: [{ label: "A" }, { label: "B" }, { label: "C" }] }] }, "option-count"]
  ])("never answers %s from Home: no turn, no answer recorded", async (_name, meta, reason) => {
    const s = await startServer();
    const card = waitOn(s, s.t1.id, Object.fromEntries(Object.entries(meta).filter(([, v]) => v !== undefined)));
    const home = await offers(s);
    expect(home.answers).toEqual([]);
    expect(home.refused).toContainEqual({ threadId: s.t1.id, kind: "answer", reason });
    const res = await answer(s, { threadId: s.t1.id, workspaceId: s.ws1.id, messageId: card.id, questionId: "undo", optionId: "a", revision: "x", clientSendId: "x-2" });
    expect(res).toMatchObject({ status: 409, body: { code: "not_offered", reason } });
    expect(users(s, s.t1.id)).toHaveLength(1);
    expect(allRequests(s)).toBe(0);
    expect(s.db.getMessage(card.id)?.metadata?.questionAnswers).toBeUndefined();
  });

  it("leaves auto-run threads to the supervisor", async () => {
    const s = await startServer();
    const auto = s.db.createThread({ workspaceId: s.ws1.id, title: "Auto", activeAgent: "claude", autoRunId: "a1-run" });
    const card = waitOn(s, auto.id);
    expect((await offers(s)).answers).toEqual([]);
    const res = await answer(s, { threadId: auto.id, workspaceId: s.ws1.id, messageId: card.id, questionId: "undo", optionId: "a", revision: "x", clientSendId: "x-3" });
    expect(res.body.reason).toBe("auto-run");
    expect(allRequests(s)).toBe(0);
  });
});

describe("retrying from Home in a real hub", () => {
  /** A turn that failed before the engine did anything. */
  async function failedTurn(s: Server, error = "Network error: socket hang up") {
    s.claude.fails = error;
    await s.stream({ agent: "claude", prompt: "Run FeedLogTests", clientSendId: "first-1" });
    await until(() => s.db.threadStatus.get(s.t1.id).status === "error");
    return s.db.listMessages(s.t1.id).findLast((m) => m.role === "assistant")!;
  }

  it("runs the failed turn once with its own words; a second device and a lost answer get the same attempt (P06)", async () => {
    const s = await startServer();
    const failed = await failedTurn(s);
    const offer = (await offers(s)).retries.find((o) => o.threadId === s.t1.id)!;
    expect(offer).toMatchObject({ failedMessageId: failed.id, sideEffects: "none-recorded", diagnosis: "Network error: socket hang up" });
    let release!: () => void;
    s.claude.gate = new Promise<void>((resolve) => (release = resolve));
    const body = { threadId: s.t1.id, workspaceId: s.ws1.id, failedMessageId: failed.id, revision: offer.revision };
    const [mac, phone] = await Promise.all([retry(s, body), retry(s, body)]);
    release();
    expect(mac.status).toBe(200);
    expect(phone.status).toBe(200);
    expect(mac.body.attemptId).toBeTruthy();
    expect(phone.body.attemptId).toBe(mac.body.attemptId);
    await until(() => s.db.threadStatus.get(s.t1.id).status !== "working" && s.claude.requests.length === 2);
    const later = await retry(s, body);
    expect(later).toMatchObject({ status: 200, body: { duplicate: true, attemptId: mac.body.attemptId } });
    expect(users(s, s.t1.id).map((m) => m.content)).toEqual(["Run FeedLogTests", "Run FeedLogTests"]);
    expect(s.claude.requests).toHaveLength(2);
  });

  it("sends what he marked in a file again, also a message of marks alone", async () => {
    const s = await startServer();
    s.claude.fails = "Network error: socket hang up";
    await s.stream({ agent: "claude", prompt: "", clientSendId: "first-1", fileMarks: [{ kind: "pick", id: "out-1", version: 1, title: "Lagoon" }] });
    await until(() => s.db.threadStatus.get(s.t1.id).status === "error");
    const offer = (await offers(s)).retries.find((o) => o.threadId === s.t1.id)!;
    expect((await retry(s, { threadId: s.t1.id, workspaceId: s.ws1.id, failedMessageId: offer.failedMessageId, revision: offer.revision })).status).toBe(200);
    await until(() => s.claude.requests.length === 2);
    expect(s.claude.requests.map((r) => r.prompt.includes('I picked "Lagoon"'))).toEqual([true, true]);
  });

  it("sends a turn that did something, an interrupted run and a usage limit to Inspect, and runs nothing (P06)", async () => {
    const s = await startServer();
    s.db.addMessage({ threadId: s.t1.id, role: "user", content: "Run FeedLogTests" });
    const worked = s.db.addMessage({ threadId: s.t1.id, role: "assistant", agent: "claude", content: "Error: x",
      metadata: { error: "Network error", activity: [{ kind: "tool", title: "Edit FeedLog.swift", status: "done" }] } });
    s.db.threadStatus.apply(s.t1.id, { type: "run-finished", outcome: "error", error: "Network error" });
    const home = await offers(s);
    expect(home.retries).toEqual([]);
    expect(home.refused).toContainEqual({ threadId: s.t1.id, kind: "retry", reason: "did-work" });
    const res = await retry(s, { threadId: s.t1.id, workspaceId: s.ws1.id, failedMessageId: worked.id, revision: "x" });
    expect(res).toMatchObject({ status: 409, body: { code: "inspect", reason: "did-work" } });

    // The hub restarted mid-run: nothing says what was written, so there is no failure to repeat.
    s.db.addMessage({ threadId: s.t2.id, role: "user", content: "Build it" });
    s.db.threadStatus.apply(s.t2.id, { type: "run-started" });
    s.db.threadStatus.apply(s.t2.id, { type: "hub-restarted" });
    expect((await retry(s, { threadId: s.t2.id, workspaceId: s.ws1.id, failedMessageId: "none", revision: "x" })).body.reason).toBe("not-failed");
    expect(allRequests(s)).toBe(0);
  });

  it("refuses a retry of an older failure and of another project's thread (P05, P06)", async () => {
    const s = await startServer();
    const failed = await failedTurn(s);
    const offer = (await offers(s)).retries[0]!;
    expect((await retry(s, { threadId: s.t1.id, workspaceId: s.ws2.id, failedMessageId: failed.id, revision: offer.revision })).body.code).toBe("wrong_workspace");
    expect((await retry(s, { threadId: s.t1.id, workspaceId: s.ws1.id, failedMessageId: failed.id, revision: "stale" })).body.code).toBe("stale");
    expect(s.claude.requests).toHaveLength(1);
  });
});

describe("answers that would write beyond the reply", () => {
  /** The routes alone, over fakes, for the two hub records an answer can also write. */
  function routes(over: Partial<HomeActionDeps>) {
    const app = new Hono();
    const dispatched: Array<Record<string, unknown>> = [];
    const messages = [
      { id: "u", threadId: "t", role: "user", content: "Go" },
      { id: "m", threadId: "t", role: "assistant", agent: "claude", content: "Which?", metadata: { questions: [QUESTION] } }
    ];
    const deps: HomeActionDeps = {
      getThread: () => ({ id: "t", workspaceId: "w", activeAgent: "claude", mode: "edit" }),
      listMessages: () => messages,
      getMessage: (id) => messages.find((m) => m.id === id) ?? null,
      statuses: () => [{ threadId: "t", status: "needs-you", reason: "question", since: "2026-12-15T09:00:00.000Z" }],
      statusOf: () => ({ status: "needs-you", reason: "question", since: "2026-12-15T09:00:00.000Z" }),
      waitOf: () => "question",
      activeRun: () => undefined,
      earlierSend: () => null,
      isUsageLimit: () => false,
      isResearchDecision: () => false,
      recordsDecision: async () => false,
      isRepo: () => true,
      availableAgents: async () => ["claude"],
      refuseAutoRun: () => undefined,
      dispatch: async (_c, payload) => {
        dispatched.push(payload);
        return new Response("ok");
      },
      ...over
    };
    registerHomeActionRoutes(app, deps);
    return { app, deps, dispatched };
  }
  const post = (app: Hono, revision: string) =>
    app.request("/api/home/answer", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: "t", workspaceId: "w", messageId: "m", questionId: "undo", optionId: "b", revision, clientSendId: "c-1" }) });

  it("sends the hub's own words, read-only, with no files, defaults or draft", async () => {
    const { app, deps, dispatched } = routes({});
    const { homeOffers } = await import("../src/modules/homeActions/index.js");
    const offer = homeOffers(deps).answers[0]!;
    expect((await post(app, offer.revision)).status).toBe(200);
    expect(dispatched).toEqual([{
      prompt: 'My choice for "How long should Undo stay visible?": 10 seconds', threadId: "t", workspaceId: "w", agent: "claude",
      mode: "edit", explicitTarget: true, readOnly: true, clientSendId: "c-1", questionReply: { messageId: "m", answers: { undo: "10 seconds" } }
    }]);
  });

  it("refuses a Deep Research decision and a decision STATE.md records", async () => {
    const research = routes({ isResearchDecision: () => true });
    const { homeOffers } = await import("../src/modules/homeActions/index.js");
    expect(homeOffers(research.deps).refused).toEqual([{ threadId: "t", kind: "answer", reason: "other-card" }]);
    expect((await post(research.app, "x")).status).toBe(409);
    const state = routes({ recordsDecision: async () => true });
    const offer = homeOffers(state.deps).answers[0]!;
    const res = await post(state.app, offer.revision);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "not_offered", reason: "records-decision" });
    expect([...research.dispatched, ...state.dispatched]).toEqual([]);
  });
});

describe("two devices running the app's own commands against a real hub (P05, P06)", () => {
  /** The app's command runner over plain HTTP to this hub. `lose` drops the answer after the hub got the request. */
  async function appOn(s: Server, opts: { lose?: () => boolean } = {}) {
    const { HomeCommandRunner } = await import("../../web/src/utils/homeCommands.js");
    let n = 0;
    let states: ReadonlyArray<{ phase: string; code?: string; key: string }> = [];
    const send = (route: string) => async (body: Record<string, string>) => {
      try {
        const res = await s.request(route, body);
        const parsed = (await res.json()) as Record<string, unknown>;
        return opts.lose?.() ? { status: 0, body: {} } : { status: res.status, body: parsed };
      } catch {
        return { status: 0, body: {} };
      }
    };
    const runner = new HomeCommandRunner(
      { answer: send("/api/home/answer"), retry: send("/api/home/retry") },
      { changed: (next: typeof states) => (states = next), refresh: () => undefined, newId: () => `${Math.random()}`.slice(2, 10) + ++n }
    );
    return { runner, states: () => states };
  }
  const settled = (app: { states: () => ReadonlyArray<{ phase: string }> }) => () => app.states().length > 0 && app.states().every((x) => x.phase !== "pending");

  it("one tap on each of two devices: one answer, and the loser is told", async () => {
    const s = await startServer();
    waitOn(s, s.t1.id);
    const offer = (await offers(s)).answers[0] as never;
    let release!: () => void;
    s.claude.gate = new Promise<void>((resolve) => (release = resolve));
    const [mac, phone] = [await appOn(s), await appOn(s)];
    mac.runner.run({ kind: "answer", offer, optionId: "a" });
    phone.runner.run({ kind: "answer", offer, optionId: "b" });
    await until(() => settled(mac)() && settled(phone)());
    release();
    const phases = [mac.states()[0]!.phase, phone.states()[0]!.phase].sort();
    expect(phases).toEqual(["accepted", "conflict"]);
    expect(users(s, s.t1.id).filter((m) => m.metadata?.questionReplyTo)).toHaveLength(1);
  });

  it("an answer whose reply was lost is reconciled under its own id, without a second turn", async () => {
    const s = await startServer();
    waitOn(s, s.t1.id);
    const offer = (await offers(s)).answers[0] as never;
    let lost = true;
    const app = await appOn(s, { lose: () => lost });
    app.runner.run({ kind: "answer", offer, optionId: "a" });
    await until(settled(app));
    expect(app.states()[0]!.phase).toBe("unknown");
    lost = false;
    const { offeredKeys } = await import("../../web/src/utils/homeCommands.js");
    await until(() => s.claude.requests.length === 1);
    app.runner.reconcile(offeredKeys((await offers(s)) as never));
    await until(() => app.states()[0]!.phase !== "pending");
    expect(app.states()[0]!.phase).toBe("accepted");
    expect(users(s, s.t1.id).filter((m) => m.metadata?.questionReplyTo)).toHaveLength(1);
    expect(s.claude.requests).toHaveLength(1);
  });

  it("a retry tapped on two devices, one of them losing the reply, is one attempt", async () => {
    const s = await startServer();
    s.claude.fails = "Network error: socket hang up";
    await s.stream({ agent: "claude", prompt: "Run FeedLogTests", clientSendId: "first-2" });
    await until(() => s.db.threadStatus.get(s.t1.id).status === "error");
    const retryOffer = (await offers(s)).retries[0] as never;
    let lost = true;
    const [mac, phone] = [await appOn(s, { lose: () => lost }), await appOn(s)];
    mac.runner.run({ kind: "retry", offer: retryOffer });
    phone.runner.run({ kind: "retry", offer: retryOffer });
    await until(() => settled(mac)() && settled(phone)());
    expect(mac.states()[0]!.phase).toBe("unknown");
    expect(phone.states()[0]!.phase).toBe("accepted");
    await until(() => s.claude.requests.length === 2);
    const { offeredKeys } = await import("../../web/src/utils/homeCommands.js");
    lost = false;
    mac.runner.reconcile(offeredKeys((await offers(s)) as never));
    await until(settled(mac));
    // The device that lost its reply learns the hub already has its attempt.
    expect(mac.states()[0]!.phase).toBe("accepted");
    expect(s.claude.requests).toHaveLength(2);
    expect(users(s, s.t1.id)).toHaveLength(2);
  });
});
