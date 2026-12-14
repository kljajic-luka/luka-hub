/* global Buffer */
/**
 * Pictures for tests and browser checks (PR 12 / ADR 0064): headers that only claim a size, EXIF
 * with every orientation and a made-up position, and on a Mac real pictures with text, drawn and
 * encoded by the system. Nothing here comes from a real photo.
 */
import process from "node:process";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";

const pngChunk = (type, data) => {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length);
  chunk.write(type, 4, "latin1");
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + data.length)), 8 + data.length);
  return chunk;
};

/** A small, whole PNG in one color that claims to be `width` by `height`. */
export function pngClaiming(width, height, rows = null) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(rows ?? Buffer.alloc((width * 3 + 1) * Math.min(height, 4)))),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

const segment = (marker, body) => {
  const head = Buffer.alloc(4);
  head.writeUInt16BE(marker, 0);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
};

/** The skeleton of a JPEG: everything a header reader looks at, and no picture. */
export function jpegClaiming(width, height, { cut = false } = {}) {
  const frame = Buffer.from([8, 0, 0, 0, 0, 1, 1, 0x11, 0]);
  frame.writeUInt16BE(height, 1);
  frame.writeUInt16BE(width, 3);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(0xffc0, frame),
    segment(0xffda, Buffer.from([1, 1, 0, 0, 63, 0])),
    Buffer.from([1, 2, 3, 4]),
    ...(cut ? [] : [Buffer.from([0xff, 0xd9])])
  ]);
}

export function gifClaiming(width, height) {
  const size = Buffer.alloc(4);
  size.writeUInt16LE(width, 0);
  size.writeUInt16LE(height, 2);
  return Buffer.concat([Buffer.from("GIF89a"), size, Buffer.from("800000000000ffffff2c00000000010001000002024401003b", "hex")]);
}

export function webpClaiming(width, height, { cut = false } = {}) {
  const body = Buffer.alloc(10);
  body.writeUIntLE(width - 1, 4, 3);
  body.writeUIntLE(height - 1, 7, 3);
  const file = Buffer.concat([Buffer.from("RIFF\0\0\0\0WEBPVP8X\x0a\0\0\0", "latin1"), body]);
  file.writeUInt32LE(file.length - 8 + (cut ? 100 : 0), 4);
  return file;
}

const box = (type, ...parts) => {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length + 8, 0);
  head.write(type, 4, "latin1");
  return Buffer.concat([head, body]);
};

/** A HEIC stored in tiles: the size of one tile comes first, the size of the picture after it. */
export function heicClaiming(width, height, { cut = false } = {}) {
  const size = (w, h) => {
    const body = Buffer.alloc(12);
    body.writeUInt32BE(w, 4);
    body.writeUInt32BE(h, 8);
    return box("ispe", body);
  };
  const file = Buffer.concat([
    box("ftyp", Buffer.from("heic\0\0\0\0mif1heic", "latin1")),
    box("meta", Buffer.alloc(4), box("iprp", box("ipco", size(512, 512), size(width, height)))),
    box("mdat", Buffer.alloc(64))
  ]);
  return cut ? file.subarray(0, file.length - 20) : file;
}

/** Where the made-up photos were "taken": a spot in the empty sea, and a camera nobody sells. */
export const FAKE_PLACE = { latitude: [12, 34, 56], longitude: [145, 43, 21] };
export const FAKE_CAMERA = "LukaCam Fixture";

/** Puts an EXIF block with an orientation, a camera and a GPS position into a JPEG. */
export function withExif(jpeg, orientation) {
  const camera = Buffer.from(`${FAKE_CAMERA}\0`, "latin1");
  const tiff = Buffer.alloc(8 + 2 + 3 * 12 + 4 + 2 + 4 * 12 + 4 + 48 + camera.length);
  tiff.write("MM\0*", 0, "latin1");
  tiff.writeUInt32BE(8, 4);
  const gpsAt = 8 + 2 + 3 * 12 + 4;
  const valuesAt = gpsAt + 2 + 4 * 12 + 4;
  const cameraAt = valuesAt + 48;
  const entry = (at, tag, type, count, value, short = false) => {
    tiff.writeUInt16BE(tag, at);
    tiff.writeUInt16BE(type, at + 2);
    tiff.writeUInt32BE(count, at + 4);
    if (short) tiff.writeUInt16BE(value, at + 8);
    else tiff.writeUInt32BE(value, at + 8);
  };
  tiff.writeUInt16BE(3, 8);
  entry(10, 0x0110, 2, camera.length, cameraAt);
  entry(22, 0x0112, 3, 1, orientation, true);
  entry(34, 0x8825, 4, 1, gpsAt);
  tiff.writeUInt16BE(4, gpsAt);
  entry(gpsAt + 2, 1, 2, 2, 0x4e000000);
  entry(gpsAt + 14, 2, 5, 3, valuesAt);
  entry(gpsAt + 26, 3, 2, 2, 0x45000000);
  entry(gpsAt + 38, 4, 5, 3, valuesAt + 24);
  [...FAKE_PLACE.latitude, ...FAKE_PLACE.longitude].forEach((part, i) => {
    tiff.writeUInt32BE(part, valuesAt + i * 8);
    tiff.writeUInt32BE(1, valuesAt + i * 8 + 4);
  });
  camera.copy(tiff, cameraAt);
  return Buffer.concat([jpeg.subarray(0, 2), segment(0xffe1, Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff])), jpeg.subarray(2)]);
}

const DRAW = String.raw`
ObjC.import("AppKit"); ObjC.import("ImageIO");
const color = (c) => $.NSColor.colorWithSRGBRedGreenBlueAlpha(c[0] / 255, c[1] / 255, c[2] / 255, 1);
function run(argv) {
  const o = JSON.parse(argv[0]);
  const space = $.CGColorSpaceCreateWithName($.kCGColorSpaceSRGB);
  const context = $.CGBitmapContextCreate($(), o.width, o.height, 8, 0, space, o.clear ? 1 : 5);
  $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithCGContextFlipped(context, false));
  if (!o.clear) { color(o.background).setFill; $.NSBezierPath.fillRect($.NSMakeRect(0, 0, o.width, o.height)); }
  for (const [x, y, w, h, c] of o.boxes) { color(c).setFill; $.NSBezierPath.fillRect($.NSMakeRect(x, o.height - y - h, w, h)); }
  const font = o.mono ? $.NSFont.userFixedPitchFontOfSize(o.size) : $.NSFont.systemFontOfSize(o.size);
  const style = $.NSMutableDictionary.dictionary;
  style.setObjectForKey(font, $.NSFontAttributeName);
  style.setObjectForKey(color(o.ink), $.NSForegroundColorAttributeName);
  const step = Math.round(o.size * 1.5);
  o.lines.forEach((line, i) => $(line).drawAtPointWithAttributes($.NSMakePoint(o.size, o.height - o.top - (i + 1) * step), style));
  const data = $.NSMutableData.alloc.init;
  const target = $.CGImageDestinationCreateWithData(data, $(o.type), 1, $());
  $.CGImageDestinationAddImage(target, $.CGBitmapContextCreateImage(context), $(o.properties));
  if (!$.CGImageDestinationFinalize(target)) throw new Error("the system could not encode " + o.type);
  data.writeToFileAtomically($(o.out), true);
}`;

export const canDrawPictures = process.platform === "darwin";

/**
 * A real picture with text in it, drawn by macOS. `type` is png, jpeg, heic or gif. `boxes` are
 * `[x, y, width, height, [r, g, b]]` from the top left.
 */
export function drawPicture({ type = "png", width, height, lines = [], size = 32, top = 0, mono = false, dark = false, clear = false, boxes = [], properties = {} }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "luka-draw-"));
  const out = path.join(dir, "picture");
  const options = {
    width, height, lines, size, top, mono, clear, boxes, properties, out,
    type: type === "gif" ? "com.compuserve.gif" : `public.${type}`,
    background: dark ? [24, 24, 28] : [255, 255, 255],
    ink: dark ? [235, 235, 240] : [28, 28, 30]
  };
  try {
    execFileSync("/usr/bin/osascript", ["-l", "JavaScript", "-e", DRAW, JSON.stringify(options)], { stdio: ["ignore", "ignore", "pipe"] });
    return fs.readFileSync(out);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** A phone screenshot of an app that just failed, the way a web error page looks. */
export const CRASH_LINES = [
  "Practice Tracker",
  "Something went wrong",
  "",
  "TypeError: Cannot read properties of",
  "undefined (reading 'minutes')",
  "    at StreakCard (StreakCard.tsx:42:17)",
  "    at renderWithHooks (react-dom.js:1554)",
  "",
  "Try again"
];

const PIXELS = String.raw`
ObjC.import("Foundation"); ObjC.import("CoreGraphics"); ObjC.import("ImageIO"); ObjC.import("AppKit");
function run(argv) {
  const source = $.CGImageSourceCreateWithData($.NSData.dataWithContentsOfFile($(argv[0])), $());
  const props = ObjC.deepUnwrap(ObjC.castRefToObject($.CGImageSourceCopyPropertiesAtIndex(source, 0, $())));
  const rep = $.NSBitmapImageRep.alloc.initWithCGImage($.CGImageSourceCreateImageAtIndex(source, 0, $()));
  const at = JSON.parse(argv[1]).map(([x, y]) => {
    const c = rep.colorAtXY(Math.floor(x * props.PixelWidth), Math.floor(y * props.PixelHeight)).colorUsingColorSpace($.NSColorSpace.sRGBColorSpace);
    return [c.redComponent, c.greenComponent, c.blueComponent].map((v) => Math.round(Number(v) * 255));
  });
  return JSON.stringify({ width: props.PixelWidth, height: props.PixelHeight, orientation: props.Orientation || 1, keys: Object.keys(props), at });
}`;

/** The size, the metadata and some colors of a picture, as macOS sees them. `points` are 0 to 1. */
export function inspectPicture(bytes, points = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "luka-look-"));
  const file = path.join(dir, "picture");
  fs.writeFileSync(file, bytes);
  try {
    return JSON.parse(execFileSync("/usr/bin/osascript", ["-l", "JavaScript", "-e", PIXELS, file, JSON.stringify(points)], { encoding: "utf8" }));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
