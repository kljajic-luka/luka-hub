import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReplyPanel } from "../src/components/questions/ReplyPanel.tsx";
import type { InteractiveQuestion, ThreadMessage, ThreadRecord } from "../src/types.ts";
import { AnswerNotStored, AnswerUnconfirmed, NOT_STORED, replyArrival, replyPanelNote, sendAnswerOnce, type ReplyCheck } from "../src/utils/replyArrival.ts";

const questions: InteractiveQuestion[] = [
  { id: "q4", question: "Load-in time?", options: [{ label: "Five", recommended: true }, { label: "Six" }] }
];
const ask = { id: "a1", threadId: "t1", role: "assistant", content: "", metadata: { questions } } as ThreadMessage;
/** The thread as the hub holds it once an answer with `sendId` (or none) was stored. */
const answered = (sendId?: string): ThreadMessage[] => [
  { ...ask, metadata: { questions, questionAnswers: { q4: "Six" } } } as ThreadMessage,
  { id: "u1", threadId: "t1", role: "user", content: "Six", metadata: { questionReplyTo: "a1", ...(sendId ? { clientSendId: sendId } : {}) } } as ThreadMessage,
  { id: "a2", threadId: "t1", role: "assistant", content: "Six it is." } as ThreadMessage
];

describe("Reply after a lost acknowledgement (ADR 0079 decision 3)", () => {
  it("calls the stored answer ours only by this panel's send id", () => {
    expect(replyArrival(answered("reply-1"), "a1", "reply-1")).toBe("ours");
    // Another device, another tab, or an answer without an id: answered elsewhere.
    expect(replyArrival(answered("home-9"), "a1", "reply-1")).toBe("elsewhere");
    expect(replyArrival(answered(), "a1", "reply-1")).toBe("elsewhere");
    // The question still waits: nothing arrived, so it can be sent again.
    expect(replyArrival([ask], "a1", "reply-1")).toBe("missing");
  });

  it("says what it is doing while the check fails, never a raw network error", () => {
    const at = (check: ReplyCheck | null, more: Partial<Parameters<typeof replyPanelNote>[0]> = {}) =>
      replyPanelNote({ check, loading: false, loadError: null, arrived: false, ...more });
    expect(at("checking")).toEqual({ text: "Checking whether your answer arrived…", busy: true, retry: false });
    expect(at("failed")).toMatchObject({ retry: true, busy: false });
    expect(at("failed").text).toMatch(/check whether your answer arrived\. It is not sent again\./);
    expect(at("failed").text).not.toMatch(/Failed to fetch|somewhere else/);
    // Checking wins over a page that already reads the thread as answered.
    expect(at("checking", { loading: true }).text).toBe("Checking whether your answer arrived…");
    expect(at(null, { arrived: true }).text).toMatch(/^Your answer arrived/);
    expect(at(null).text).toMatch(/answered somewhere else/);
  });

  it("is an unconfirmed answer only when no refusal came back", () => {
    const lost = new AnswerUnconfirmed("Failed to fetch");
    expect(lost).toBeInstanceOf(Error);
    expect(lost.name).toBe("AnswerUnconfirmed");
  });

  const panel = (check: ReplyCheck | null, messages: ThreadMessage[] = [ask]) =>
    renderToStaticMarkup(createElement(ReplyPanel, {
      thread: { id: "t1", title: "Load-in time", workspaceId: "w1" } as ThreadRecord,
      projectName: "Rhythm",
      messages,
      loading: false,
      loadError: null,
      check,
      onRetryCheck: () => undefined,
      trigger: null,
      dockRight: 0,
      sheet: true,
      onSubmit: async () => true,
      onClose: () => undefined,
      onOpenThread: () => undefined
    }));

  it("holds the card back while it checks: no second Send, Retry once the check fails", () => {
    // The page still has the question as waiting (the read failed), yet nothing can send it again.
    const checking = panel("checking");
    expect(checking).not.toContain("data-option");
    expect(checking).not.toContain("data-submit");
    expect(checking).toContain("Checking whether your answer arrived…");
    expect(checking).not.toContain("data-retry-check");
    const failed = panel("failed");
    expect(failed).not.toContain("data-submit");
    expect(failed).toContain("data-retry-check");
    expect(failed).not.toContain("somewhere else");
  });

  it("shows the card again, with a word, once the thread says nothing arrived", () => {
    const missing = panel("missing");
    expect(missing).toContain("data-submit");
    expect(missing).toContain("did not reach the hub");
    // One calm line, the card's own, as in the thread.
    expect(missing.split(NOT_STORED).length - 1).toBe(1);
    expect(missing).not.toContain('role="alert"');
    expect(panel(null)).not.toContain("did not reach the hub");
  });

  it("says nothing was stored in place of the network error once the thread says it never arrived", async () => {
    const lost = () => Promise.reject(new AnswerUnconfirmed("Failed to fetch"));
    const sent = sendAnswerOnce({ threadId: "t1", from: "reply", send: lost, settle: async () => "missing" });
    // The card shows this error's text: the calm line, never "Failed to fetch".
    await expect(sent).rejects.toBeInstanceOf(AnswerNotStored);
    await expect(sent).rejects.toThrow(NOT_STORED);
    await expect(sent).rejects.not.toThrow(/Failed to fetch/);
  });

  it("sends once with its own id and says where the answer went", async () => {
    const ids: string[] = [];
    const ok = async (id: string) => void ids.push(id);
    expect(await sendAnswerOnce({ threadId: "t1", from: "reply", send: ok })).toBe("sent");
    expect(ids[0]).toMatch(/^reply-/);
    const lost = async (id: string) => {
      ids.push(id);
      throw new AnswerUnconfirmed("Failed to fetch");
    };
    let checked: string | null = null;
    expect(await sendAnswerOnce({ threadId: "t1", from: "reply", send: lost, settle: async (id) => ((checked = id), "ours") })).toBe("ours");
    expect(checked).toBe(ids[1]);
    expect(await sendAnswerOnce({ threadId: "t1", from: "reply", send: lost, settle: async () => "elsewhere" })).toBe("elsewhere");
    expect(await sendAnswerOnce({ threadId: "t1", from: "reply", send: lost, settle: async () => null })).toBeNull();
    // A refusal is the hub's own word and goes as it came; so does a lost one with nothing to check it.
    await expect(sendAnswerOnce({ threadId: "t1", from: "reply", send: () => Promise.reject(new Error("Already answered")), settle: async () => "missing" })).rejects.toThrow("Already answered");
    await expect(sendAnswerOnce({ threadId: "t1", from: "reply", send: lost })).rejects.toBeInstanceOf(AnswerUnconfirmed);
  });
});
