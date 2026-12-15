import { execFileSync } from "node:child_process";
import type { MessageFileRequest } from "@luka-ai-hub/core";
import { describe, expect, it } from "vitest";
import { BRIEF_TOKEN_LIMIT, DELTA_TOKEN_LIMIT, estimateHandoffTokens, SENT_FILES_HEADER, SENT_FILES_TOKEN_CAP } from "../src/handoff/render.js";
import { startServer } from "./helpers/attachmentHub.js";

/** ADR 0064 decision 15: earlier files follow the thread to the next engine as a list, never as contents. */
const HANDOFF = "=== COMPACTED SESSION HANDOFF ===";
const fileText = (marker: string) => `${Array.from({ length: 30 }, (_, i) => `line ${i + 1} of the ${marker} notes`).join("\n")}\n`;

async function hub() {
  const s = await startServer();
  // A repo, so a return to a saved session can resume it.
  const git = (...args: string[]) => execFileSync("git", ["-C", s.repo1, ...args], { encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "base");
  s.claude.session = "claude-1";
  s.codex.session = "codex-1";
  s.antigravity.session = "agy-1";
  const last = (agent: "claude" | "codex" | "antigravity") => s[agent].requests.at(-1)!;
  const turn = async (agent: "claude" | "codex" | "antigravity", body: Record<string, unknown> = {}) => {
    const { status } = await s.stream({ agent, prompt: "go on", ...body });
    expect(status).toBe(200);
    return last(agent);
  };
  /** The brief part of a turn's context: what follows the stable bundle. */
  const brief = (context: string | undefined) => {
    const at = context?.indexOf(HANDOFF) ?? -1;
    return at < 0 ? "" : context!.slice(at + HANDOFF.length);
  };
  return { s, turn, brief };
}

describe("agent continuity for sent files (PR 16)", () => {
  it("Claude → Codex → Antigravity → Claude: a list once per handoff, never the contents again", async () => {
    const { s, turn, brief } = await hub();
    const notes = await s.upload("notes.md", fileText("ALPHA"));
    const first = await turn("claude", { prompt: "read this", attachments: [{ attachmentId: notes.id }] });
    expect(first.prompt).toContain("line 30 of the ALPHA notes");

    const codex = await turn("codex");
    expect(codex.prompt).toBe("go on");
    expect(codex.images ?? []).toHaveLength(0);
    expect(codex.context).not.toContain("ALPHA notes");
    const toCodex = brief(codex.context);
    expect(toCodex).toContain(SENT_FILES_HEADER);
    expect(toCodex).toMatch(new RegExp(`- ${notes.id} "notes\\.md" \\(text, \\d+ B\\), Claude got: Text sent`));
    expect(estimateHandoffTokens(toCodex)).toBeLessThanOrEqual(BRIEF_TOKEN_LIMIT);
    // The list sits after the stable bundle, inside the handoff part.
    expect(codex.context!.indexOf(SENT_FILES_HEADER)).toBeGreaterThan(codex.context!.indexOf(HANDOFF));

    // The same engine again: no seam, so the list is not repeated.
    const again = await turn("codex");
    expect(again.context ?? "").not.toContain(SENT_FILES_HEADER);
    expect(again.conversationId).toBe("codex-1");

    const agy = await turn("antigravity");
    expect(agy.prompt).toBe("go on");
    expect(agy.images ?? []).toHaveLength(0);
    expect(brief(agy.context)).toContain(`- ${notes.id} "notes.md"`);
    expect(agy.context).not.toContain("ALPHA notes");

    // Claude saw the file itself and nothing new was sent since: its delta names no file.
    const back = await turn("claude");
    expect(back.conversationId).toBe("claude-1");
    expect(back.images ?? []).toHaveLength(0);
    const delta = brief(back.context);
    expect(delta).toContain("INVALIDATED FILES");
    expect(delta).not.toContain(SENT_FILES_HEADER);
    expect(estimateHandoffTokens(delta)).toBeLessThanOrEqual(DELTA_TOKEN_LIMIT);
    expect(s.claude.requests).toHaveLength(2);
  });

  it("a warm return names only the files sent since that engine last spoke", async () => {
    const { s, turn, brief } = await hub();
    const a = await s.upload("a.md", fileText("A"));
    const b = await s.upload("b.md", fileText("B"));
    await turn("claude", { attachments: [{ attachmentId: a.id }] });
    await turn("codex", { attachments: [{ attachmentId: b.id }] });
    const back = await turn("claude");
    expect(back.conversationId).toBe("claude-1");
    const delta = brief(back.context);
    expect(delta).toContain(`- ${b.id} "b.md"`);
    expect(delta).toContain("Codex got: Text sent");
    expect(delta).not.toContain(a.id);
    expect(back.context).not.toContain("of the B notes");
  });

  it("marks files that were held, blocked or deleted after Send, without their contents", async () => {
    const { s, turn, brief } = await hub();
    const files = await Promise.all(["ok", "held", "blocked", "gone"].map((n) => s.upload(`${n}.md`, fileText(n.toUpperCase()))));
    await turn("claude", { attachments: files.map((f) => ({ attachmentId: f.id })) });
    const set = s.raw.prepare(`UPDATE attachment_blobs SET status = ? WHERE id = ?`);
    set.run("quarantined", files[1]!.id);
    set.run("blocked", files[2]!.id);
    set.run("deleted", files[3]!.id);
    const list = brief((await turn("codex")).context);
    expect(list).toMatch(/"ok\.md" \(text, \d+ B\), Claude got: Text sent/);
    expect(list).toMatch(/"held\.md" \(text, \d+ B\), not available: held for safety review/);
    expect(list).toMatch(/"blocked\.md" \(text, \d+ B\), not available: blocked by the safety check/);
    expect(list).toMatch(/"gone\.md" \(text, \d+ B\), not available: deleted/);
    for (const marker of ["OK", "HELD", "BLOCKED", "GONE"]) expect(s.codex.requests.at(-1)!.context).not.toContain(`of the ${marker} notes`);
  });

  it("keeps the list to its share of the brief and points at the rest", async () => {
    const { s, turn, brief } = await hub();
    const files = [];
    for (let i = 0; i < 20; i += 1) files.push(await s.upload(`report-${String(i).padStart(2, "0")}.md`, fileText(`R${i}`)));
    await turn("claude", { attachments: files.map((f) => ({ attachmentId: f.id })) });
    const list = brief((await turn("codex")).context);
    const section = list.slice(list.indexOf(SENT_FILES_HEADER)).split("\n\n")[0]!;
    expect(estimateHandoffTokens(section)).toBeLessThanOrEqual(SENT_FILES_TOKEN_CAP + estimateHandoffTokens(SENT_FILES_HEADER) + 1);
    expect(section).toMatch(/- \d+ earlier files are listed in .*turns\/handoff_\d{4}\.md/);
    // The newest are the ones listed.
    expect(section).toContain('"report-19.md"');
    expect(section).not.toContain('"report-00.md"');
  });

  it("an engine asks for an earlier file by id; the hub keeps only this thread's sendable files", async () => {
    const { s, turn } = await hub();
    const notes = await s.upload("notes.md", fileText("ALPHA"));
    const later = await s.upload("later.md", fileText("LATER"));
    const other = await s.upload("other.md", "other thread", { threadId: s.t2.id });
    await turn("claude", { attachments: [{ attachmentId: notes.id }, { attachmentId: later.id }] });
    s.raw.prepare(`UPDATE attachment_blobs SET status = 'blocked' WHERE id = ?`).run(later.id);
    s.codex.replies.push([
      "I need the notes again.",
      "```hub-files",
      JSON.stringify({ read: [{ id: notes.id }, { id: later.id }, { id: other.id }, { id: "notes.md" }] }),
      "```"
    ].join("\n"));
    await turn("codex");
    const reply = s.db.listMessages(s.t1.id).at(-1)!;
    expect(reply.content).toBe("I need the notes again.");
    const request = reply.metadata?.fileRequest as MessageFileRequest;
    expect(request.files.map((f) => f.attachmentId)).toEqual([notes.id]);
    expect(request.refused).toBe(3);
    // Asking reads nothing: no turn ran and no file went anywhere.
    expect(s.codex.requests).toHaveLength(1);
    expect(s.claude.requests).toHaveLength(1);

    // Luka adds it and sends: the file goes again, checked like any other.
    const resent = await turn("codex", { attachments: [{ attachmentId: notes.id }] });
    expect(resent.prompt).toContain("line 30 of the ALPHA notes");
    const blocked = await s.stream({ agent: "codex", prompt: "and this", attachments: [{ attachmentId: later.id }] });
    expect(blocked.status).toBe(403);
  });

  it("compaction carries the list, not the files", async () => {
    const { s, turn, brief } = await hub();
    const notes = await s.upload("notes.md", fileText("ALPHA"));
    await turn("claude", { attachments: [{ attachmentId: notes.id }] });
    const compacted = await s.request(`/api/threads/${s.t1.id}/compact`, { agent: "claude" });
    expect(compacted.status).toBe(200);
    const { summary } = (await compacted.json()) as { summary: string };
    expect(summary).toContain(`- ${notes.id} "notes.md"`);
    expect(summary).not.toContain("ALPHA notes");
    expect(estimateHandoffTokens(summary)).toBeLessThanOrEqual(BRIEF_TOKEN_LIMIT);
    const next = await turn("claude");
    expect(next.conversationId).toBeUndefined();
    expect(next.images ?? []).toHaveLength(0);
    expect(brief(next.context)).toContain(`- ${notes.id} "notes.md"`);
    expect(next.context).not.toContain("ALPHA notes");
  });

  it.each(["critique", "unstick"] as const)("%s carries the list too", async (intent) => {
    const { s, turn, brief } = await hub();
    const notes = await s.upload("notes.md", fileText("ALPHA"));
    if (intent === "unstick") s.claude.fails = "Tests failed: exit 1";
    await s.stream({ agent: "claude", prompt: "read this", attachments: [{ attachmentId: notes.id }] });
    const next = await turn("codex", { handoffIntent: intent });
    const seam = brief(next.context);
    expect(seam).toContain(intent === "critique" ? "Independent audit" : "Last turn failure");
    expect(seam).toContain(`- ${notes.id} "notes.md"`);
    expect(next.context).not.toContain("ALPHA notes");
    expect(next.images ?? []).toHaveLength(0);
  });

  it("a refused resume (another Google account) falls back to a brief with the list, never the files", async () => {
    const { s, turn } = await hub();
    const notes = await s.upload("notes.md", fileText("ALPHA"));
    await turn("antigravity", { attachments: [{ attachmentId: notes.id }] });
    const resumed = await turn("antigravity");
    expect(resumed.conversationId).toBe("agy-1");
    expect(resumed.context ?? "").not.toContain(SENT_FILES_HEADER);
    expect(resumed.resumeFallbackContext).toContain(`- ${notes.id} "notes.md"`);
    expect(resumed.resumeFallbackContext).not.toContain("ALPHA notes");
  });

  it("with the feature off, a hub-files block is left as it is", async () => {
    const s = await startServer({ attachmentsEnabled: false });
    const block = "```hub-files\n{\"read\": [\"att_x\"]}\n```";
    s.claude.replies.push(`Here.\n${block}`);
    await s.stream({ prompt: "hi" });
    const reply = s.db.listMessages(s.t1.id).at(-1)!;
    expect(reply.content).toContain(block);
    expect(reply.metadata?.fileRequest).toBeUndefined();
  });
});
