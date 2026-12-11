#!/usr/bin/env node
/* global console, URL, setTimeout, clearTimeout */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { compileMacApp } from "../mac-compile.mjs";
import { bootHub, ensureBuild, ROOT } from "./hub.mjs";

process.removeAllListeners("warning");

/**
 * The Mac app's native menus, checked in the real app (ADR 0048 F1, report slice 26).
 *
 *   node ops/qa/native-probe.mjs
 *
 * Compiles the Swift sources, boots the QA kit's throwaway hub and starts the app with
 * LUKA_HUB_NATIVE_PROBE set. The app presses every command shortcut as a real key event,
 * opens a thread's right-click menu and reports. Checked here: every palette command has a
 * menu item, each shortcut runs its command exactly once, and the right-click menu works.
 * The full report is qa-gallery/native-probe.json. It never touches the live hub. A window
 * shows for about fifteen seconds.
 */

if (process.platform !== "darwin") {
  console.log("native-probe: macOS only");
  process.exit(0);
}

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-native-"));
const problems = [];
const check = (ok, text) => {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${text}`);
  if (!ok) problems.push(text);
};
let hub;
try {
  console.log(`native-probe: build ${ensureBuild(scratch)}`);
  const bin = path.join(scratch, "LukaHub");
  compileMacApp(ROOT, bin);
  hub = await bootHub(scratch, {});
  const out = path.join(scratch, "probe.json");
  await new Promise((resolve) => {
    const child = spawn(bin, [], {
      env: { ...process.env, LUKA_HUB_PORT: new URL(hub.base).port, LUKA_HUB_NATIVE_PROBE: out, LUKA_HUB_ROOT: ROOT },
      stdio: "ignore"
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
    child.on("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
  if (!fs.existsSync(out)) throw new Error("the app wrote no report");
  const p = JSON.parse(fs.readFileSync(out, "utf8"));
  fs.mkdirSync(path.join(ROOT, "qa-gallery"), { recursive: true });
  fs.writeFileSync(path.join(ROOT, "qa-gallery", "native-probe.json"), JSON.stringify(p, null, 2));

  const flat = (items, at = []) => items.flatMap((i) => (i.items.length ? flat(i.items, [...at, i.title]) : [{ ...i, at: [...at, i.title].join(" → ") }]));
  const items = flat(p.menus).filter((i) => i.id);
  const inMenus = new Set(items.filter((i) => !i.hidden).map((i) => i.id));
  const palette = JSON.parse(p.palette);
  const missing = palette.filter((id) => !inMenus.has(id));
  check(palette.length > 15 && missing.length === 0, `${palette.length - missing.length}/${palette.length} palette commands have a menu item${missing.length ? `; missing ${missing.join(", ")}` : ""}`);
  const extra = [...inMenus].filter((id) => !palette.includes(id) && id !== "search");
  check(extra.length === 0, `no menu command is missing from the palette${extra.length ? `: ${extra.join(", ")}` : ""}`);
  check(p.helpMenuSet, "the Help menu is set, so macOS adds its command search");
  for (const press of p.presses) {
    const ran = JSON.parse(press.ran);
    check(ran.length === 1 && ran[0] === press.id, `${press.key} runs ${press.id} once (${ran.length ? ran.join(", ") : "nothing ran"})`);
  }
  check(p.presses.length >= 10, `${p.presses.length} shortcuts pressed`);
  check(p.contextMenu.some((i) => i.title === "Rename"), `a thread's right-click menu is native: ${p.contextMenu.filter((i) => !i.separator).map((i) => i.title).join(", ") || "none"}`);
  check(p.renaming === "true", "choosing Rename in it starts the rename in the page");
  console.log(problems.length ? `native-probe: ${problems.length} problem(s)` : "native-probe: passed");
  process.exitCode = problems.length ? 1 : 0;
} catch (err) {
  console.error(`native-probe failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  hub?.child.kill("SIGTERM");
  fs.rmSync(scratch, { recursive: true, force: true });
}
