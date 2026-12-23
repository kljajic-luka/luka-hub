/**
 * Protocol v2 interactive phone actions & sessions relay tests (Sotto slices 16 and 17,
 * ADR 0086 decisions 7, 8, 10) against a stand-in Sotto binary. Every text, address and path
 * is made up.
 */
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { format } from "node:util";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppEnv } from "../src/infra/context.js";
import { createManagedHttpServer, registerCoreHttpMiddleware } from "../src/infra/http.js";
import { MAX_ANSWER_BYTES } from "../src/modules/sotto/answers.js";
import {
  ACTIONS_PROTOCOL_VERSION,
  ERROR_CODES,
  PROTOCOL_VERSION,
  REFUSAL_CODES,
  type RelayLimits
} from "../src/modules/sotto/relay.js";
import { registerSottoRoutes } from "../src/modules/sotto/routes.js";

const HUB_TOKEN = "made-up-hub-token";
const DIGEST_A = "a".repeat(64);
const DIGEST_B = "b".repeat(64);
const V1_TAKE = { v: 1, text: "The marmalade meeting could move to Friday.", directions: ["make this shorter"] };
const V2_MAIL_TAKE = { v: 2, text: "", directions: ["mail Elena that Friday works"] };
const V2_AGENT_TAKE = { v: 2, text: "", directions: ["have Claude fix the parser test"] };

const MAIL_CARD = {
  v: 2,
  type: "card",
  cardId: 1,
  kind: "send",
  title: "Send mail",
  verb: "Send",
  readingMs: 2000,
  expiresInMs: 120000,
  lines: [
    { label: "From", value: "sender@example.test", amber: false },
    { label: "To", value: "elena@example.test", amber: false },
    { label: "Subject", value: "Friday", amber: false }
  ],
  body: "Friday works for me.",
  notes: []
};

const ASK_FOLDER_CARD = {
  v: 2,
  type: "card",
  cardId: 1,
  kind: "agentAskFolder",
  title: "Start Claude session",
  verb: "Start",
  readingMs: 0,
  expiresInMs: 120000,
  lines: [],
  body: "",
  notes: [],
  session: {
    name: "fix-parser",
    prompt: "Fix the parser test",
    choices: [
      { name: "alpha-repo", path: "/made/up/alpha-repo" },
      { name: "beta-repo", path: "/made/up/beta-repo" }
    ]
  }
};

const AGENT_CARD = {
  v: 2,
  type: "card",
  cardId: 2,
  kind: "agent",
  title: "Start Claude session",
  verb: "Start",
  readingMs: 700,
  expiresInMs: 120000,
  lines: [
    { label: "Folder", value: "alpha-repo", amber: false },
    { label: "Session", value: "fix-parser", amber: false }
  ],
  body: "Fix the parser test",
  notes: [],
  session: {
    name: "fix-parser",
    prompt: "Fix the parser test",
    folder: "/made/up/alpha-repo",
    folderName: "alpha-repo",
    folderSource: "picked",
    choices: []
  }
};

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const clean of cleanups.splice(0).reverse()) await clean();
});

/**
 * Stand-in Sotto binary supporting both `--remote` (line-by-line interactive stdin) and
 * `--remote-sessions`. Writes audit notes into its temporary directory for assertions.
 */
function interactiveStandIn(opts: {
  ready?: unknown;
  onTake?: string;
  onAnswer?: string;
  onSessions?: string;
  onSigterm?: string;
} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sotto-v2-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const binary = path.join(dir, "Sotto");
  const readyJson = opts.ready === undefined ? { type: "ready", v: 1, versions: [1, 2] } : opts.ready;
  fs.writeFileSync(
    binary,
    `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const dir = ${JSON.stringify(dir)};
const note = (name, value) => fs.writeFileSync(path.join(dir, name), JSON.stringify(value));
const appendNote = (name, value) => {
  const file = path.join(dir, name);
  const prev = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
  prev.push(value);
  fs.writeFileSync(file, JSON.stringify(prev));
};
const say = (line) => process.stdout.write((typeof line === "string" ? line : JSON.stringify(line)) + "\\n");
const argv = process.argv.slice(2);
note("started", { argv, env: process.env, cwd: process.cwd(), pid: process.pid });
appendNote("starts", { argv, pid: process.pid });

if (argv[0] === "--remote-sessions") {
  process.on("SIGTERM", () => { note("sigterm", true); ${opts.onSigterm ?? "process.exit(0);"} });
  ${opts.onSessions ?? `say({ v: 2, type: "sessions", sessions: [] }); process.exit(0);`}
} else {
  process.on("SIGTERM", () => { note("sigterm", true); ${opts.onSigterm ?? "process.exit(0);"} });
  let buf = "";
  let lineCount = 0;
  let takeObj = null;
  const handleLine = (raw) => {
    if (!raw) return;
    lineCount += 1;
    const obj = JSON.parse(raw);
    appendNote("stdinLines", obj);
    if (lineCount === 1) {
      takeObj = obj;
      note("take", obj);
      ${opts.onTake ?? ""}
    } else {
      appendNote("answers", obj);
      ${opts.onAnswer ?? ""}
    }
  };
  process.stdin.on("data", (chunk) => {
    buf += chunk.toString("utf8");
    for (let at = buf.indexOf("\\n"); at >= 0; at = buf.indexOf("\\n")) {
      const line = buf.slice(0, at);
      buf = buf.slice(at + 1);
      handleLine(line);
    }
  });
  process.stdin.on("end", () => {
    note("stdinEnded", true);
    if (buf.length > 0) {
      const line = buf;
      buf = "";
      handleLine(line);
    }
  });
  const ready = ${JSON.stringify(readyJson)};
  if (ready !== null) say(ready);
}
`,
    { mode: 0o755 }
  );
  const read = (name: string) => {
    const file = path.join(dir, name);
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : undefined;
  };
  return { dir, binary, read };
}

async function startHub(opts: { binary: string; enabled?: boolean; limits?: Partial<RelayLimits> }) {
  const app = new Hono<AppEnv>();
  registerCoreHttpMiddleware(
    { app, alwaysEdit: false, attachmentsEnabled: false, filesInReply: false, listAgentSummaries: async () => [] },
    { hubToken: HUB_TOKEN, pingDb: () => true, bootId: "test" }
  );
  registerSottoRoutes({ app }, { enabled: opts.enabled ?? true, binary: opts.binary, limits: opts.limits });
  const server = createManagedHttpServer(app, () => {});
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
        if ("closeAllConnections" in server) server.closeAllConnections();
      })
  );
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const auth = { authorization: `Bearer ${HUB_TOKEN}` };
  return {
    base,
    postTake: (body: unknown, init: RequestInit & { query?: string } = {}) =>
      fetch(`${base}/api/sotto/takes${init.query ?? ""}`, {
        method: "POST",
        body: typeof body === "string" ? body : JSON.stringify(body),
        ...init,
        headers: { ...auth, ...init.headers }
      }),
    postAnswer: (takeId: string, body: unknown, init: RequestInit = {}) =>
      fetch(`${base}/api/sotto/takes/${encodeURIComponent(takeId)}/answer`, {
        method: "POST",
        body: typeof body === "string" ? body : JSON.stringify(body),
        ...init,
        headers: { ...auth, ...init.headers }
      }),
    getSessions: (init: RequestInit & { query?: string } = {}) =>
      fetch(`${base}/api/sotto/sessions${init.query ?? ""}`, {
        method: "GET",
        ...init,
        headers: { ...auth, ...init.headers }
      })
  };
}

interface SSEEvent {
  event: string;
  data: Record<string, unknown>;
}

/** Incrementally reads SSE events from an open `Response` stream. */
function openSSE(res: Response) {
  expect(res.headers.get("content-type")).toContain("text/event-stream");
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  const queue: SSEEvent[] = [];
  let ended = false;

  const parseReady = () => {
    for (let at = buf.indexOf("\n\n"); at >= 0; at = buf.indexOf("\n\n")) {
      const block = buf.slice(0, at);
      buf = buf.slice(at + 2);
      const event = /^event: (.*)$/m.exec(block)?.[1];
      const dataRaw = /^data: (.*)$/m.exec(block)?.[1];
      if (event && dataRaw !== undefined) {
        queue.push({ event, data: JSON.parse(dataRaw) as Record<string, unknown> });
      }
    }
  };

  const next = async (): Promise<SSEEvent | undefined> => {
    while (queue.length === 0 && !ended) {
      const { value, done } = await reader.read();
      if (done) {
        ended = true;
        buf += decoder.decode();
        parseReady();
        break;
      }
      buf += decoder.decode(value, { stream: true });
      parseReady();
    }
    return queue.shift();
  };

  const rest = async (): Promise<SSEEvent[]> => {
    const out: SSEEvent[] = [];
    for (let ev = await next(); ev; ev = await next()) out.push(ev);
    return out;
  };

  return { next, rest };
}

const until = (check: () => unknown) => vi.waitFor(() => expect(check()).toBeTruthy(), { timeout: 5_000, interval: 20 });
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("protocol v1 compatibility", { timeout: 30_000 }, () => {
  it("keeps v1 takes unchanged: closes stdin immediately, emits no take/card event, refuses actions", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const refusal = { v: 1, type: "refused", code: "connectorAsk", message: "Mail, calendar and files come later on the iPhone" };
    const sotto = interactiveStandIn({
      onTake: `setTimeout(() => { say(${JSON.stringify(refusal)}); process.exit(0); }, 25);`
    });
    const hub = await startHub(sotto);
    const res = await hub.postTake({ ...V1_TAKE, directions: ["mail Elena"] });
    const events = await openSSE(res).rest();
    expect(events).toEqual([{ event: "refused", data: refusal }]);
    expect(events.some((e) => e.event === "take" || e.event === "card")).toBe(false);
    expect(sotto.read("stdinEnded")).toBe(true);
  });

  it("rejects v2 takes when Sotto only speaks v1", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const sotto = interactiveStandIn({ ready: { v: 1, type: "ready" } });
    const hub = await startHub({ ...sotto, limits: { graceMs: 300 } });
    const events = await openSSE(await hub.postTake(V2_MAIL_TAKE)).rest();
    expect(events).toEqual([{ event: "error", data: expect.objectContaining({ v: 2, type: "error", code: "notSetUp" }) }]);
    expect(sotto.read("take")).toBeUndefined();
  });
});

describe("protocol v2 interactive cards and answers", { timeout: 30_000 }, () => {
  it("streams take -> step -> card -> hold (with digest) -> step -> result", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const sotto = interactiveStandIn({
      onTake: `
        say({ v: 2, type: "step", step: "looking", label: "Checking mail" });
        say(${JSON.stringify(MAIL_CARD)});
      `,
      onAnswer: `
        if (obj.type === "hold" && obj.digest === ${JSON.stringify(DIGEST_A)}) {
          say({ v: 2, type: "step", step: "sending", label: "Sending mail" });
          say({ v: 2, type: "result", kind: "done", done: "Mail sent", ms: 420 });
          process.exit(0);
        }
      `
    });
    const hub = await startHub(sotto);
    // Client tries to plant a takeId; hub must ignore it and assign its own opaque random id.
    const streamRes = await hub.postTake({ ...V2_MAIL_TAKE, takeId: "client-planted-id" });
    const sse = openSSE(streamRes);

    const takeEv = await sse.next();
    expect(takeEv?.event).toBe("take");
    expect(takeEv?.data).toMatchObject({ v: 2, type: "take" });
    const takeId = String(takeEv?.data.takeId ?? "");
    expect(takeId.length).toBeGreaterThanOrEqual(20);
    expect(takeId).not.toBe("client-planted-id");

    const step1 = await sse.next();
    expect(step1).toEqual({ event: "step", data: { v: 2, type: "step", step: "looking", label: "Checking mail" } });
    const cardEv = await sse.next();
    expect(cardEv).toEqual({ event: "card", data: MAIL_CARD });
    // Stdin stays open while waiting for the phone's hold.
    expect(sotto.read("stdinEnded")).toBeUndefined();

    const answerRes = await hub.postAnswer(takeId, { v: 2, type: "hold", cardId: 1, digest: DIGEST_A });
    expect(answerRes.status).toBe(202);
    expect(await answerRes.json()).toEqual({ ok: true });

    const remaining = await sse.rest();
    expect(remaining).toEqual([
      { event: "step", data: { v: 2, type: "step", step: "sending", label: "Sending mail" } },
      { event: "result", data: { v: 2, type: "result", kind: "done", done: "Mail sent", ms: 420 } }
    ]);
    expect(sotto.read("answers")).toEqual([{ v: 2, type: "hold", cardId: 1, digest: DIGEST_A }]);
  });

  it("streams card -> cancel -> refused", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const sotto = interactiveStandIn({
      onTake: `say(${JSON.stringify(MAIL_CARD)});`,
      onAnswer: `
        if (obj.type === "cancel") {
          say({ v: 2, type: "refused", code: "cancelled", message: "Cancelled" });
          process.exit(0);
        }
      `
    });
    const hub = await startHub(sotto);
    const sse = openSSE(await hub.postTake(V2_MAIL_TAKE));
    const takeId = String((await sse.next())?.data.takeId);
    expect((await sse.next())?.event).toBe("card");

    const cancelRes = await hub.postAnswer(takeId, { v: 2, type: "cancel", cardId: 1 });
    expect(cancelRes.status).toBe(202);
    expect(await cancelRes.json()).toEqual({ ok: true });

    expect(await sse.rest()).toEqual([
      { event: "refused", data: { v: 2, type: "refused", code: "cancelled", message: "Cancelled" } }
    ]);
    expect(sotto.read("answers")).toEqual([{ v: 2, type: "cancel", cardId: 1 }]);
  });

  it("supports agentAskFolder -> pickFolder -> agent card -> hold -> agentStarted", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const sotto = interactiveStandIn({
      onTake: `say(${JSON.stringify(ASK_FOLDER_CARD)});`,
      onAnswer: `
        if (obj.type === "pickFolder") {
          say(${JSON.stringify(AGENT_CARD)});
        } else if (obj.type === "hold" && obj.cardId === 2) {
          say({ v: 2, type: "result", kind: "agentStarted", sessionId: "sess-1", sessionName: "fix-parser", folderName: "alpha-repo", ms: 310 });
          process.exit(0);
        }
      `
    });
    const hub = await startHub(sotto);
    const sse = openSSE(await hub.postTake(V2_AGENT_TAKE));
    const takeId = String((await sse.next())?.data.takeId);
    expect(await sse.next()).toEqual({ event: "card", data: ASK_FOLDER_CARD });

    const pickRes = await hub.postAnswer(takeId, { v: 2, type: "pickFolder", cardId: 1, folder: "/made/up/alpha-repo" });
    expect(pickRes.status).toBe(202);
    expect(await pickRes.json()).toEqual({ ok: true });

    expect(await sse.next()).toEqual({ event: "card", data: AGENT_CARD });

    const holdRes = await hub.postAnswer(takeId, { v: 2, type: "hold", cardId: 2, digest: DIGEST_B });
    expect(holdRes.status).toBe(202);
    expect(await holdRes.json()).toEqual({ ok: true });

    expect(await sse.rest()).toEqual([
      {
        event: "result",
        data: { v: 2, type: "result", kind: "agentStarted", sessionId: "sess-1", sessionName: "fix-parser", folderName: "alpha-repo", ms: 310 }
      }
    ]);
    expect(sotto.read("answers")).toEqual([
      { v: 2, type: "pickFolder", cardId: 1, folder: "/made/up/alpha-repo" },
      { v: 2, type: "hold", cardId: 2, digest: DIGEST_B }
    ]);
  });

  it("enforces once-per-take latch: second hold/cancel/pickFolder returns 409 and never writes to stdin", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const sotto = interactiveStandIn({
      onTake: `say(${JSON.stringify(MAIL_CARD)});`,
      onAnswer: `
        // Wait briefly before finishing so duplicate answers hit the live handle.
        setTimeout(() => {
          say({ v: 2, type: "result", kind: "done", done: "Mail sent", ms: 150 });
          process.exit(0);
        }, 180);
      `
    });
    const hub = await startHub(sotto);
    const sse = openSSE(await hub.postTake(V2_MAIL_TAKE));
    const takeId = String((await sse.next())?.data.takeId);
    expect((await sse.next())?.event).toBe("card");

    const first = await hub.postAnswer(takeId, { v: 2, type: "hold", cardId: 1, digest: DIGEST_A });
    expect(first.status).toBe(202);

    const secondHold = await hub.postAnswer(takeId, { v: 2, type: "hold", cardId: 1, digest: DIGEST_A });
    expect(secondHold.status).toBe(409);

    const afterCancel = await hub.postAnswer(takeId, { v: 2, type: "cancel", cardId: 1 });
    expect(afterCancel.status).toBe(409);

    const afterPick = await hub.postAnswer(takeId, { v: 2, type: "pickFolder", cardId: 1, folder: "/made/up/alpha-repo" });
    expect(afterPick.status).toBe(409);

    const tail = await sse.rest();
    expect(tail).toEqual([{ event: "result", data: { v: 2, type: "result", kind: "done", done: "Mail sent", ms: 150 } }]);
    // Exactly ONE answer ever reached stdin.
    expect(sotto.read("answers")).toEqual([{ v: 2, type: "hold", cardId: 1, digest: DIGEST_A }]);
  });

  it("returns 404 for unknown or late hold and never spawns or writes again", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const sotto = interactiveStandIn({
      onTake: `say(${JSON.stringify(MAIL_CARD)});`,
      onAnswer: `say({ v: 2, type: "refused", code: "cancelled", message: "Cancelled" }); process.exit(0);`
    });
    const hub = await startHub(sotto);

    // Unknown takeId: 404, binary never started.
    const unknown = await hub.postAnswer("nonexistent-take-id", { v: 2, type: "hold", cardId: 1, digest: DIGEST_A });
    expect(unknown.status).toBe(404);
    expect(sotto.read("starts")).toBeUndefined();

    // Run a take to completion, then send a late hold: 404, no second spawn, no second write.
    const sse = openSSE(await hub.postTake(V2_MAIL_TAKE));
    const takeId = String((await sse.next())?.data.takeId);
    expect((await sse.next())?.event).toBe("card");
    expect((await hub.postAnswer(takeId, { v: 2, type: "cancel", cardId: 1 })).status).toBe(202);
    await sse.rest();

    const late = await hub.postAnswer(takeId, { v: 2, type: "hold", cardId: 1, digest: DIGEST_A });
    expect(late.status).toBe(404);
    expect(sotto.read("starts")).toHaveLength(1);
    expect(sotto.read("answers")).toEqual([{ v: 2, type: "cancel", cardId: 1 }]);
  });

  it("terminates child cleanly and removes handle when phone disconnects while card is held", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const sotto = interactiveStandIn({
      onTake: `say(${JSON.stringify(MAIL_CARD)}); setInterval(() => {}, 1000);`
    });
    const hub = await startHub({ ...sotto, limits: { graceMs: 300 } });
    const abort = new AbortController();
    const res = await hub.postTake(V2_MAIL_TAKE, { signal: abort.signal });
    const sse = openSSE(res);
    const takeId = String((await sse.next())?.data.takeId);
    expect((await sse.next())?.event).toBe("card");
    const pid = sotto.read("started").pid as number;
    expect(alive(pid)).toBe(true);

    abort.abort();
    await until(() => sotto.read("sigterm") === true);
    await until(() => !alive(pid));
    await until(() => log.mock.calls.some(([line]) => String(line).includes("phone gone")));

    // Late answer after disconnect gets 404 and never writes or respawns.
    const late = await hub.postAnswer(takeId, { v: 2, type: "hold", cardId: 1, digest: DIGEST_A });
    expect(late.status).toBe(404);
    expect(sotto.read("answers")).toBeUndefined();
    expect(sotto.read("starts")).toHaveLength(1);
  });

  it("rejects oversized, malformed, unauthenticated or switched-off answer requests", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const sotto = interactiveStandIn({
      onTake: `say(${JSON.stringify(MAIL_CARD)}); setInterval(() => {}, 1000);`
    });
    const hub = await startHub({ ...sotto, limits: { graceMs: 300 } });
    const abort = new AbortController();
    const sse = openSSE(await hub.postTake(V2_MAIL_TAKE, { signal: abort.signal }));
    const takeId = String((await sse.next())?.data.takeId);
    expect((await sse.next())?.event).toBe("card");

    // Oversized body (> 4 KiB): both fixed-length and streaming without Content-Length.
    const oversized = JSON.stringify({ v: 2, type: "pickFolder", cardId: 1, folder: "/" + "a".repeat(MAX_ANSWER_BYTES) });
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(oversized));
        controller.close();
      }
    });
    for (const res of [
      await hub.postAnswer(takeId, oversized),
      await hub.postAnswer(takeId, "", { body: stream, duplex: "half" } as RequestInit)
    ]) {
      expect(res.status).toBe(413);
      expect(await res.json()).toMatchObject({ v: 2, type: "refused", code: "tooLong" });
    }

    // Strict shape checks -> 400 and never written to stdin.
    const badPayloads: unknown[] = [
      "{",
      "",
      "[]",
      { v: 1, type: "cancel", cardId: 1 },
      { v: 2, type: "hold", cardId: 1, digest: "short" },
      { v: 2, type: "hold", cardId: 1, digest: "A".repeat(64) },
      { v: 2, type: "hold", cardId: 0, digest: DIGEST_A },
      { v: 2, type: "hold", cardId: 1, digest: DIGEST_A, extra: true },
      { v: 2, type: "cancel", cardId: 1, extra: "no" },
      { v: 2, type: "pickFolder", cardId: 1, folder: "" },
      { v: 2, type: "pickFolder", cardId: 1, folder: "relative/path" },
      { v: 2, type: "pickFolder", cardId: 1, folder: "/ok\n{\"v\":2,\"type\":\"hold\"}" },
      { v: 2, type: "approve", cardId: 1 }
    ];
    for (const payload of badPayloads) {
      const res = await hub.postAnswer(takeId, payload);
      expect(res.status, JSON.stringify(payload)).toBe(400);
    }

    // Unauthenticated -> 401.
    expect((await hub.postAnswer(takeId, { v: 2, type: "cancel", cardId: 1 }, { headers: { authorization: "Bearer wrong" } })).status).toBe(401);
    expect(sotto.read("answers")).toBeUndefined();

    abort.abort();
    await until(() => sotto.read("sigterm") === true);

    // Switched off -> 503.
    const offHub = await startHub({ ...sotto, enabled: false });
    const offRes = await offHub.postAnswer(takeId, { v: 2, type: "cancel", cardId: 1 });
    expect(offRes.status).toBe(503);
    expect(await offRes.json()).toMatchObject({ v: 2, type: "error", code: "switchedOff" });
  });
});

describe("GET /api/sotto/sessions", { timeout: 30_000 }, () => {
  const sampleSessions = {
    v: 2,
    type: "sessions",
    sessions: [
      { id: "s-1", name: "fix-parser", folder: "/made/up/alpha-repo", state: "working", updatedAt: "2026-12-23T20:00:00Z" },
      { id: "s-2", name: "update-readme", folder: "/made/up/beta-repo", state: "needsMe", updatedAt: "2026-12-23T19:50:00Z" }
    ]
  };

  it("returns sessions with fixed args and clean env, ignoring planted query/headers", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.stubEnv("HUB_PLANTED_SECRET", "never-pass-to-sotto");
    const sotto = interactiveStandIn({
      onSessions: `say(${JSON.stringify(sampleSessions)}); process.exit(0);`
    });
    const hub = await startHub(sotto);
    const res = await hub.getSessions({
      query: "?binary=/bin/sh&args=--bad&cwd=/tmp",
      headers: { "x-sotto-binary": "/bin/sh" }
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(sampleSessions);

    const started = sotto.read("started");
    expect(started.argv).toEqual(["--remote-sessions"]);
    expect(started.cwd).toBe("/");
    expect(started.env.HUB_PLANTED_SECRET).toBeUndefined();
    expect(started.env.PATH).toBe("/usr/bin:/bin:/usr/sbin:/sbin");
    expect(String(log.mock.calls.at(-1)?.[0])).toMatch(/^\[sotto\] sessions ended: ok, 2 sessions, \d+ ms$/);
  });

  it("enforces auth and HUB_SOTTO_RELAY switch", async () => {
    const sotto = interactiveStandIn({ onSessions: `say(${JSON.stringify(sampleSessions)}); process.exit(0);` });
    const onHub = await startHub(sotto);
    expect((await onHub.getSessions({ headers: { authorization: "Bearer wrong" } })).status).toBe(401);

    const offHub = await startHub({ ...sotto, enabled: false });
    expect((await offHub.getSessions({ headers: { authorization: "Bearer wrong" } })).status).toBe(401);
    const offRes = await offHub.getSessions();
    expect(offRes.status).toBe(503);
    expect(await offRes.json()).toMatchObject({ v: 2, type: "error", code: "switchedOff" });
    expect(sotto.read("started")).toBeUndefined();
  });

  it("returns 503 on missing binary or timeout, and 502 on malformed output", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const missing = await startHub({ binary: path.join(os.tmpdir(), "no-such-sotto-bin") });
    const missingRes = await missing.getSessions();
    expect(missingRes.status).toBe(503);
    expect(await missingRes.json()).toMatchObject({ v: 2, type: "error", code: "notSetUp" });

    const slow = interactiveStandIn({ onSessions: `setInterval(() => {}, 1000);` });
    const slowHub = await startHub({ ...slow, limits: { sessionsMs: 1_000, graceMs: 300 } });
    const slowRes = await slowHub.getSessions();
    expect(slowRes.status).toBe(503);
    expect(await slowRes.json()).toMatchObject({ v: 2, type: "error", code: "timedOut" });
    await until(() => slow.read("sigterm") === true);
    const slowPid = slow.read("started")?.pid as number | undefined;
    await until(() => !slowPid || !alive(slowPid));

    const bad = interactiveStandIn({ onSessions: `say("not json"); process.exit(0);` });
    const badHub = await startHub(bad);
    const badRes = await badHub.getSessions();
    expect(badRes.status).toBe(502);
    expect(await badRes.json()).toMatchObject({ v: 2, type: "error", code: "failed" });

    const sottErr = interactiveStandIn({
      onSessions: `say({ v: 2, type: "error", code: "notSignedIn", message: "Sign in to Claude on the Mac" }); process.exit(0);`
    });
    const errHub = await startHub(sottErr);
    const errRes = await errHub.getSessions();
    expect(errRes.status).toBe(503);
    expect(await errRes.json()).toMatchObject({ v: 2, type: "error", code: "notSignedIn" });
  });
});

describe("log privacy and v2 protocol codes", { timeout: 30_000 }, () => {
  async function captureLogs(work: () => Promise<unknown>): Promise<string> {
    const out: string[] = [];
    for (const name of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, name).mockImplementation((...args) => void out.push(format(...args)));
    }
    for (const stream of [process.stdout, process.stderr]) {
      vi.spyOn(stream, "write").mockImplementation((chunk) => (out.push(String(chunk)), true));
    }
    await work();
    vi.restoreAllMocks();
    return out.join("\n");
  }

  it("never logs take words, mail, addresses, prompts, folder paths, session names or raw errors", async () => {
    const secrets = [
      "canarytakeword",
      "canarymailbody",
      "canaryaddr@example.test",
      "canarysubject",
      "canaryprompt",
      "canaryfolder",
      "canarysession",
      "canaryrawerr"
    ];

    const sotto = interactiveStandIn({
      onTake: `
        process.stderr.write("canaryrawerr canarytakeword");
        say(${JSON.stringify({
          ...ASK_FOLDER_CARD,
          body: "canarymailbody",
          lines: [
            { label: "To", value: "canaryaddr@example.test", amber: false },
            { label: "Subject", value: "canarysubject", amber: false }
          ],
          session: {
            name: "canarysession",
            prompt: "canaryprompt",
            choices: [{ name: "canaryfolder", path: "/made/up/canaryfolder" }]
          }
        })});
      `,
      onAnswer: `
        if (obj.type === "pickFolder") {
          say(${JSON.stringify({ ...AGENT_CARD, body: "canaryprompt" })});
        } else if (obj.type === "hold") {
          setTimeout(() => {
            say({ v: 2, type: "result", kind: "agentStarted", sessionId: "canarysession", sessionName: "canarysession", folderName: "canaryfolder", ms: 90 });
            process.exit(0);
          }, 120);
        }
      `,
      onSessions: `
        process.stderr.write("canaryrawerr");
        say({ v: 2, type: "sessions", sessions: [{ id: "canarysession", name: "canarysession", folder: "/made/up/canaryfolder", state: "working", updatedAt: "2026-12-23T20:00:00Z" }] });
        process.exit(0);
      `
    });
    const errSessions = interactiveStandIn({
      onSessions: `say({ v: 2, type: "error", code: "canaryrawerr", message: "canarymailbody canaryfolder" }); process.exit(0);`
    });

    const text = await captureLogs(async () => {
      const hub = await startHub(sotto);
      const sse = openSSE(
        await hub.postTake(
          { v: 2, text: "canarytakeword", directions: ["mail canaryaddr@example.test canarysubject canarymailbody"] },
          { headers: { "x-planted": "canarytakeword" }, query: "?planted=canaryfolder" }
        )
      );
      const takeId = String((await sse.next())?.data.takeId);
      await sse.next(); // agentAskFolder card
      await hub.postAnswer(takeId, { v: 2, type: "pickFolder", cardId: 1, folder: "/made/up/canaryfolder" });
      await sse.next(); // agent card
      await hub.postAnswer(takeId, { v: 2, type: "hold", cardId: 2, digest: DIGEST_A });
      // Duplicate hold
      await hub.postAnswer(takeId, { v: 2, type: "hold", cardId: 2, digest: DIGEST_A });
      await sse.rest();
      await hub.getSessions({ query: "?planted=canarysession" });

      const errHub = await startHub(errSessions);
      await errHub.getSessions();
    });

    const lower = text.toLowerCase();
    for (const secret of secrets) {
      expect(lower, `leaked ${secret}`).not.toContain(secret);
    }
    const logLines = text.split("\n").filter(Boolean);
    expect(logLines.length).toBeGreaterThanOrEqual(5);
    for (const line of logLines) {
      expect(line).toMatch(
        /^\[sotto\] (take ended: (result|(error|refused) [a-zA-Z]+|phone gone), \d+ ms, \d+ steps|answer: (hold|cancel|pickFolder) (accepted|duplicate)|sessions ended: (ok|error [a-zA-Z]+|phone gone), \d+ sessions, \d+ ms)$/
      );
    }
    // Self-check: captureLogs catches a leaked word.
    expect(await captureLogs(async () => console.warn("[sotto]", "canarytakeword"))).toContain("canarytakeword");
  });

  it("keeps protocol v1 and v2 constants and code lists synced with RemoteTake.swift contract", () => {
    expect(PROTOCOL_VERSION).toBe(1);
    expect(ACTIONS_PROTOCOL_VERSION).toBe(2);
    expect(MAX_ANSWER_BYTES).toBe(4 * 1024);
    expect([...ERROR_CODES].sort()).toEqual(
      [
        "atLimit",
        "busy",
        "changed",
        "failed",
        "noAccount",
        "noConnectors",
        "noProjects",
        "notAllowed",
        "notSetUp",
        "notSignedIn",
        "notTrusted",
        "switchedOff",
        "timedOut",
        "unclear"
      ].sort()
    );
    expect([...REFUSAL_CODES].sort()).toEqual(
      [
        "agentTask",
        "badSplit",
        "cancelled",
        "connectorAsk",
        "connectorsOff",
        "expired",
        "needsScreen",
        "noDirection",
        "tooLong",
        "unreadable",
        "wrongVersion"
      ].sort()
    );
  });
});
