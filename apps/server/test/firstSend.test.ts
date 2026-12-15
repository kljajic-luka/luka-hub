/**
 * The first send of a draft (ADR 0067, Calm slice 10b): a new thread named by the client, and a
 * send id that holds with the attachments switch on and off.
 */
import { describe, expect, it } from "vitest";
import { sseEvents, startServer, until } from "./helpers/attachmentHub.js";

type Server = Awaited<ReturnType<typeof startServer>>;

async function create(s: Server, body: Record<string, unknown>) {
  const res = await s.request("/api/threads", body);
  return { status: res.status, body: (await res.json()) as { thread?: { id: string; workspaceId: string }; reused?: boolean; code?: string } };
}

const threadCount = (s: Server) => s.db.listThreads().length;

describe("a new thread named by the client", () => {
  it("makes one thread for one id, also after a restart, and leaves requests without an id as they were", async () => {
    const s = await startServer();
    const before = threadCount(s);
    const first = await create(s, { workspaceId: s.ws1.id, titlePrompt: "Run the Inbox checks", clientCreateId: "new-1" });
    expect(first.status).toBe(201);
    const again = await create(s, { workspaceId: s.ws1.id, titlePrompt: "Run the Inbox checks", clientCreateId: "new-1" });
    expect(again).toMatchObject({ status: 200, body: { reused: true, thread: { id: first.body.thread!.id } } });
    expect(threadCount(s)).toBe(before + 1);

    // Without an id every request is a new thread, exactly as before.
    expect((await create(s, { workspaceId: s.ws1.id })).status).toBe(201);
    expect((await create(s, { workspaceId: s.ws1.id })).status).toBe(201);
    expect(threadCount(s)).toBe(before + 3);

    await s.stop();
    const restarted = await startServer({ rootDir: s.rootDir });
    const afterRestart = await create(restarted, { workspaceId: restarted.ws1.id, clientCreateId: "new-1" });
    expect(afterRestart).toMatchObject({ status: 200, body: { reused: true, thread: { id: first.body.thread!.id } } });
    await restarted.stop();
  });

  it("refuses the same id for another project, and says so when its thread was deleted", async () => {
    const s = await startServer();
    const made = await create(s, { workspaceId: s.ws1.id, clientCreateId: "new-2" });
    const elsewhere = await create(s, { workspaceId: s.ws2.id, clientCreateId: "new-2" });
    expect(elsewhere).toMatchObject({ status: 409, body: { code: "thread_request_conflict" } });
    expect(s.db.listThreads().filter((t) => t.workspaceId === s.ws2.id && t.id === made.body.thread!.id)).toEqual([]);

    const count = threadCount(s);
    expect((await s.request(`/api/threads/${made.body.thread!.id}`, undefined, "DELETE")).status).toBeLessThan(300);
    const gone = await create(s, { workspaceId: s.ws1.id, clientCreateId: "new-2" });
    expect(gone).toMatchObject({ status: 409, body: { code: "thread_request_gone" } });
    // Nothing was made in its place, and no other thread was touched.
    expect(threadCount(s)).toBe(count - 1);
    expect(s.db.getThread(s.t1.id)).not.toBeNull();
    expect((await create(s, { workspaceId: s.ws1.id, clientCreateId: "x".repeat(500) })).status).toBe(400);
    await s.stop();
  });

  it("makes one thread when two requests with the same id race", async () => {
    const s = await startServer();
    const before = threadCount(s);
    const [a, b] = await Promise.all([
      create(s, { workspaceId: s.ws1.id, clientCreateId: "race" }),
      create(s, { workspaceId: s.ws1.id, clientCreateId: "race" })
    ]);
    expect(a.body.thread!.id).toBe(b.body.thread!.id);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(threadCount(s)).toBe(before + 1);
    await s.stop();
  });
});

describe.each([true, false])("a send id with the attachments switch %s", (attachmentsEnabled) => {
  it("runs one turn for one id, refuses the same id with other words, and replays after a restart", async () => {
    const s = await startServer({ attachmentsEnabled });
    let open = () => undefined as void;
    s.claude.gate = new Promise((resolve) => (open = resolve));
    const body = { prompt: "Run the Inbox checks", clientSendId: "send-text-1" };
    const first = s.stream(body);
    await until(() => s.claude.requests.length === 1);
    // The same send again while it runs: the first one's turn, not a second.
    const second = s.stream(body);
    open();
    const [a, b] = [sseEvents((await first).text), sseEvents((await second).text)];
    expect(b.find((e) => e.event === "run")!.data.runId).toBe(a.find((e) => e.event === "run")!.data.runId);
    expect(s.claude.requests).toHaveLength(1);
    expect(s.userMessages()).toHaveLength(1);

    const clash = await s.stream({ ...body, prompt: "Something else" });
    expect(clash.status).toBe(409);
    expect(s.userMessages()).toHaveLength(1);

    const viaChat = await s.request("/api/chat", { workspaceId: s.ws1.id, threadId: s.t1.id, ...body });
    expect(await viaChat.json()).toMatchObject({ deduplicated: true, status: "done" });

    await s.stop();
    const again = await startServer({ rootDir: s.rootDir, attachmentsEnabled });
    const replay = sseEvents((await again.stream(body)).text);
    expect(replay.map((e) => e.event)).toEqual(["run", "done", "end"]);
    expect(again.claude.requests).toHaveLength(0);
    expect(again.userMessages()).toHaveLength(1);
    await again.stop();
  });

  it("first send: a reserved thread and a lost answer still make one thread and one turn", async () => {
    const s = await startServer({ attachmentsEnabled });
    const before = threadCount(s);
    const made = await create(s, { workspaceId: s.ws1.id, titlePrompt: "Hello", clientCreateId: "first-1" });
    const threadId = made.body.thread!.id;
    const turn = { workspaceId: s.ws1.id, threadId, prompt: "Hello", clientSendId: "first-send-1" };
    expect((await s.request("/api/chat/stream", turn)).status).toBe(200);
    // The answer to both was lost: the client asks again with the same ids.
    const remade = await create(s, { workspaceId: s.ws1.id, titlePrompt: "Hello", clientCreateId: "first-1" });
    expect(remade.body.thread!.id).toBe(threadId);
    const resent = sseEvents(await (await s.request("/api/chat/stream", turn)).text());
    expect(resent.at(-1)).toMatchObject({ event: "end", data: { status: "done" } });
    expect(threadCount(s)).toBe(before + 1);
    expect(s.claude.requests).toHaveLength(1);
    expect(s.userMessages(threadId)).toHaveLength(1);
    expect(s.userMessages(threadId)[0]!.metadata?.clientSendId).toBe("first-send-1");
    await s.stop();
  });

  it("leaves a send without an id as it was: each one is a turn", async () => {
    const s = await startServer({ attachmentsEnabled });
    await s.stream({ prompt: "one" });
    await s.stream({ prompt: "one" });
    expect(s.claude.requests).toHaveLength(2);
    expect(s.userMessages()).toHaveLength(2);
    await s.stop();
  });
});
