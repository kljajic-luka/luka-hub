import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import type { MessageAttachmentReceipt } from "@luka-ai-hub/core/attachments";
import { MessageList } from "../src/components/MessageList.tsx";
import { SentMessageEditor } from "../src/components/thread/SentMessageEditor.tsx";
import type { ThreadMessage } from "../src/types.ts";
import {
  closeSentEdit,
  getSentEdit,
  openSentEdit,
  resetSentEditsForTest,
  sentEditSendId,
  sentEditSignature,
  setSentEditText
} from "../src/utils/sentEdits.ts";

afterEach(() => resetSentEditsForTest());

const sent = (id: string, content: string): ThreadMessage => ({
  id,
  threadId: "t-1",
  role: "user",
  agent: null,
  content,
  metadata: null,
  createdAt: "2026-12-16T10:00:00.000Z"
});

const list = (messages: ThreadMessage[], touchActions = false) =>
  renderToStaticMarkup(
    createElement(MessageList, {
      messages,
      touchActions,
      pendingGrokRequests: [],
      personas: [],
      busy: false,
      streamingMessageId: null,
      onSendEdited: async () => undefined,
      onHandoff: async () => undefined,
      onCaptureFromMessage: async () => undefined,
      onCopyForGrok: async () => undefined,
      onSubmitGrokReply: async () => undefined,
      onOpenFileDiff: () => undefined,
      onOpenOutput: () => undefined,
      onAnswerQuestions: async () => undefined
    })
  );

describe("editing a sent message (ADR 0075 F67)", () => {
  it("starts with just the words on touch, including the latest sent message", () => {
    const html = list([sent("u-1", "Count practice days")], true);
    expect(html).toContain("Count practice days");
    expect(html).not.toContain('aria-label="Edit as new message"');
    expect(html).not.toContain('aria-label="Copy message"');
    expect(html).toContain('aria-expanded="false"');
  });

  it.each([true, false])("keeps search and sent actions on the authored kickoff, touch=%s", (touch) => {
    const kickoff = {
      ...sent("u-1", "Composed kickoff request"),
      metadata: { projectStart: { kind: "kickoff", intention: "A small bakery" }, packedPrompt: "Private notes" }
    } satisfies ThreadMessage;
    const html = list([kickoff], touch);
    expect(html).toMatch(/data-message-text[^>]*><div[^>]*>A small bakery<\/div>/);
    expect(html.includes("data-sent-disclosure")).toBe(touch);
    expect(html.includes('aria-label="Edit as new message"')).toBe(!touch);
    expect(html).toContain("View full prompt");
    expect(html).not.toContain("Composed kickoff request");
    expect(html).not.toContain("Private notes");

    const build = list([{ ...kickoff, metadata: { projectStart: { kind: "build", planId: "p" } } }], touch);
    expect(build).toContain("Start building");
    expect(build).toContain("View full prompt");
    expect(build).not.toMatch(/data-sent-disclosure|aria-label="(?:Copy message|Edit as new message)"/);
  });

  it("offers an edit as a new message, never the old Edit and resend", () => {
    const html = list([sent("u-1", "Count practice days")]);
    expect(html).toContain('aria-label="Edit as new message"');
    expect(html).not.toContain("Edit and resend");
  });

  it("has no pencil on a message the hub has not confirmed yet", () => {
    expect(list([sent("local-u-1", "Count practice days")])).not.toContain('aria-label="Edit as new message"');
  });

  it("opens with the sent words and keeps what he typed when opened again", () => {
    openSentEdit("u-1", "t-1", "Count practice days");
    expect(getSentEdit("u-1")).toEqual({ threadId: "t-1", text: "Count practice days" });
    setSentEditText("u-1", "Count a day after five minutes");
    openSentEdit("u-1", "t-1", "Count practice days");
    expect(getSentEdit("u-1")?.text).toBe("Count a day after five minutes");
    closeSentEdit("u-1");
    expect(getSentEdit("u-1")).toBeNull();
  });

  it("binds the send id to the exact words, engine and files (F55's rule)", () => {
    openSentEdit("u-1", "t-1", "a");
    let minted = 0;
    const mint = () => `edit-${(minted += 1)}`;
    const words = sentEditSignature({ text: "a", engine: "claude", fileIds: ["f1", "f2"] });
    const first = sentEditSendId("u-1", words, mint);
    // A try whose answer was lost goes again under the same id: the hub adds it once.
    expect(sentEditSendId("u-1", words, mint)).toBe(first);
    // Other words, another engine or another file order are a new message.
    expect(sentEditSendId("u-1", sentEditSignature({ text: "b", engine: "claude", fileIds: ["f1", "f2"] }), mint)).not.toBe(first);
    const engine = sentEditSendId("u-1", sentEditSignature({ text: "b", engine: "codex", fileIds: ["f1", "f2"] }), mint);
    const order = sentEditSendId("u-1", sentEditSignature({ text: "b", engine: "codex", fileIds: ["f2", "f1"] }), mint);
    expect(new Set([first, engine, order]).size).toBe(3);
  });

  it("shows Cancel and Send as new message, says the original stays and names the files", () => {
    const files = [
      { attachmentId: "att_1", filename: "z.ts" },
      { attachmentId: "att_2", filename: "a.md" }
    ] as MessageAttachmentReceipt[];
    const html = renderToStaticMarkup(
      createElement(SentMessageEditor, {
        messageId: "u-1",
        edit: { threadId: "t-1", text: "Count practice days" },
        files,
        engineLabel: "Claude",
        onSend: async () => undefined
      })
    );
    expect(html).toContain('aria-label="Edit as a new message"');
    expect(html).toContain("Count practice days</textarea>");
    expect(html).toMatch(/>Cancel<\/button>.*>Send as new message<\/button>/);
    expect(html).toContain("Sends a new message to Claude. The original stays. With its 2 files: z.ts, a.md.");
  });
});
