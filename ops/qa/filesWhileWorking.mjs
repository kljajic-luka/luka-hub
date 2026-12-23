/* global console */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { LOOKS, screen } from "./filesInWords.mjs";

/**
 * `qa-files-while-working <done|stopped|failed|document>` for the fake Claude (ADR 0082 slice 05): a turn
 * that writes its files while it talks about them. One is written in halves, one gets a second
 * version, one is a design, one is never named and one is never finished. With `document` it
 * leaves one report, which is what most runs do.
 */
export async function streamFilesWhileWorking(dir, ending) {
  const event = (inner) => console.log(JSON.stringify({ type: "stream_event", session_id: "qa-claude-sess-1", event: inner }));
  const at = (rel) => path.join(dir, rel);
  const link = (label, rel) => `[${label}](<${at(rel)}>)`;
  const put = (rel, body) => {
    fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
    fs.writeFileSync(at(rel), body);
  };
  let text = "";
  const say = async (words) => {
    for (let i = 0; i < words.length; i += 14) {
      event({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: words.slice(i, i + 14) } });
      await sleep(12);
    }
    text += words;
  };
  const lagoon = screen(LOOKS.Lagoon, 780, 1688);

  event({ type: "message_start", message: { id: "m", role: "assistant", content: [] } });
  if (ending === "document") {
    await say("Three things to know about the pads before you pick one.\n\nThe first is their size, the second is the room between them, and the third is how they look at night.\n\n");
    put("comparison.md", "# Contrast and tap sizes\n\nLagoon has the largest feed pad.\n");
    await sleep(1500);
    await say(`The ${link("comparison", "comparison.md")} has the numbers for all three.\n\nI would go with Lagoon and keep Dusk for the night.`);
    await sleep(6000); // Time to open a second window.
    return text;
  }
  await say("Three directions for Home, each with one big pad a parent can hit half asleep. Lagoon first.\n\n");
  put("home/lagoon.png", lagoon.subarray(0, lagoon.length >> 1));
  await sleep(1300);
  put("home/lagoon.png", lagoon);
  await say(`${link("Lagoon", "home/lagoon.png")} is up. Dusk next, made for 3 a.m. and drawn with as little light as the pads allow.\n\n`);
  put("comparison.md", "# Contrast and tap sizes\n\nLagoon has the largest feed pad.\n");
  await sleep(700);
  put("home/dusk.png", screen(LOOKS.Dusk, 780, 1688));
  await sleep(700);
  put("page.html", `<!doctype html><title>Landing</title><body style="margin:0;background:#26788e;color:#fff;font:700 90px system-ui;padding:80px">Home, one tap</body></html>`);
  await say(`${link("Dusk", "home/dusk.png")} is ready too. On a small phone the pads on Lagoon sat too close, so I am moving them apart.\n\n`);
  put("home/lagoon.png", screen({ ...LOOKS.Lagoon, pad: [255, 214, 140] }, 780, 1688));
  await sleep(900);
  put("steps/sketch.png", screen(LOOKS.Meadow, 1200, 750));
  await sleep(2200);
  put("steps/late.png", lagoon.subarray(0, lagoon.length >> 1));
  await say(`Lagoon has the larger pad and ${link("Dusk", "home/dusk.png")} the calmer night. The ${link("comparison", "comparison.md")} has the numbers.\n\nI would go with Lagoon and keep Dusk for the night.`);
  if (ending === "stopped") await sleep(60_000);
  await sleep(3000);
  if (ending === "failed") {
    console.error("The connection to the model was lost.");
    process.exit(1);
  }
  return text;
}
