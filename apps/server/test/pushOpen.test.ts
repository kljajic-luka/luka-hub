import { describe, expect, it } from "vitest";
import { HubNotificationService } from "../src/notifications.js";
import { hubLink, morningBriefPush, type PushMessage, type PushSender } from "../src/watch/push.js";

/** HUB_PUSH_OPEN=app: a push's Open link opens the LukaHub iPhone app, not Safari (2026-12-11). */

describe("push Open links", () => {
  it("builds lukahub:// links for the app and https links for the browser", () => {
    const web = { publicUrl: "https://mini.tail.ts.net/" };
    const app = { publicUrl: "https://mini.tail.ts.net", open: "app" as const };
    expect(hubLink({ brief: "2026-12-11" }, web)).toBe("https://mini.tail.ts.net/?brief=2026-12-11");
    expect(hubLink({ brief: "2026-12-11" }, app)).toBe("lukahub://brief/2026-12-11");
    expect(hubLink({ thread: "t 1/x" }, web)).toBe("https://mini.tail.ts.net/?thread=t+1%2Fx");
    expect(hubLink({ thread: "t 1/x" }, app)).toBe("lukahub://thread/t%201%2Fx");
    expect(hubLink({ autoRuns: true }, web)).toBe("https://mini.tail.ts.net/?autoRuns=1");
    expect(hubLink({ autoRuns: true }, app)).toBe("lukahub://auto-runs");
    expect(hubLink({ home: true }, app)).toBe("lukahub://home");
    // The app link needs no public URL; the browser link does.
    expect(hubLink({ brief: "2026-12-11" }, { open: "app" })).toBe("lukahub://brief/2026-12-11");
    expect(hubLink({ brief: "2026-12-11" }, {})).toBeUndefined();
  });

  it("opens the brief in the app and keeps Approve on the hub's public URL", () => {
    const msg = morningBriefPush({ date: "2026-12-11", headline: "h", lines: [], level: "ok", publicUrl: "https://mini.tail.ts.net", open: "app" });
    expect(msg.clickUrl).toBe("lukahub://brief/2026-12-11");
    expect(msg.actions?.map((a) => [a.label, a.url])).toEqual([
      ["Open brief", "lukahub://brief/2026-12-11"],
      ["Approve", "https://mini.tail.ts.net/api/morning-brief/2026-12-11/verdict"]
    ]);
    const noUrl = morningBriefPush({ date: "2026-12-11", headline: "h", lines: [], level: "ok", open: "app" });
    expect(noUrl.actions?.map((a) => a.label)).toEqual(["Open brief"]);
  });

  it("opens threads in the app from chat notifications", async () => {
    const sent: PushMessage[] = [];
    const push: PushSender = { name: "ntfy", send: async (m) => void sent.push(m) };
    const svc = new HubNotificationService({ push, publicUrl: "https://mini.tail.ts.net", open: "app", now: () => new Date(2026, 11, 11, 14, 0).getTime() });
    await svc.notifyNeedsYou({ threadId: "t-1", threadTitle: "x", workspaceName: "luka-ai-hub", agentName: "Claude", questionCount: 1, firstQuestion: "?" });
    expect(sent.at(-1)?.clickUrl).toBe("lukahub://thread/t-1");
    expect(sent.at(-1)?.actions?.[0]).toMatchObject({ label: "Open thread", url: "lukahub://thread/t-1" });
    await svc.notifyQuotaWall({ threadId: "t-2", workspaceName: "luka-ai-hub", agentName: "Antigravity", hint: "Weekly quota reached", suggestedHandoffTo: "Claude" });
    expect(sent.at(-1)?.clickUrl).toBe("lukahub://thread/t-2");
  });
});
