#!/usr/bin/env node
/* global console */
/**
 * The hub for the tests in the simulator (`sim.mjs`): its real relay (`registerSottoRoutes`) with
 * a stand-in for Sotto behind it. Every answer is made up and no model is asked.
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
const WAYS = { quick: { port: 48611, step: 300, result: 900 }, slow: { port: 48612, step: 300, result: 6000 }, silent: { port: 48613 }, off: { port: 48614, off: true }, long: { port: 48615, step: 300, result: 900, says: "Rope is there. A lamp is here. Two buckets stand outside." } };

/** The first four words, as a shorter text, or what this way always says. */
const binary = ({ step, result, says }) => `#!${process.execPath}
const say = (line) => process.stdout.write(JSON.stringify({ v: 1, ...line }) + "\\n");
process.on("SIGTERM", () => process.exit(0));
let held = "";
process.stdin.on("data", (data) => {
  held += data;
  if (!held.endsWith("\\n")) return;
  const take = JSON.parse(held);
  const text = ${JSON.stringify(says ?? null)} ?? (take.text ?? take.material ?? "").split(/\\s+/).slice(0, 4).join(" ") + ".";
  ${step === undefined ? "setInterval(() => {}, 1000);" : `setTimeout(() => say({ type: "step", step: "sent", label: "Sent to Claude" }), ${step});
  setTimeout(() => say({ type: "step", step: "writing", label: "Writing" }), ${step + result / 2});
  setTimeout(() => { say({ type: "result", text, changed: true, lost: 0, linksRemoved: 0, ms: ${result}, directions: take.directions.map(() => ({ done: true })), blocks: [] }); process.exit(0); }, ${step + result});`}
});
say({ type: "ready" });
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
