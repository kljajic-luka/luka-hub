import type { AttachmentDraftRecord, QueuedFollowUp } from "@luka-ai-hub/core";
import { describe, expect, it } from "vitest";
import { receiptsOf, sseEvents, startServer, until } from "./helpers/attachmentHub.js";

type Hub = Awaited<ReturnType<typeof startServer>>;

/** One thread of one hub, as a device sees it. */
function device(s: Hub, deviceId = "dev_mac") {
  const t = `/api/threads/${s.t1.id}/follow-ups`;
  const scope = { workspaceId: s.ws1.id, threadId: s.t1.id };
  const json = async <T>(res: Response) => ({ status: res.status, body: (await res.json()) as T });
  return {
    draft: async () =>
      ((await (await fetch(`${s.baseUrl}/api/attachments/drafts?${new URLSearchParams(scope)}`)).json()) as { draft: AttachmentDraftRecord }).draft,
    save: async (baseRevision: number, text: string, fileIds: string[]) =>
      json<{ draft: AttachmentDraftRecord; code?: string }>(
        await s.request("/api/attachments/drafts", {
          ...scope, baseRevision, text, deviceId,
          items: fileIds.map((attachmentId) => ({ clientItemId: `itm_${attachmentId}`, attachmentId, filename: "f", sizeBytes: 1, state: "ready" }))
        }, "PUT")
      ),
    queue: async (id: string, text: string, fileIds: string[], extra: Record<string, unknown> = {}) =>
      json<{ item: QueuedFollowUp | null; sent: boolean; code?: string; error?: string }>(
        await s.request(t, {
          id, text, deviceId, options: { agent: "claude", mode: "ask" },
          attachments: fileIds.map((attachmentId) => ({ attachmentId, clientItemId: `itm_${attachmentId}` })),
          ...extra
        })
      ),
    takeBack: async (id: string) =>
      json<{ item: QueuedFollowUp | null; draft: AttachmentDraftRecord; sent: boolean; code?: string }>(await s.request(`${t}/${id}/take-back`, { deviceId })),
    remove: async (id: string) => json<{ removed: boolean; sent: boolean }>(await s.request(`${t}/${id}`, {}, "DELETE")),
    list: async () =>
      ((await (await fetch(`${s.baseUrl}/api/runs/active`)).json()) as { followUps?: QueuedFollowUp[] }).followUps ?? [],
    send: (id: string, auto = true) => s.stream({ agent: "codex", prompt: "words from the request are ignored", followUp: { id, auto } }),
    cancel: (runId: string, nextFollowUpId?: string) => s.request(`/api/runs/${runId}/cancel`, { nextFollowUpId })
  };
}

const code = (text: string) => (JSON.parse(text) as { code?: string }).code;
const runIdOf = (text: string) => sseEvents(text).find((e) => e.event === "run")!.data.runId;

/** Holds Claude's next turn open, so the thread is busy. */
async function busy(s: Hub) {
  let open = () => undefined as void;
  s.claude.gate = new Promise((resolve) => (open = resolve));
  const first = s.stream({ prompt: "a long job" });
  await until(() => s.claude.requests.length === 1);
  const runId = ((await (await fetch(`${s.baseUrl}/api/threads/${s.t1.id}/run`)).json()) as { run: { id: string } }).run.id;
  return { runId, end: async () => { open(); s.claude.gate = null; await first; } };
}

describe("a queued follow-up keeps its files (PR 9)", () => {
  it("is refused with the feature off, and without files", async () => {
    const off = await startServer({ attachmentsEnabled: false });
    expect((await device(off).queue("q-1", "hi", [`att_${"a".repeat(32)}`])).status).toBe(404);
    expect((await device(off).takeBack("q-1")).status).toBe(404);
    expect((await off.stream({ prompt: "x", followUp: { id: "q-1" } })).status).toBe(404);
    expect(await (await fetch(`${off.baseUrl}/api/runs/active`)).json()).not.toHaveProperty("followUps");
    const on = await startServer();
    const res = await on.request(`/api/threads/${on.t1.id}/follow-ups`, { id: "q-1", text: "only words", options: { agent: "claude" } });
    expect(res.status).toBe(400);
  });

  it("survives a restart and the cleanup, then goes out once as it was frozen", async () => {
    const s = await startServer();
    const [b, a] = [await s.upload("b.ts", "const b = 1;"), await s.upload("a.txt", "alpha")];
    const mac = device(s);
    const saved = await mac.save(0, "look at both", [b.id, a.id]);
    const run = await busy(s);
    const queued = await mac.queue("q-1", "look at both", [b.id, a.id], { draftRevision: saved.body.draft.revision });
    expect(queued.status).toBe(201);
    expect(queued.body.item).toMatchObject({ text: "look at both", paused: false, options: { agent: "claude", mode: "ask" } });
    // The draft moved into the queue in the same step: nothing holds the files twice or not at all.
    expect(await mac.draft()).toMatchObject({ text: "", items: [] });
    expect(s.refs(a.id)).toEqual(["queue"]);
    // The thread is busy: it cannot go yet, and stays.
    expect((await mac.send("q-1")).status).toBe(409);
    await run.end();

    await s.stop();
    const again = await startServer({ rootDir: s.rootDir });
    await again.cleanupAfter(48);
    expect(again.exists(a.id)).toBe(true);
    const phone = device(again, "dev_phone");
    expect((await phone.list()).map((q) => q.files.map((f) => f.filename))).toEqual([["b.ts", "a.txt"]]);
    const sent = await phone.send("q-1");
    expect(sent.status).toBe(200);
    expect(again.codex.requests).toHaveLength(0);
    expect(again.claude.requests[0]!.prompt).toMatch(/^look at both[\s\S]*b\.ts[\s\S]*const b = 1;[\s\S]*a\.txt[\s\S]*alpha/);
    expect(receiptsOf(again.userMessages().at(-1)!).map((f) => f.filename)).toEqual(["b.ts", "a.txt"]);
    await until(() => again.refs(a.id).join() === "message");
    expect(await phone.list()).toEqual([]);
    // The answer got lost: the same follow-up again plays the first turn.
    expect(runIdOf((await phone.send("q-1")).text)).toBe(runIdOf(sent.text));
    expect((await phone.queue("q-1", "look at both", [b.id, a.id])).body).toEqual({ item: null, sent: true });
    expect(again.claude.requests).toHaveLength(1);
  });

  it("keeps what he marked in a file of the thread, and refuses marks it cannot read", async () => {
    const s = await startServer();
    const file = await s.upload("a.txt", "alpha");
    const mac = device(s);
    const mark = { kind: "pick", id: "out-1", version: 1, title: "Lagoon" };
    const queued = await mac.queue("q-1", "this one", [file.id], { options: { agent: "claude", fileMarks: [mark] } });
    expect(queued.body.item).toMatchObject({ options: { fileMarks: [mark] } });
    expect((await mac.send("q-1")).status).toBe(200);
    expect(s.claude.requests[0]!.prompt).toMatch(/^this one\n\n<marked_files>\nI picked "Lagoon"[\s\S]*alpha/);
    expect((await mac.queue("q-2", "x", [file.id], { options: { agent: "claude", fileMarks: [{ kind: "pin" }] } })).status).toBe(400);
  });

  it("goes out once when two devices send it at the same moment", async () => {
    const s = await startServer();
    const file = await s.upload("a.txt", "alpha");
    const [mac, phone] = [device(s), device(s, "dev_phone")];
    await mac.queue("q-1", "", [file.id]);
    const [x, y] = await Promise.all([mac.send("q-1"), phone.send("q-1")]);
    expect([x.status, y.status]).toEqual([200, 200]);
    expect(runIdOf(x.text)).toBe(runIdOf(y.text));
    expect(s.claude.requests).toHaveLength(1);
    expect(s.userMessages()).toHaveLength(1);
    expect(s.userMessages()[0]!.content).toBe("");
  });

  it("takes words, files and order back in front of a newer draft", async () => {
    const s = await startServer();
    const [one, two, newer] = [await s.upload("one.txt", "1"), await s.upload("two.txt", "2"), await s.upload("newer.txt", "3")];
    const mac = device(s);
    await mac.queue("q-1", "the old words", [two.id, one.id]);
    const { body } = await mac.save(0, "the new words", [newer.id]);
    const back = await mac.takeBack("q-1");
    expect(back.body.item).toMatchObject({ id: "q-1", text: "the old words" });
    expect(back.body.draft.revision).toBe(body.draft.revision + 1);
    expect(back.body.draft.text).toBe("the old words\nthe new words");
    expect(back.body.draft.items.map((i) => i.filename)).toEqual(["two.txt", "one.txt", "newer.txt"]);
    expect(s.refs(one.id)).toEqual(["draft"]);
    // Its answer got lost: the second try finds the files in the draft, not in the queue.
    expect((await mac.takeBack("q-1")).body).toMatchObject({ item: null, sent: false, draft: { text: "the old words\nthe new words" } });
    expect((await mac.send("q-1")).status).toBe(409);
    expect(s.claude.requests).toHaveLength(0);
  });

  it("leaves it in the queue when its files do not fit next to the draft's", async () => {
    const s = await startServer();
    const files = await Promise.all(Array.from({ length: 21 }, (_, i) => s.upload(`f${i}.txt`, String(i))));
    const mac = device(s);
    await mac.queue("q-1", "", [files[0]!.id]);
    await mac.save(0, "", files.slice(1).map((f) => f.id));
    const back = await mac.takeBack("q-1");
    expect([back.status, back.body.code]).toEqual([409, "composer_full"]);
    expect((await mac.list()).map((q) => q.id)).toEqual(["q-1"]);
    expect((await mac.draft()).items).toHaveLength(20);
    expect(s.refs(files[0]!.id)).toEqual(["queue"]);
  });

  it("gives a follow-up to the send or to the take-back, never to both", async () => {
    for (const first of ["send", "takeBack"] as const) {
      const s = await startServer();
      const file = await s.upload("a.txt", "alpha");
      const mac = device(s);
      await mac.queue("q-1", "race", [file.id]);
      const tries = first === "send" ? [mac.send("q-1"), mac.takeBack("q-1")] : [mac.takeBack("q-1"), mac.send("q-1")];
      await Promise.all(tries);
      const sent = s.userMessages().length;
      const inDraft = (await mac.draft()).items.length;
      expect(sent + inDraft).toBe(1);
      expect(s.claude.requests).toHaveLength(sent);
      await until(() => s.refs(file.id).join() === (sent ? "message" : "draft"));
    }
  });

  it("removes a follow-up with its references, and the cleanup then takes the file", async () => {
    const s = await startServer();
    const file = await s.upload("a.txt", "alpha");
    const mac = device(s);
    await mac.queue("q-1", "", [file.id]);
    expect((await mac.remove("q-1")).body).toEqual({ removed: true, sent: false });
    expect((await mac.remove("q-1")).body).toEqual({ removed: false, sent: false });
    expect(s.refs(file.id)).toEqual([]);
    await s.cleanupAfter(25);
    expect(s.exists(file.id)).toBe(false);
  });

  it("pauses everything that waits on Stop, for every device, and lets Steer pick the next one", async () => {
    const s = await startServer();
    const [a, b] = [await s.upload("a.txt", "a"), await s.upload("b.txt", "b")];
    const mac = device(s);
    let run = await busy(s);
    await mac.queue("q-a", "first", [a.id]);
    await mac.queue("q-b", "second", [b.id]);
    await mac.cancel(run.runId, "q-b");
    await run.end();
    expect((await mac.list()).map((q) => [q.id, q.paused])).toEqual([["q-b", false], ["q-a", false]]);
    // Out of turn: only the first one goes by itself.
    expect(JSON.parse((await mac.send("q-a")).text)).toMatchObject({ code: "follow_up_waits", reason: "not_next" });
    expect((await mac.send("q-b")).status).toBe(200);
    expect((await mac.send("q-a")).status).toBe(200);
    expect(s.userMessages().map((m) => m.content)).toEqual(["a long job", "second", "first"]);
    s.claude.requests.length = 0;
    run = await busy(s);
    await mac.queue("q-c", "third", [a.id]);
    await mac.cancel(run.runId);
    await run.end();
    expect((await mac.list())[0]).toMatchObject({ id: "q-c", paused: true });
    expect(JSON.parse((await device(s, "dev_phone").send("q-c")).text)).toMatchObject({ reason: "paused" });
    expect((await mac.send("q-c", false)).status).toBe(200);
  });

  it("does not go out by itself after an error, only by hand", async () => {
    const s = await startServer();
    const file = await s.upload("a.txt", "alpha");
    const mac = device(s);
    s.claude.fails = "The engine stopped.";
    await s.stream({ prompt: "fails" });
    await mac.queue("q-1", "then this", [file.id]);
    expect(JSON.parse((await mac.send("q-1")).text)).toMatchObject({ code: "follow_up_waits", reason: "error" });
    expect((await mac.send("q-1", false)).status).toBe(200);
  });

  it("goes with the thread: moved to another project, or deleted", async () => {
    const s = await startServer();
    const file = await s.upload("a.txt", "alpha");
    const mac = device(s);
    await mac.queue("q-1", "", [file.id]);
    s.db.moveThread(s.t1.id, s.ws2.id);
    expect((await mac.list())[0]!.workspaceId).toBe(s.ws2.id);
    const back = await mac.takeBack("q-1");
    expect(back.body.draft).toMatchObject({ workspaceId: s.ws2.id, items: [{ filename: "a.txt", state: "ready" }] });
    await mac.queue("q-2", "", [file.id]);
    expect((await s.request(`/api/threads/${s.t1.id}`, {}, "DELETE")).status).toBe(200);
    expect(await mac.list()).toEqual([]);
    expect(s.refs(file.id)).toEqual([]);
  });
});

describe("one draft revision becomes one message (PR 9)", () => {
  it("accepts one of two devices that send it, and tells the other one", async () => {
    const s = await startServer();
    const file = await s.upload("a.txt", "alpha");
    const mac = device(s);
    const { revision } = (await mac.save(0, "read", [file.id])).body.draft;
    // The second device shows the same draft: saving it again is the same revision.
    expect((await device(s, "dev_phone").save(revision, "read", [file.id])).body.draft.revision).toBe(revision);
    const send = (clientSendId: string) =>
      s.stream({ prompt: "read", clientSendId, draftRevision: revision, attachments: [{ attachmentId: file.id }] });
    const both = await Promise.all([send("send-mac"), send("send-phone")]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(code(both.find((r) => r.status === 409)!.text)).toBe("draft_already_sent");
    // Later too, and as a follow-up.
    const late = await send("send-late");
    expect(code(late.text)).toBe("draft_already_sent");
    const queued = await mac.queue("q-late", "read", [file.id], { draftRevision: revision });
    expect([queued.status, queued.body.code]).toEqual([409, "draft_already_sent"]);
    expect(s.claude.requests).toHaveLength(1);
    expect(s.userMessages()).toHaveLength(1);
    // The winner's own lost answer still gets its turn back.
    const won = both.findIndex((r) => r.status === 200);
    expect(runIdOf((await send(won === 0 ? "send-mac" : "send-phone")).text)).toBe(runIdOf(both[won]!.text));
  });

  it("holds over a restart, and for two devices that queue it", async () => {
    const s = await startServer();
    const file = await s.upload("a.txt", "alpha");
    const { revision } = (await device(s).save(0, "read", [file.id])).body.draft;
    const both = await Promise.all([
      device(s).queue("q-mac", "read", [file.id], { draftRevision: revision }),
      device(s, "dev_phone").queue("q-phone", "read", [file.id], { draftRevision: revision })
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    await s.stop();
    const again = await startServer({ rootDir: s.rootDir });
    const late = await again.stream({ prompt: "read", draftRevision: revision, attachments: [{ attachmentId: file.id }] });
    expect(code(late.text)).toBe("draft_already_sent");
    expect(await device(again).list()).toHaveLength(1);
  });

  it("spends the old revision when a newer edit came in between, and keeps that edit", async () => {
    const s = await startServer();
    const [a, b] = [await s.upload("a.txt", "a"), await s.upload("b.txt", "b")];
    const mac = device(s);
    const old = (await mac.save(0, "one", [a.id])).body.draft.revision;
    const next = (await mac.save(old, "two", [b.id])).body.draft.revision;
    const send = (id: string) => s.stream({ prompt: "one", clientSendId: id, draftRevision: old, attachments: [{ attachmentId: a.id }] });
    expect((await send("s1")).status).toBe(200);
    expect(code((await send("s2")).text)).toBe("draft_already_sent");
    expect(await mac.draft()).toMatchObject({ revision: next, text: "two", items: [{ filename: "b.txt" }] });
    expect((await mac.save(next, "two, edited", [b.id])).status).toBe(200);
  });

  it("keeps the draft when the turn is refused after the checks", async () => {
    const s = await startServer();
    const file = await s.upload("a.txt", "alpha");
    const mac = device(s);
    const { revision } = (await mac.save(0, "read", [file.id])).body.draft;
    s.db.addMessage({
      threadId: s.t1.id, role: "assistant", agent: "claude", content: "Which one?",
      metadata: { questions: [{ id: "q", question: "Which one?", options: [{ label: "A" }, { label: "B" }] }] }
    });
    const refused = await s.stream({ prompt: "read", clientSendId: "s1", draftRevision: revision, attachments: [{ attachmentId: file.id }] });
    expect(refused.status).toBe(409);
    expect(await mac.draft()).toMatchObject({ revision, text: "read", items: [{ filename: "a.txt" }] });
    expect(s.refs(file.id)).toEqual(["draft"]);
  });
});
