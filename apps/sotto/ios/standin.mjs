#!/usr/bin/env node
/* global console */
/**
 * The hub for the tests in the simulator (`sim.mjs`): its real relay (`registerSottoRoutes`) with
 * a stand-in for Sotto behind it. Every answer is made up and no model is asked.
 *
 * Supports both protocol v1 (Slice 14 rewrites) and protocol v2 (Slices 16-17 action cards,
 * read-only calendar answers, `POST /api/sotto/takes/:id/answer`, and `GET /api/sotto/sessions`).
 *
 * One port for each way the Mac can behave. `GET /seen` says how many takes came and how long the
 * last text was, so a test can say that nothing was sent. `GET /asked` is the last direction.
 */
import fs from "node:fs";
import os from "node:os";
import { registerHooks } from "node:module";
import path from "node:path";
import process from "node:process";
import { serve } from "@hono/node-server";
import { Hono } from "hono";

// The server is TypeScript whose imports say ".js". Node reads it as it is with this one rule.
registerHooks({
  resolve(name, context, next) {
    try {
      return next(name, context);
    } catch (err) {
      if (!name.startsWith(".") || !name.endsWith(".js")) throw err;
      return next(name.replace(/\.js$/, ".ts"), context);
    }
  },
});
const { registerSottoRoutes } = await import("../../server/src/modules/sotto/index.ts");

/** Milliseconds from the take to the first step, and from there to the result. */
const WAYS = {
  quick: { port: 48611, step: 300, result: 900 },
  slow: { port: 48612, step: 300, result: 6000 },
  silent: { port: 48613 },
  off: { port: 48614, off: true },
  long: { port: 48615, step: 300, result: 900, says: "Rope is there. A lamp is here. Two buckets stand outside." },
};

/** Stand-in Sotto binary speaking protocol v1 and v2 plus `--remote-sessions`. */
const binary = ({ step, result, says }) => `#!${process.execPath}
const path = require("node:path");
const say = (line, v = 1) => process.stdout.write(JSON.stringify({ v, ...line }) + "\\n");
process.on("SIGTERM", () => process.exit(0));

if (process.argv.includes("--remote-sessions")) {
  say({
    type: "sessions",
    sessions: [
      { id: "demo-1", name: "sotto-fix-upload-0k3", folder: "luka-hub", state: "working", updatedAt: "2026-12-24T01:00:00Z" },
      { id: "demo-2", name: "sotto-check-ui-1m4", folder: "maliritam", state: "needsMe", updatedAt: "2026-12-24T01:05:00Z" },
      { id: "demo-3", name: "sotto-notes-2p5", folder: "luka-hub", state: "done", updatedAt: "2026-12-24T01:10:00Z" },
    ],
  }, 2);
  process.exit(0);
}

let held = "";
let phase = "take";
let activeKind = null;
let pickedFolderName = "luka-hub";

function handleTake(take) {
  const v = take.v === 2 ? 2 : 1;
  const dir = String((take.directions && take.directions[0]) || "").toLowerCase();
  ${step === undefined ? "setInterval(() => {}, 1000); return;" : ""}
  if (v === 2) {
    if (/\\b(claude|session|agent)\\b/.test(dir) && /\\b(have|ask|tell|start|open|launch|run|get)\\b/.test(dir)) {
      activeKind = "agent";
      phase = "answer";
      setTimeout(() => say({
        type: "card",
        cardId: 1,
        kind: "agentAskFolder",
        title: "Which project?",
        verb: "Start",
        readingMs: 0,
        expiresInMs: 120000,
        lines: [{ label: "Session", value: "sotto-demo-0k3", amber: false }],
        body: take.directions[0],
        notes: [],
        session: {
          name: "sotto-demo-0k3",
          prompt: take.directions[0],
          choices: [
            { name: "luka-hub", path: "/Users/demo/projects/luka-hub" },
            { name: "maliritam", path: "/Users/demo/projects/maliritam" },
          ],
        },
      }, 2), ${step ?? 300});
      return;
    }
    if (/\\b(am i free|my calendar|my schedule|my meetings|calendar)\\b/.test(dir)) {
      setTimeout(() => say({ type: "step", step: "looking", label: "Looking at your calendar" }, 2), ${step ?? 300});
      setTimeout(() => {
        say({ type: "result", kind: "answer", text: "You are free after two.", notes: [], ms: ${result ?? 900} }, 2);
        process.exit(0);
      }, ${(step ?? 300) + (result ?? 900)});
      return;
    }
    if (/\\b(mail|email|e-mail|send|draft|invite)\\b/.test(dir) && !/\\b(make this|shorter|longer|rewrite|formal|serbian)\\b/.test(dir)) {
      activeKind = "send";
      phase = "answer";
      setTimeout(() => say({ type: "step", step: "looking", label: "Looking at your mail" }, 2), ${step ?? 300});
      setTimeout(() => say({
        type: "card",
        cardId: 1,
        kind: "send",
        title: "Send this mail?",
        verb: "Send",
        readingMs: 2000,
        expiresInMs: 120000,
        lines: [
          { label: "From", value: "me@example.net", amber: false },
          { label: "To", value: "pat@example.com", amber: false },
          { label: "Subject", value: "Friday", amber: false },
        ],
        body: "Friday works for me.",
        notes: [],
      }, 2), ${(step ?? 300) + 200});
      return;
    }
  }
  const text = ${JSON.stringify(says ?? null)} ?? (take.text ?? take.material ?? "").split(/\\s+/).slice(0, 4).join(" ") + ".";
  setTimeout(() => say({ type: "step", step: "sent", label: "Sent to Claude" }, v), ${step ?? 300});
  setTimeout(() => say({ type: "step", step: "writing", label: "Writing" }, v), ${(step ?? 300) + (result ?? 900) / 2});
  setTimeout(() => {
    const payload = {
      type: "result",
      text,
      changed: true,
      lost: 0,
      linksRemoved: 0,
      ms: ${result ?? 900},
      directions: take.directions.map(() => ({ done: true })),
      blocks: [],
    };
    if (v === 2) payload.kind = "rewrite";
    say(payload, v);
    process.exit(0);
  }, ${(step ?? 300) + (result ?? 900)});
}

function handleAnswer(answer) {
  if (answer.type === "cancel") {
    say({ type: "refused", code: "cancelled", message: "Cancelled. Nothing was changed" }, 2);
    process.exit(0);
  }
  if (answer.type === "pickFolder" && activeKind === "agent") {
    pickedFolderName = path.basename(answer.folder || "luka-hub");
    say({
      type: "card",
      cardId: 2,
      kind: "agent",
      title: "Start Claude?",
      verb: "Start",
      readingMs: 700,
      expiresInMs: 120000,
      lines: [
        { label: "Session", value: "sotto-demo-0k3", amber: false },
        { label: "Folder", value: pickedFolderName, amber: false },
      ],
      body: "Fix the failing upload test.",
      notes: [],
      session: {
        name: "sotto-demo-0k3",
        prompt: "Fix the failing upload test.",
        folder: answer.folder,
        folderName: pickedFolderName,
        folderSource: "picked",
        choices: [],
      },
    }, 2);
    return;
  }
  if (answer.type === "hold") {
    if (activeKind === "agent") {
      say({ type: "result", kind: "agentStarted", sessionId: "demo-1", sessionName: "sotto-demo-0k3", folderName: pickedFolderName, ms: 300 }, 2);
      process.exit(0);
    }
    say({ type: "step", step: "sending", label: "Sending" }, 2);
    setTimeout(() => {
      say({ type: "result", kind: "done", done: "Mail sent", ms: 300 }, 2);
      process.exit(0);
    }, 200);
  }
}

process.stdin.on("data", (data) => {
  held += data;
  let nl;
  while ((nl = held.indexOf("\\n")) !== -1) {
    const raw = held.slice(0, nl).trim();
    held = held.slice(nl + 1);
    if (!raw) continue;
    const parsed = JSON.parse(raw);
    if (phase === "take") {
      phase = "running";
      handleTake(parsed);
    } else if (phase === "answer") {
      handleAnswer(parsed);
    }
  }
});

say({ type: "ready", versions: [1, 2] }, 1);
`;

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "sotto-standin-"));
for (const [name, way] of Object.entries(WAYS)) {
  const file = path.join(folder, name);
  fs.writeFileSync(file, binary(way), { mode: 0o755 });
  const app = new Hono();
  const seen = { takes: 0, units: 0 };
  let asked = "";
  app.use("/api/sotto/takes", async (c, next) => {
    const take = await c.req.raw.clone().json();
    seen.takes += 1;
    seen.units = (take.text ?? take.material ?? "").length;
    asked = take.directions.join(" | ");
    await next();
  });
  app.get("/seen", (c) => c.json(seen));
  app.get("/asked", (c) => c.text(asked));
  app.get("/api/health", (c) => c.json({ ok: true }));
  app.get("/api/me", (c) => c.json({}));
  registerSottoRoutes({ app }, { enabled: !way.off, binary: file });
  serve({ fetch: app.fetch, port: way.port, hostname: "127.0.0.1" });
}
process.on("SIGTERM", () => {
  fs.rmSync(folder, { recursive: true, force: true });
  process.exit(0);
});
console.log("standin: ready");
