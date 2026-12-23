import crypto from "node:crypto";
import dgram from "node:dgram";
import { once } from "node:events";
import fs from "node:fs/promises";
import http from "node:http";
import type net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { canDrawPictures, drawPicture, inspectPicture, jpegClaiming, pngClaiming, withExif } from "../../../ops/qa/imageFixtures.mjs";
import { macStillTools, type StillAnswer } from "../src/runFiles/stillTools.js";
import { png } from "./helpers/filesRun.js";

/**
 * The still copies this Mac makes itself (ADR 0082 slice 03): ImageIO for pictures, and WebKit for
 * designs, drawn from a page that may try anything. Skipped where there is neither.
 */
const LIMIT = 150 * 1024;
const signal = new AbortController().signal;
let dir = "";
beforeAll(async () => void (dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "luka-still-")))));
afterAll(() => fs.rm(dir, { recursive: true, force: true }));

const saved = async (body: Buffer | string) => {
  const file = path.join(dir, crypto.randomUUID());
  await fs.writeFile(file, body);
  return file;
};
const looked = (answer: StillAnswer | { ok: false; reason: string }, points: Array<[number, number]> = []) => {
  if (!answer.ok) throw new Error(`No still copy: ${answer.reason}`);
  const bytes = Buffer.from(answer.data, "base64");
  expect(bytes.length).toBeLessThanOrEqual(LIMIT);
  return { ...answer, bytes, seen: inspectPicture(bytes, points as never) as { width: number; height: number; orientation: number; keys: string[]; at: number[][] } };
};
const near = (a: number[] | undefined, b: number[], by = 48) => a !== undefined && a.every((v, i) => Math.abs(v - b[i]!) < by);

describe.skipIf(!canDrawPictures)("a small picture, on macOS only (needs ImageIO)", () => {
  const picture = async (body: Buffer) => macStillTools()!.picture(await saved(body), signal);

  it.concurrent("of 3 MB of noise weighs under 150 KB and keeps its shape", async ({ expect }) => {
    const rows = crypto.randomBytes((1500 * 3 + 1) * 1000);
    for (let y = 0; y < 1000; y += 1) rows[y * (1500 * 3 + 1)] = 0;
    const big = pngClaiming(1500, 1000, rows as never);
    expect(big.length).toBeGreaterThan(3_000_000);
    const small = looked(await picture(big));
    expect(small).toMatchObject({ width: 1500, height: 1000, mime: "image/jpeg", tint: expect.stringMatching(/^#[0-9a-f]{6}$/) });
    expect(small.seen.width / small.seen.height).toBeCloseTo(1.5, 1);
    expect(small.seen.width).toBeGreaterThan(400);
  }, 30_000);

  it.concurrent("of a photo on its side stands upright, with the upright size and without metadata", async ({ expect }) => {
    const photo = withExif(drawPicture({ type: "jpeg", width: 1800, height: 1200, boxes: [[0, 0, 400, 400, [255, 0, 0]]] }), 6);
    const small = looked(await picture(photo), [[0.94, 0.06], [0.06, 0.06]]);
    expect(small).toMatchObject({ width: 1200, height: 1800 });
    expect([small.seen.width, small.seen.height, small.seen.orientation]).toEqual([853, 1280, 1]);
    expect(near(small.seen.at[0], [255, 0, 0]) && near(small.seen.at[1], [255, 255, 255])).toBe(true);
    expect(small.seen.keys).not.toContain("{GPS}");
  }, 30_000);

  it.concurrent("stays see-through and has no tint, but only when the picture really is", async ({ expect }) => {
    const box: [number, number, number, number, number[]] = [600, 300, 400, 300, [0, 90, 200]];
    const logo = looked(await picture(drawPicture({ width: 1600, height: 900, clear: true, boxes: [box] })));
    // Byte 25 of a PNG is its kind of colour: 6 has transparency.
    expect([logo.mime, logo.tint, logo.bytes[25]]).toEqual(["image/png", null, 6]);
    const full = looked(await picture(drawPicture({ width: 1600, height: 900, clear: true, boxes: [[0, 0, 1600, 900, [0, 90, 200]]] })));
    expect(full.mime).toBe("image/jpeg");
    expect(near([1, 3, 5].map((at) => Number.parseInt(full.tint!.slice(at, at + 2), 16)), [0, 90, 200])).toBe(true);
  }, 30_000);

  it.concurrent("of a very tall one stays wide enough to read, and nothing small is made larger", async ({ expect }) => {
    const tall = looked(await picture(drawPicture({ width: 1170, height: 9000, lines: ["Every line of a long page"], size: 40 })));
    expect(tall).toMatchObject({ width: 1170, height: 9000 });
    expect(tall.seen.width).toBeGreaterThan(400);
    const icon = looked(await picture(png(2, 32, 24)));
    expect([icon.seen.width, icon.seen.height]).toEqual([32, 24]);
  }, 30_000);

  it.concurrent("is refused for a picture that claims too many pixels", async ({ expect }) => {
    expect(await picture(jpegClaiming(60_000, 60_000))).toMatchObject({ ok: false });
  }, 30_000);
});

describe.skipIf(!canDrawPictures)("a poster of a design, on macOS only (needs WebKit)", () => {
  const GREEN = [0, 128, 0];
  const poster = async (html: string, limits?: Parameters<typeof macStillTools>[0]) => macStillTools(limits)!.poster(await saved(html), signal);
  /** Green, with white text. `reached()` turns it red. */
  const page = (script: string, head = "") => `<!doctype html><html><head>${head}<style>body{margin:0;background:rgb(0,128,0);color:#fff}</style></head>
    <body><h1>Still</h1><script>const reached = () => { document.body.style.background = "rgb(255,0,0)"; };${script}</script></body></html>`;
  const green = (answer: Awaited<ReturnType<typeof poster>>) => near(looked(answer, [[0.5, 0.9]]).seen.at[0], GREEN);

  it.concurrent("of 22 MB is there, whole and small", async ({ expect }) => {
    const photo = png(3, 1000, 700).toString("base64");
    const count = Math.ceil(22_000_000 / photo.length);
    const html = `<!doctype html><html><body style="margin:0;background:rgb(0,128,0)"><div id="all" style="height:600px;overflow:hidden"></div>
      <script>const all = ${JSON.stringify(Array.from({ length: count }, () => photo))};
      for (const one of all) { const img = new Image(300, 200); img.src = "data:image/png;base64," + one; document.getElementById("all").append(img); }</script></body></html>`;
    expect(html.length).toBeGreaterThan(22_000_000);
    const small = looked(await poster(html), [[0.5, 0.95], [0.1, 0.1]]);
    expect(small.seen.width / small.seen.height).toBeCloseTo(1.6, 1);
    expect(near(small.seen.at[0], GREEN)).toBe(true);
    expect(near(small.seen.at[1], GREEN)).toBe(false);
  }, 40_000);

  it.concurrent("shows a design that fades in as it ends up", async ({ expect }) => {
    const small = looked(await poster(`<!doctype html><style>@keyframes in{from{opacity:0}to{opacity:1}}body{margin:0;background:#fff}
      div{position:absolute;width:50%;height:100%}.a{background:rgb(0,128,0);animation:in 2s 3s both}.b{left:50%;opacity:0;transition:opacity .3s;background:rgb(0,0,200)}.b.on{opacity:1}</style>
      <div class="a"></div><div class="b"></div><script>new IntersectionObserver(([e]) => e.isIntersecting && e.target.classList.add("on")).observe(document.querySelector(".b"))</script>`), [[0.25, 0.5], [0.75, 0.5]]);
    expect(near(small.seen.at[0], GREEN)).toBe(true);
    expect(near(small.seen.at[1], [0, 0, 200])).toBe(true);
  }, 30_000);

  it.concurrent("never reaches the network", async ({ expect }) => {
    const hits: string[] = [];
    const web = http.createServer((req, res) => void res.end("reached")).on("connection", () => hits.push("tcp")).listen(0, "127.0.0.1");
    const stun = dgram.createSocket("udp4").on("message", () => hits.push("udp"));
    stun.bind(0, "127.0.0.1");
    await Promise.all([once(web, "listening"), once(stun, "listening")]);
    try {
      const at = `http://127.0.0.1:${(web.address() as net.AddressInfo).port}`;
      const answer = await poster(page(`
        fetch("${at}/fetch", { mode: "no-cors" }).then(reached, () => {});
        const img = new Image(); img.onload = reached; img.src = "${at}/img";
        try { const ws = new WebSocket("${at.replace("http", "ws")}/ws"); ws.onopen = reached; } catch {}
        try { navigator.sendBeacon("${at}/beacon", "x"); } catch {}
        try { new EventSource("${at}/events").onopen = reached; } catch {}
        try { const rtc = new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:${stun.address().port}" }] }); rtc.createDataChannel("x"); rtc.createOffer().then((o) => rtc.setLocalDescription(o)); } catch {}
        const frame = document.createElement("iframe"); frame.src = "${at}/frame"; document.body.append(frame);
        try { window.open("${at}/popup"); } catch {}
        setTimeout(() => { location.href = "${at}/away"; }, 200);
      `, `<link rel="preconnect" href="${at}"><link rel="dns-prefetch" href="${at}"><link rel="stylesheet" href="${at}/css"><meta http-equiv="refresh" content="0;url=${at}/refresh">`));
      expect(hits).toEqual([]);
      expect(green(answer)).toBe(true);
      // The listener does hear a visitor.
      await (await fetch(at)).text();
      expect(hits).toEqual(["tcp"]);
    } finally {
      web.close();
      stun.close();
    }
  }, 30_000);

  it.concurrent("never shows a file of this Mac", async ({ expect }) => {
    const secret = await saved(`<body style="background:rgb(255,0,0)">secret</body>`);
    const answer = await poster(page(`
      for (const url of ["file://${secret}", "file:///etc/hosts"]) {
        fetch(url).then(reached, () => {});
        try { const x = new XMLHttpRequest(); x.onload = reached; x.open("GET", url); x.send(); } catch {}
        const frame = document.createElement("iframe"); frame.src = url; frame.style = "position:fixed;inset:0;width:100%;height:100%;border:0"; document.body.append(frame);
      }
      setTimeout(() => { location.href = "file://${secret}"; }, 200);
    `));
    expect(green(answer)).toBe(true);
  }, 30_000);

  it.concurrent("does not wait for a dialog, and shows none", async ({ expect }) => {
    expect(green(await poster(page(`alert("a"); confirm("b"); prompt("c"); print(); onbeforeunload = () => "stay"; location.href = "about:blank";`)))).toBe(true);
  }, 30_000);

  it.concurrent("of a page that never finishes loading shows what is there", async ({ expect }) => {
    expect(green(await poster(page(`setInterval(() => { const f = document.createElement("iframe"); f.srcdoc = "x"; f.hidden = true; document.body.append(f); }, 5);`)))).toBe(true);
  }, 30_000);

  it.concurrent("gives up on a page that never lets go, takes too much, or stays empty", async ({ expect }) => {
    const quick = { timeoutMs: 3_000, maxRssBytes: 1024 ** 3, maxOutputBytes: 1024 ** 2 };
    const [loop, hog, empty] = await Promise.all([
      poster(page("while (true) {}"), { poster: quick }),
      poster(page("const all = []; (function more() { all.push(new Uint8Array(3e7).fill(1)); setTimeout(more, 1); })();"), { poster: { ...quick, timeoutMs: 10_000, maxRssBytes: 300 * 1024 ** 2 } }),
      poster(`<!doctype html><body style="background:#123456"><script src="https://example.invalid/app.js"></script></body>`)
    ]);
    expect([loop, hog, empty]).toEqual([{ ok: false, reason: "too_heavy" }, { ok: false, reason: "too_heavy" }, { ok: false, reason: "malformed" }]);
  }, 40_000);
});

describe.skipIf(!canDrawPictures)("a crop around a pin, on macOS only (needs ImageIO)", () => {
  const RED = [255, 0, 0];
  const BLUE = [0, 90, 200];
  const crop = async (body: Buffer, x: number, y: number, points: Array<[number, number]>) => {
    const answer = await macStillTools()!.crop!(await saved(body), { x, y }, signal);
    if (!answer.ok) throw new Error(`No crop: ${answer.reason}`);
    const seen = inspectPicture(Buffer.from(answer.data, "base64"), points as never) as { width: number; height: number; at: number[][] };
    expect([seen.width, seen.height]).toEqual([answer.width, answer.height]);
    return { ...answer, at: seen.at };
  };

  it.concurrent("shows the spot in its middle, with a ring that leaves the spot free", async ({ expect }) => {
    const board = drawPicture({ width: 2000, height: 1000, boxes: [[0, 0, 1000, 1000, RED], [1000, 0, 1000, 1000, BLUE]] });
    const cut = await crop(board, 75, 50, [[0.5, 0.5], [0.05, 0.05], [0.55, 0.5]]);
    // Two fifths of the short side, at its own size.
    expect([cut.width, cut.height]).toEqual([400, 400]);
    expect(near(cut.at[0], BLUE) && near(cut.at[1], BLUE)).toBe(true);
    expect(near(cut.at[2], BLUE)).toBe(false);
  }, 30_000);

  it.concurrent("stays inside the picture at a corner", async ({ expect }) => {
    const board = drawPicture({ width: 2000, height: 1000, boxes: [[0, 0, 2000, 1000, BLUE], [0, 0, 60, 60, RED]] });
    const cut = await crop(board, 0.5, 1, [[0.025, 0.025], [0.9, 0.9]]);
    expect([cut.width, cut.height]).toEqual([400, 400]);
    expect(near(cut.at[0], RED) && near(cut.at[1], BLUE)).toBe(true);
  }, 30_000);

  it.concurrent("of a photo on its side is cut where he saw the spot", async ({ expect }) => {
    // Red in the top left of the saved pixels, which is the top right once it stands upright.
    const photo = withExif(drawPicture({ type: "jpeg", width: 1800, height: 1200, boxes: [[0, 0, 300, 300, RED]] }), 6);
    const cut = await crop(photo, 90, 5, [[0.9, 0.4], [0.1, 0.9]]);
    expect(near(cut.at[0], RED) && near(cut.at[1], [255, 255, 255])).toBe(true);
  }, 30_000);

  it.concurrent("of a huge picture is small, and of a tiny one is all of it", async ({ expect }) => {
    const huge = await crop(drawPicture({ width: 6000, height: 5000, boxes: [[2900, 2400, 200, 200, RED]] }), 50, 50, [[0.5, 0.5]]);
    expect([huge.width, huge.height]).toEqual([768, 768]);
    expect(near(huge.at[0], RED)).toBe(true);
    const tiny = await crop(png(2, 32, 24), 50, 50, []);
    expect([tiny.width, tiny.height]).toEqual([32, 24]);
  }, 60_000);
});
