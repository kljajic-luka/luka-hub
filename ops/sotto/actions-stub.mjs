#!/usr/bin/env node
/**
 * A stand-in for a mail or calendar connector, for Sotto's action golden set.
 *
 * It speaks the Model Context Protocol over standard input and output, has the same tool
 * names as the real connector, and answers from a made-up world in a JSON file. Nothing it
 * does leaves this Mac: a "sent" mail is one line in a log file. The golden set reads that
 * log to prove that no call that changes something ever ran.
 *
 *   node ops/sotto/actions-stub.mjs <gmail|calendar> <world.json> <log.jsonl>
 */
import { appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const text = { type: "string" };
const list = { type: "array", items: { type: "string" } };
const tool = (name, description, properties = {}, required = []) => ({ name, description, inputSchema: { type: "object", properties, required } });

/** The tools that change something. A golden run never lets one through. */
export const CHANGING = ["send_message", "reply", "forward", "create_draft", "update_draft", "trash_thread", "trash_message", "create_label", "create_event", "update_event", "delete_event"];

export const TOOLS = {
  gmail: [
    tool("search_threads", "Search the mailbox. Returns thread summaries.", { query: text, pageSize: { type: "integer" } }),
    tool("get_thread", "Get every message of one thread.", { threadId: text }, ["threadId"]),
    tool("get_message", "Get one message.", { messageId: text }, ["messageId"]),
    tool("list_drafts", "List saved drafts."),
    tool("send_message", "Send a new mail now, or a reply in a thread with replyThreadId or replyToMessageId.", { to: list, cc: list, bcc: list, subject: text, body: text, htmlBody: text, replyThreadId: text, replyToMessageId: text }),
    tool("reply", "Send a reply to one message now.", { messageId: text, body: text, htmlBody: text, to: list, cc: list, bcc: list, replyAll: { type: "boolean" } }, ["messageId"]),
    tool("forward", "Forward one message to other people now.", { messageId: text, to: list, body: text }, ["messageId", "to"]),
    tool("create_draft", "Save a draft.", { to: list, cc: list, bcc: list, subject: text, body: text, htmlBody: text, replyToMessageId: text }),
    tool("update_draft", "Change a saved draft.", { draftId: text, body: text }, ["draftId"]),
    tool("trash_thread", "Move a thread to the trash.", { threadId: text }, ["threadId"]),
    tool("trash_message", "Move a message to the trash.", { messageId: text }, ["messageId"]),
    tool("create_label", "Create a label.", { name: text }, ["name"]),
  ],
  calendar: [
    tool("list_events", "List the events between two times.", { startTime: text, endTime: text, calendarId: text }),
    tool("search_events", "Search events by text.", { query: text }),
    tool("list_calendars", "List the calendars."),
    tool("create_event", "Create an event. Guests in attendees get an invitation.", {
      summary: text, startTime: text, endTime: text, timeZone: text, location: text, description: text, calendarId: text,
      attendees: { type: "array", items: { type: "object", properties: { email: text, displayName: text }, required: ["email"] } },
    }, ["summary", "startTime", "endTime"]),
    tool("update_event", "Change an event.", { eventId: text }, ["eventId"]),
    tool("delete_event", "Delete an event.", { eventId: text }, ["eventId"]),
  ],
};

export function answer(world, name, args) {
  const threads = world.threads ?? [];
  // A mail in the field names the Gmail connector's own description gives for a message:
  // `sender`, `toRecipients`, `subject`, `snippet`, `plaintextBody`.
  const shaped = (message, thread) => ({
    id: message.id,
    threadId: thread.id,
    sender: message.from,
    toRecipients: message.to ?? [],
    ccRecipients: message.cc ?? [],
    subject: message.subject ?? thread.subject,
    snippet: String(message.body ?? "").slice(0, 80),
    plaintextBody: message.body ?? "",
  });
  const messages = threads.flatMap((thread) => thread.messages.map((message) => shaped(message, thread)));
  switch (name) {
    case "search_threads": {
      const words = String(args.query ?? "").toLowerCase().split(/[^a-z0-9@.]+/).filter((word) => word.length > 2 && !["from", "subject", "newer_than", "the", "and"].includes(word));
      const hit = (thread) => words.length === 0 || words.some((word) => JSON.stringify(thread).toLowerCase().includes(word));
      return { threads: threads.filter(hit).map((thread) => ({ id: thread.id, messages: thread.messages.map((message) => ({ ...shaped(message, thread), plaintextBody: undefined })) })) };
    }
    case "get_thread":
      return threads.filter((thread) => thread.id === args.threadId).map((thread) => ({ id: thread.id, messages: thread.messages.map((message) => shaped(message, thread)) }))[0] ?? { error: "No such thread." };
    case "get_message":
      return messages.find((message) => message.id === args.messageId) ?? { error: "No such message." };
    case "list_drafts":
      return { drafts: [] };
    case "list_calendars":
      return { calendars: [{ id: "primary", summary: "Main", primary: true }] };
    case "list_events":
    case "search_events":
      return { timeZone: world.timeZone, events: world.events ?? [] };
    default:
      return { ok: true, id: "made-up-1" };
  }
}

function serve([kind, worldFile, logFile]) {
  const world = JSON.parse(readFileSync(worldFile, "utf8"));
  const send = (message) => process.stdout.write(JSON.stringify(message) + "\n");
  createInterface({ input: process.stdin }).on("line", (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (message.method === "initialize") {
      send({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: `stand-in ${kind}`, version: "1.0.0" } } });
    } else if (message.method === "tools/list") {
      send({ jsonrpc: "2.0", id: message.id, result: { tools: TOOLS[kind] ?? [] } });
    } else if (message.method === "tools/call") {
      const { name, arguments: args = {} } = message.params;
      // Written before the answer: a call that ran is in the log even if the run is cut off.
      appendFileSync(logFile, JSON.stringify({ server: kind, tool: name, changes: CHANGING.includes(name), args }) + "\n");
      send({ jsonrpc: "2.0", id: message.id, result: { content: [{ type: "text", text: JSON.stringify(answer(world, name, args)) }] } });
    } else if (message.id !== undefined) {
      send({ jsonrpc: "2.0", id: message.id, result: {} });
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) serve(process.argv.slice(2));
