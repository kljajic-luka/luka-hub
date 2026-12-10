import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  cleanNotificationSnippet,
  HubNotificationService,
  isInQuietHours
} from "../src/notifications.js";
import { createAppServer } from "../src/server.js";
import type { PushMessage, PushSender } from "../src/watch/push.js";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

async function tmpDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

describe("HubNotificationService", () => {
  it("strips markdown from push snippets and evaluates quiet hours", () => {
    expect(cleanNotificationSnippet("## Heading\n**Bold** [link](https://x.test) ```js\ncode\n``` done!")).toBe(
      "Heading Bold link done!"
    );
    const quiet = { enabled: true, start: "23:00", end: "07:00", allowUrgent: true };
    expect(isInQuietHours(new Date(2026, 11, 9, 23, 30), quiet)).toBe(true);
    expect(isInQuietHours(new Date(2026, 11, 10, 6, 15), quiet)).toBe(true);
    expect(isInQuietHours(new Date(2026, 11, 10, 12, 0), quiet)).toBe(false);
  });

  it("dispatches needs-you, done, error, stalled (deduped), quota, and PR pushes with deep links", async () => {
    const dir = await tmpDir("luka-notif-");
    const sent: PushMessage[] = [];
    let nowMs = new Date(2026, 11, 10, 14, 0).getTime();
    const push: PushSender = {
      name: "ntfy",
      send: async (msg) => {
        sent.push(msg);
      }
    };
    const svc = new HubNotificationService({
      stateDir: dir,
      push,
      publicUrl: "https://hub.example.ts.net",
      now: () => nowMs
    });

    await svc.notifyNeedsYou({
      threadId: "t-1",
      threadTitle: "iPhone upgrade",
      workspaceName: "luka-ai-hub",
      agentName: "Claude",
      questionCount: 2,
      firstQuestion: "How should PRs merge?"
    });
    expect(sent.at(-1)?.title).toBe("luka-ai-hub · Claude: Needs you");
    expect(sent.at(-1)?.priority).toBe(4);
    expect(sent.at(-1)?.clickUrl).toBe("https://hub.example.ts.net/?thread=t-1");

    await svc.notifyRunDone({
      threadId: "t-1",
      threadTitle: "iPhone upgrade",
      workspaceName: "luka-ai-hub",
      agentName: "Claude",
      text: "Implemented **everything** cleanly."
    });
    expect(sent.at(-1)?.title).toBe("luka-ai-hub · Claude: Done");
    expect(sent.at(-1)?.body).toContain("Implemented everything cleanly.");

    await svc.notifyQuotaWall({
      threadId: "t-2",
      workspaceName: "luka-ai-hub",
      agentName: "Antigravity",
      hint: "Weekly quota reached",
      suggestedHandoffTo: "Claude"
    });
    expect(sent.at(-1)?.clickUrl).toBe("https://hub.example.ts.net/?thread=t-2&action=switch");
    expect(sent.at(-1)?.actions?.[0]?.label).toBe("Open & switch");

    // Stalled push deduplicates per runId.
    expect(
      await svc.notifyRunStalled({
        runId: "r-1",
        threadId: "t-1",
        workspaceName: "luka-ai-hub",
        agentName: "Claude",
        idleMinutes: 5
      })
    ).toBe(true);
    expect(
      await svc.notifyRunStalled({
        runId: "r-1",
        threadId: "t-1",
        workspaceName: "luka-ai-hub",
        agentName: "Claude",
        idleMinutes: 6
      })
    ).toBe(false);

    // Presence suppresses done/needsYou when Luka is actively viewing that thread.
    svc.recordPresence("t-1", true);
    expect(
      await svc.notifyRunDone({
        threadId: "t-1",
        workspaceName: "luka-ai-hub",
        agentName: "Claude",
        text: "Done while watching"
      })
    ).toBe(false);
    // Different thread still notifies.
    expect(
      await svc.notifyRunDone({
        threadId: "t-2",
        workspaceName: "luka-ai-hub",
        agentName: "Claude",
        text: "Done in background"
      })
    ).toBe(true);

    // Quiet hours block non-urgent Done, allow urgent Error when allowUrgent is true.
    await svc.updateSettings({ quietHours: { enabled: true, start: "22:00", end: "07:00", allowUrgent: true } });
    nowMs = new Date(2026, 11, 10, 23, 15).getTime();
    expect(
      await svc.notifyRunDone({
        threadId: "t-2",
        workspaceName: "luka-ai-hub",
        agentName: "Claude",
        text: "Quiet hours test"
      })
    ).toBe(false);
    expect(
      await svc.notifyRunError({
        threadId: "t-2",
        workspaceName: "luka-ai-hub",
        agentName: "Claude",
        error: "Build crashed"
      })
    ).toBe(true);
  });

  it("persists notification settings and serves /api/notifications/* endpoints", async () => {
    const dir = await tmpDir("luka-notif-srv-");
    const sent: PushMessage[] = [];
    const { server, db } = createAppServer({
      adapters: [],
      hubDir: dir,
      brainDir: path.join(dir, "brain"),
      projectsRoot: path.join(dir, "projects"),
      publicUrl: "https://hub.example.ts.net",
      push: {
        name: "ntfy",
        send: async (msg) => {
          sent.push(msg);
        }
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Unexpected addr");
    cleanups.push(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    });
    const base = `http://127.0.0.1:${addr.port}`;

    const getRes = await fetch(`${base}/api/notifications/settings`);
    expect(getRes.status).toBe(200);
    const initial = (await getRes.json()) as { configured: boolean; provider: string; settings: { events: { pr: boolean } } };
    expect(initial.configured).toBe(true);
    expect(initial.provider).toBe("ntfy");
    expect(initial.settings.events.pr).toBe(true);

    const putRes = await fetch(`${base}/api/notifications/settings`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ events: { done: false }, quietHours: { enabled: true } })
    });
    expect(putRes.status).toBe(200);
    const updated = (await putRes.json()) as { settings: { events: { done: boolean }; quietHours: { enabled: boolean } } };
    expect(updated.settings.events.done).toBe(false);
    expect(updated.settings.quietHours.enabled).toBe(true);

    const testRes = await fetch(`${base}/api/notifications/test`, { method: "POST" });
    expect(testRes.status).toBe(200);
    expect(sent.some((m) => m.title.includes("Test notification"))).toBe(true);
  });
});
