/* global console, URL */
// ADR 0066. Run the same counter in the two real WKWebViews, plus the AppKit frame.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { compileMacApp } from "../mac-compile.mjs";
import { bootHub, ensureBuild, ROOT, runAsync } from "./hub.mjs";
import { nativeFixture } from "./craft/calmNative.mjs";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "calm-mac-"));
try {
  ensureBuild(scratch);
  const bin = path.join(scratch, "CalmProbe");
  compileMacApp(ROOT, bin);
  for (const fixture of ["idle", "active", "legacy"]) {
    const dir = path.join(scratch, fixture);
    const hub = await bootHub(dir, nativeFixture(ROOT, dir, fixture));
    try {
      const out = path.join(scratch, fixture + ".json");
      // Async: the QA hub's proxy runs in this process and must keep answering the probe.
      const run = await runAsync(bin, [], {
        timeout: 40000, killSignal: "SIGKILL",
        env: { ...process.env, LUKA_HUB_PORT: new URL(hub.base).port, LUKA_HUB_ROOT: ROOT,
          LUKA_HUB_NATIVE_PROBE: out, LUKA_HUB_PROBE_PART: "calm", LUKA_HUB_NATIVE_SIDEBAR: "1" }
      });
      assert.equal(run.status, 0, run.error?.message ?? run.stderr);
      const report = JSON.parse(fs.readFileSync(out, "utf8"));
      for (const surface of ["home", "thread"]) {
        const data = report[surface];
        const page = JSON.parse(data.web);
        const sidebar = JSON.parse(data.sidebar);
        const native = data.native;
        console.log(JSON.stringify({ fixture, surface, total: page.length + sidebar.length + native.length, native, sidebar, page }));
        assert.equal(data.calm, String(fixture !== "legacy"));
        assert.deepEqual(native, surface === "home" && fixture !== "legacy" ? ["Hide Sidebar"] : ["Hide Sidebar", "Show Inspector"]);
        assert(sidebar.length && page.length);
        const composer = page.filter(c => c.region === "composer");
        if (surface === "home" && fixture !== "legacy") {
          assert.equal(composer.length, 5, "New includes the five Home controls");
          assert(sidebar.some(c => c.label === "Inbox"));
          assert.deepEqual(JSON.parse(report.inboxFilters), ["All", "Follow up", "Reviews", "Auto-runs"]);
          assert.equal(report.inboxClosed, "true");
        } else assert.equal(composer.length > 0, surface === "thread");
        assert(![...page, ...sidebar].some(c => /^(Collapse sidebar|Show inspector|Hide inspector)/i.test(c.label)));
      }
      // ADR 0066 slice 04: in the Mac app the calm title bar is the title menu and the two AppKit
      // buttons. A real click opens the menu under the native toolbar; the gap beside it is free.
      const header = JSON.parse(report.thread.web).filter(c => c.region === "header").map(c => c.label);
      const bar = report.titleBar;
      console.log(JSON.stringify({ fixture, header, titleBar: bar }));
      if (fixture === "legacy") assert.equal(bar.titleMenu, "none");
      else {
        assert.match(header[0], /Thread menu$/);
        // ADR 0075 F18 retires #325's header update button: a ready update is Inbox news.
        assert(!header.some((label) => /^(Up to date|Update available)$/.test(label)), header.join(" | "));
        assert.equal(header.length, fixture === "idle" ? 1 : 3, header.join(" | "));
        assert.deepEqual(JSON.parse(bar.titleMenu), ["rename", "pin", "density", "sound", "search", "usage", "auto-runs", "friction"]);
        assert.equal(bar.dragFree, true);
        assert.equal(bar.closed, "true");
      }
    } finally {
      hub.child.kill("SIGKILL");
    }
  }
} finally {
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 4 });
}
