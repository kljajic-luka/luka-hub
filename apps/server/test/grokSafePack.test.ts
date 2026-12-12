import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BrainDeliveryService } from "../src/brainDelivery.js";
import { createAppServer } from "../src/server.js";

/** "Copy Grok-Safe Pack" through the server, and Grok never getting the unredacted core. */

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

async function hub(opts: { core: string; delivery: boolean; topics?: number }) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "luka-grokpack-"));
  const hubDir = path.join(root, "hub");
  const brainDir = path.join(root, "brain");
  const projectsRoot = path.join(root, "projects");
  for (const d of [hubDir, brainDir, projectsRoot]) await fs.mkdir(d, { recursive: true });
  await fs.writeFile(path.join(brainDir, "core.md"), opts.core);
  if (opts.topics) {
    await fs.mkdir(path.join(brainDir, "topics"), { recursive: true });
    for (let i = 0; i < opts.topics; i++) {
      await fs.writeFile(
        path.join(brainDir, "topics", `topic-${i}.md`),
        `---\ntitle: Topic ${i}\ndescription: ${"A long description of how this topic shapes calls across every project, ".repeat(2)}\nsensitivity: cloud_safe\n---\n\nBody ${i}.\n`
      );
    }
  }
  const { app, db } = createAppServer({
    adapters: [],
    hubDir,
    brainDir,
    projectsRoot,
    extraAllowedRoots: [hubDir],
    getRemoteAddress: () => "127.0.0.1",
    ...(opts.delivery ? { brainDelivery: new BrainDeliveryService({ brainDir }) } : {})
  });
  cleanups.push(async () => {
    db.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  const req = (pathname: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set("host", "127.0.0.1:3001");
    if (init?.body) headers.set("content-type", "application/json");
    return app.fetch(new Request(`http://127.0.0.1:3001${pathname}`, { ...init, headers }));
  };
  return { req };
}

const CORE = "- Calm speed beats decoration.\n- Mail: owner@example.com\n- Stealth launch of Project Kite <!-- not-grok -->\n";

describe("GET /api/brain/grok-pack", () => {
  it("returns the redacted core with the Private Chat reminder", async () => {
    const h = await hub({ core: CORE, delivery: true });
    const res = await h.req("/api/brain/grok-pack");
    expect(res.status).toBe(200);
    const pack = (await res.json()) as { text: string; tokens: number; maxTokens: number };
    expect(pack.text).toContain("Grok Private Chat");
    expect(pack.text).toContain("Calm speed beats decoration.");
    expect(pack.text).not.toContain("owner@example.com");
    expect(pack.text).not.toContain("Project Kite");
    expect(pack.tokens).toBeLessThanOrEqual(pack.maxTokens);
  });

  it("refuses over the 2,500-token cap instead of clipping", async () => {
    // The core is capped at 1,400 tokens, but the topic index rides along: 80 topics push it over.
    const h = await hub({ core: CORE, delivery: true, topics: 80 });
    const res = await h.req("/api/brain/grok-pack");
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error?: string }).error ?? "").toContain("2500-token cap");
  });

  it("is a 404 on a hub with no brain delivery", async () => {
    const h = await hub({ core: CORE, delivery: false });
    expect((await h.req("/api/brain/grok-pack")).status).toBe(404);
  });

  it("the message pack for Grok carries no unredacted core, even with no brain delivery", async () => {
    const h = await hub({ core: CORE, delivery: false });
    const res = await h.req("/api/agents/grok/pack", {
      method: "POST",
      body: JSON.stringify({ prompt: "What do you think?", workspaceId: "global" })
    });
    expect(res.status).toBe(200);
    const { packedPrompt } = (await res.json()) as { packedPrompt: string };
    expect(packedPrompt).not.toContain("owner@example.com");
    expect(packedPrompt).not.toContain("Project Kite");
  });

  it("the message pack for Grok carries only the redacted core with brain delivery", async () => {
    const h = await hub({ core: CORE, delivery: true });
    const res = await h.req("/api/agents/grok/pack", {
      method: "POST",
      body: JSON.stringify({ prompt: "What do you think?", workspaceId: "global" })
    });
    const { packedPrompt } = (await res.json()) as { packedPrompt: string };
    expect(packedPrompt).toContain("Calm speed beats decoration.");
    expect(packedPrompt).not.toContain("owner@example.com");
    expect(packedPrompt).not.toContain("Project Kite");
  });
});
