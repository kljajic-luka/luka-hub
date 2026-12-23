/* global console */
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pngOf } from "./live-pictures.mjs";

/**
 * `qa-files-in-words` for the fake Claude (ADR 0082 slice 04): a small design turn whose reply
 * names its files in the sentences about them, streamed a few letters at a time.
 */

export const LOOKS = {
  Lagoon: { sky: [196, 232, 234], sea: [38, 120, 142], sun: [250, 236, 200], pad: [224, 242, 243] },
  Dusk: { sky: [27, 17, 33], sea: [54, 28, 56], sun: [242, 176, 111], pad: [84, 58, 78] },
  Meadow: { sky: [244, 238, 214], sea: [118, 158, 84], sun: [243, 200, 92], pad: [238, 243, 220] }
};
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));

/** A phone screen, or a wide page, with a sun, hills and pads. Plain enough to draw by hand. */
export function screen({ sky, sea, sun, pad }, width, height) {
  const phone = height > width;
  const unit = width / (phone ? 10 : 24);
  const pads = phone ? [[0.7, 13, 8.6, 4], [0.7, 17.6, 4, 3], [5.3, 17.6, 4, 3]] : [[1.5, 8.6, 6, 3], [8.2, 8.6, 6, 3], [14.9, 8.6, 7.6, 3]];
  const [cx, cy, r] = phone ? [7.4, 7.6, 1.4] : [18, 4, 1.7];
  return pngOf(width, height, (x, y) => {
    const [u, v] = [x / unit, y / unit];
    if (pads.some(([left, top, w, h]) => u > left && u < left + w && v > top && v < top + h)) return pad;
    if (u > 0.7 && u < 5.6 && v > 4.2 && v < 5.6) return mix(sea, [0, 0, 0], 0.35);
    if (Math.hypot(u - cx, v - cy) < r) return sun;
    const hill = (phone ? 9.6 : 6.4) + Math.sin(u * 0.8) * 0.5;
    return v > hill ? mix(sea, [0, 0, 0], ((v - hill) * unit) / height / 1.5) : mix(sky, sea, (v / hill) * 0.35);
  });
}

function writeFiles(dir) {
  const put = (rel, body) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), body);
  };
  for (const [name, look] of Object.entries(LOOKS)) put(`home/${name.toLowerCase()}.png`, screen(look, 780, 1688));
  put("site/landing.png", screen(LOOKS.Lagoon, 1440, 900));
  Object.values(LOOKS).concat(LOOKS.Lagoon, LOOKS.Dusk).forEach((look, i) => put(`steps/step-${i + 1}.png`, screen(look, i === 2 ? 1200 : 585, i === 2 ? 750 : 1266)));
  put("comparison.md", "# Contrast and tap sizes\n\nLagoon has the largest feed pad.\n");
  ["names", "wall", "stage"].forEach((name, i) => put(`prompts/S${i + 1}.md`, `# Build the ${name}\n\nPrompt ${i + 1}.\n`));
  for (let i = 1; i <= 12; i += 1) put(`notes/note ${i}.md`, `# Note ${i}\n`);
  put("clips/tap.mp4", "clip");
  put("handoff.zip", "zip");
}

function words(dir) {
  const link = (label, rel) => `[${label}](<${path.join(dir, rel)}>)`;
  const step = (i) => link(`step ${i}`, `steps/step-${i}.png`);
  return [
    `Three directions are ready, and I would go with ${link("Lagoon", "home/lagoon.png")}. Its feed pad is the largest, and the time since the last feed reads at arm's length. ${link("Dusk", "home/dusk.png")} is the better night screen. ${link("Meadow", "home/meadow.png")} is lovely by day but too bright at night.`,
    `The ${link("comparison", "comparison.md")} has the contrast and tap sizes for all three. An older sketch, ${link("first-sketch.png", "home/first-sketch.png")}, is no longer there.`,
    "## The page",
    `The same look on the web is ${link("the landing page", "site/landing.png")}. It keeps the sun, the hills and the three pads, so the two feel like one thing.`,
    `The first launch goes through ${step(1)}, ${step(2)}, ${step(3)}, ${step(4)} and ${step(5)}.`,
    `| File | Use |\n|---|---|\n| ${link("tap.mp4", "clips/tap.mp4")} | One tap, recorded |\n| \`${path.join(dir, "home/lagoon.png")}\` | The pick |`,
    "Paste these one after the other:",
    ["names", "wall", "stage"].map((name, i) => `${i + 1}. ${link(`Build the ${name}`, `prompts/S${i + 1}.md`)}: ${["file names in the text", "all files of a run", "a file opens large"][i]}`).join("\n"),
    "That is everything."
  ].join("\n\n");
}

export async function streamFilesInWords(dir) {
  writeFiles(dir);
  const text = words(dir);
  const event = (inner) => console.log(JSON.stringify({ type: "stream_event", session_id: "qa-claude-sess-1", event: inner }));
  await sleep(3000); // The files have records before their names arrive.
  event({ type: "message_start", message: { id: "m", role: "assistant", content: [] } });
  for (let i = 0; i < text.length; i += 14) {
    event({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: text.slice(i, i + 14) } });
    await sleep(15);
  }
  await sleep(6000); // Time to scroll up before the run ends.
  return text;
}

/** A page with its own plans for a finger: a button, a row that scrolls sideways, and more than one screen of it. */
const TOUCH_PAGE = `<!doctype html><meta name="viewport" content="width=device-width"><title>Feed page</title>
<style>body{margin:0;font:17px system-ui;background:#c4e8ea;color:#123}h1,p,button{margin:16px}button{padding:16px 24px;border:0;border-radius:12px;background:#26788e;color:#fff;font:inherit}
.row{display:flex;gap:12px;overflow-x:auto;padding:16px}.row i{flex:none;width:200px;height:110px;border-radius:12px;background:#54a}.more{height:900px}</style>
<h1>Feed page</h1><button id="log" onclick="this.textContent='Logged '+(++n)">Log a feed</button><div class="row"><i></i><i></i><i></i><i></i></div><p class="more">More below</p><script>let n=0</script>
`;

/**
 * `qa-files-touch`: four files in a known order for a finger to go through (ADR 0082 slice 07).
 */
export async function streamFilesForTouch(dir) {
  const put = (rel, body) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), body);
  };
  put("lagoon.png", screen(LOOKS.Lagoon, 1560, 3376));
  put("page.html", TOUCH_PAGE);
  put("report.md", `# Report\n\n\`\`\`sh\n${"npm run a-line-of-code-that-is-wider-than-the-screen -- ".repeat(4)}\n\`\`\`\n\n${Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1} of a report that is longer than the screen.`).join("\n\n")}\n`);
  put("dusk.png", screen(LOOKS.Dusk, 780, 1688));
  const link = (label, rel) => `[${label}](<${path.join(dir, rel)}>)`;
  const text = [`I would go with ${link("Lagoon", "lagoon.png")}.`, `You can try it on ${link("the feed page", "page.html")}.`, `The ${link("report", "report.md")} has the numbers.`, `${link("Dusk", "dusk.png")} is the better night screen.`].join("\n\n");
  const event = (inner) => console.log(JSON.stringify({ type: "stream_event", session_id: "qa-claude-sess-1", event: inner }));
  event({ type: "message_start", message: { id: "m", role: "assistant", content: [] } });
  event({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } });
  return text;
}
