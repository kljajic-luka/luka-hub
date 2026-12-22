import fs from "node:fs/promises";
import path from "node:path";
import type { OutputTotals } from "@luka-ai-hub/core/runOutputs";
import { afterAll, describe, it } from "vitest";
import { buildTurnAugmentation } from "../src/distill.js";
import { filesHub, png } from "./helpers/filesRun.js";

const hubs: Array<Awaited<ReturnType<typeof filesHub>>> = [];
afterAll(() => Promise.all(hubs.map((h) => h.close())));

/** A turn that leaves 106 files and links two of them, far down the list, in its reply. */
async function largeTurn(filesInReply: boolean) {
  const h = await filesHub({ filesInReply });
  hubs.push(h);
  let told = "";
  const run = await h.start(async (dir, { say, context }) => {
    told = context;
    await fs.mkdir(path.join(dir, "notes"));
    await fs.mkdir(path.join(dir, "shots"));
    await Promise.all(Array.from({ length: 100 }, (_, i) => fs.writeFile(path.join(dir, "notes", `note ${i}.md`), `# Note ${i}`)));
    await Promise.all(Array.from({ length: 6 }, (_, i) => fs.writeFile(path.join(dir, "shots", `home-${i}.png`), png(60 + i))));
    say(`Read [the plan](<${dir}/notes/note 77.md>) first. The new screen is [Home](${dir}/shots/home-5.png).`);
  });
  const { message } = await run.end();
  const { outputs = [], outputTotals } = message.metadata!;
  return { h, told, outputs, totals: outputTotals as OutputTotals, read: async () => (await h.view()).messages.at(-1)!.metadata!.outputTotals as OutputTotals };
}

describe("files in the words (ADR 0082)", () => {
  it.concurrent("a large reply keeps the files its text names, and counts all of them by kind", async ({ expect }) => {
    const { h, told, outputs, totals, read } = await largeTurn(true);
    const paths = outputs.map((o) => o.relPath);
    expect(paths).toEqual(expect.arrayContaining(["notes/note 77.md", "shots/home-5.png"]));
    expect(paths.length).toBeLessThan(12);
    expect(totals).toMatchObject({ saved: 106, found: 106, kinds: { document: 100, picture: 6 } });
    expect(totals.atEnd).toHaveLength(3);
    expect(totals.atEnd).not.toContain(outputs.find((o) => o.relPath === "shots/home-5.png")!.id);
    expect(told).toContain("inside your reply");

    // Deleting one the reply does not draw still counts.
    const { outputs: all } = await h.json<{ outputs: Array<{ id: string; relPath: string }> }>(`/api/outputs?runId=${totals.runId}`);
    await h.req(`/api/outputs/${all.find((o) => o.relPath === "notes/note 3.md")!.id}`, { method: "DELETE" });
    expect(await read()).toMatchObject({ saved: 105, found: 105, kinds: { document: 99, picture: 6 } });
  }, 30_000);

  it.concurrent("with the switch off the reply and what the agent is told are as before", async ({ expect }) => {
    const { told, outputs, totals } = await largeTurn(false);
    expect(outputs.map((o) => o.relPath)).not.toContain("notes/note 77.md");
    expect(Object.keys(totals).sort()).toEqual(["direct", "found", "runId", "saved", "view"]);
    expect(told).toContain("The hub automatically indexes files in that folder as Output cards in this thread and the Outputs panel.");
    expect(told).not.toContain("inside your reply");
  }, 30_000);
});

describe("what an agent is told about its files", () => {
  const outputDir = "/hub/runs/1/outputs";
  const firstPart = (filesInReply?: boolean) => buildTurnAugmentation({ outputDir, isIosProject: true, filesInReply }).split("\n\n")[0];

  it("asks for a link in the sentence, the same name for a new version, and no list at the end", ({ expect }) => {
    expect(firstPart(true)).toBe([
      "=== HUB RUN OUTPUTS ===",
      `If you generate screenshots, HTML mockups, charts, or standalone reports for Luka to inspect, save them inside: ${outputDir}`,
      "The hub draws those files inside your reply, under the paragraph that first names them.",
      `- Link a file in the sentence about it, by its full path: [Short name](${outputDir}/short-name.html).`,
      "- Keep a file's name when you make a new version of it.",
      "- Do not list the files again at the end: the hub adds that line itself.",
      `For iOS Simulator verification, save screenshots directly there (for example: xcrun simctl io booted screenshot "${outputDir}/simulator.png").`
    ].join("\n"));
  });

  it("off, is told word for word what it was", ({ expect }) => {
    expect(firstPart(false)).toBe([
      "=== HUB RUN OUTPUTS ===",
      `If you generate screenshots, HTML mockups, charts, or standalone reports for Luka to inspect, save them inside: ${outputDir}`,
      "The hub automatically indexes files in that folder as Output cards in this thread and the Outputs panel.",
      `For iOS Simulator verification, save screenshots directly there (for example: xcrun simctl io booted screenshot "${outputDir}/simulator.png").`
    ].join("\n"));
    expect(firstPart()).toBe(firstPart(false));
  });
});
