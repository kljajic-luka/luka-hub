#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { runHook } from "./hookIo.mjs";

/**
 * Stop hook (ADR 0072, from the lessons of 2026-12-11 and 2026-12-12): a closing message that
 * ends with a typed question goes back to the agent, which asks it with the question tool.
 * Luka can miss a typed question, because nothing marks it as waiting on him (AGENTS.md rule 5).
 *
 * Looks at the last three prose lines of the reply (code, tables, headings and quotes left out).
 * Lets the reply through on the second stop, so a false alarm costs one short turn at most.
 */

const TAIL_LINES = 3;

/** True for the parts of a transcript line that a person typed (not tool results or reminders). */
function isPrompt(entry) {
  if (entry.type !== "user" || entry.isMeta || entry.isSidechain) return false;
  const content = entry.message?.content;
  if (typeof content === "string") return true;
  return Array.isArray(content) && content.some((b) => b.type === "text") && !content.some((b) => b.type === "tool_result");
}

/** The text of the agent's last reply: the last text it wrote after the person's last prompt. */
export function lastReplyText(lines) {
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    let entry;
    try {
      entry = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    if (isPrompt(entry)) return "";
    if (entry.type !== "assistant" || entry.isSidechain || !Array.isArray(entry.message?.content)) continue;
    const text = entry.message.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
    if (text.trim()) return text;
  }
  return "";
}

/** The typed question the reply ends with, or null. */
export function trailingQuestion(text) {
  const prose = text
    .replace(/^\s*(`{3,}|~{3,})[\s\S]*?^\s*\1\s*$/gm, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^(?:[|#>]|<!--)/.test(l));
  const tail = prose.slice(-TAIL_LINES);
  return tail.find((l) => /\?\s*$/.test(l.replace(/[*_`)"'\]”\s]+$/u, ""))) ?? null;
}

export function decideStop(event, readText = (file) => fs.readFileSync(file, "utf8")) {
  if (event.stop_hook_active) return null;
  const text =
    typeof event.last_assistant_message === "string"
      ? event.last_assistant_message
      : event.transcript_path
        ? lastReplyText(readText(event.transcript_path).split("\n"))
        : "";
  const question = trailingQuestion(text);
  if (!question) return null;
  return {
    decision: "block",
    reason: [
      `Your closing message ends with a typed question: "${question.slice(0, 160)}".`,
      "Luka can miss it, because nothing marks it as waiting on him.",
      "Ask it with the question tool instead (AskUserQuestion; in a hub thread, a hub-questions card), with clickable options and the recommended one first.",
      "Then end without the typed question (AGENTS.md rule 5, ADR 0072). If the line is not a question for Luka, say it as a statement."
    ].join(" ")
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) runHook((event) => decideStop(event));
