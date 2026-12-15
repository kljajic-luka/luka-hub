/**
 * A hub with the watch loop on (Calm slice 10d): a real WatchService on an in-memory store, a
 * clock the test moves, and the real watch routes. Shared by the hub's and the app's tests, so
 * the app's presenter races the same rules the hub enforces.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import type { ProjectDigest } from "../../src/company/digest.js";
import type { PushMessage, PushSender } from "../../src/watch/push.js";
import { registerWatchRoutes } from "../../src/modules/watch/index.js";
import { WatchService } from "../../src/watch/service.js";
import { WatchStore } from "../../src/watch/store.js";

/** Two projects with a proposal waiting each, as the company digest reports them. */
const PROJECTS: ProjectDigest[] = [
  { id: "rhythm", name: "MaliRitam", newCount: 1, waiting: 2, titles: ["Verify Undo on iPhone", "Night feed timer copy"], sweep: { status: "done", at: "2026-12-14T05:00:00.000Z" }, shot: null },
  { id: "hub", name: "Luka Hub", newCount: 0, waiting: 1, titles: ["Review Inbox shortcuts"], sweep: { status: "done", at: "2026-12-14T05:00:00.000Z" }, shot: null }
];

class RecordingPush implements PushSender {
  readonly name = "test";
  readonly sent: PushMessage[] = [];
  async send(message: PushMessage): Promise<void> {
    this.sent.push(message);
  }
}

export function watchHub(start: Date, projects: ProjectDigest[] = PROJECTS) {
  let t = start.getTime();
  const now = () => new Date(t);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "watch-hub-"));
  const store = new WatchStore(":memory:", now);
  const push = new RecordingPush();
  const options = {
    store,
    repos: [],
    statusLineFile: path.join(dir, "none.json"),
    claudeUsageFile: path.join(dir, "none.json"),
    outboxDir: path.join(dir, "outbox"),
    diskPath: dir,
    platform: "linux" as const,
    systemRunner: async () => "",
    projects: () => projects,
    push,
    now
  };
  const service = new WatchService(options);
  const app = new Hono();
  registerWatchRoutes(app, service);
  /** A route's status and JSON, as a client gets them. */
  const call = async <T>(url: string, body?: unknown): Promise<{ status: number; body: T }> => {
    const res = await app.request(url, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as T };
  };
  return {
    store,
    service,
    push,
    dir,
    call,
    /** The same store and options in a new process. */
    restart: () => new WatchService(options),
    at: (d: Date) => (t = d.getTime()),
    advance: (ms: number) => (t += ms)
  };
}

/** A hub with no watch loop (HUB_MORNING_BRIEF off). */
export function watchOff() {
  const app = new Hono();
  registerWatchRoutes(app, undefined);
  return app;
}
