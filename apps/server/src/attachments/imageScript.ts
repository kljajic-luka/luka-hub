/**
 * What every script that hands out a picture needs: drawing without metadata, encoding, and the
 * small still copy of `runFiles/` (ADR 0082). Needs CoreGraphics and ImageIO.
 */
export const PIXEL_SCRIPT = String.raw`
function refuse(reason) { const error = new Error(reason); error.reason = reason; throw error; }
const sizeOf = (image) => ({ width: Number($.CGImageGetWidth(image)), height: Number($.CGImageGetHeight(image)) });
/** The kinds of CGImageAlphaInfo that can hold transparent pixels. */
const isClear = (image) => [1, 2, 3, 4, 7].includes(Number($.CGImageGetAlphaInfo(image)) & 31);

/** Draws the pixels into a plain sRGB picture. Only pixels come along, so no metadata of the original can. */
function redraw(image, width, height, clear) {
  const space = $.CGColorSpaceCreateWithName($.kCGColorSpaceSRGB);
  const context = $.CGBitmapContextCreate($(), width, height, 8, 0, space, clear ? 1 : 5);
  const all = $.CGRectMake(0, 0, width, height);
  if (!clear) {
    $.CGContextSetRGBFillColor(context, 1, 1, 1, 1);
    $.CGContextFillRect(context, all);
  }
  $.CGContextSetInterpolationQuality(context, 3);
  $.CGContextDrawImage(context, all, image);
  return $.CGBitmapContextCreateImage(context);
}

function encode(image, type, quality) {
  const out = $.NSMutableData.alloc.init;
  const target = $.CGImageDestinationCreateWithData(out, $(type), 1, $());
  const options = $.NSMutableDictionary.dictionary;
  options.setObjectForKey($.NSNumber.numberWithDouble(quality), "kCGImageDestinationLossyCompressionQuality");
  $.CGImageDestinationAddImage(target, image, options);
  if (!$.CGImageDestinationFinalize(target)) refuse("malformed");
  return out;
}
const base64 = (data) => ObjC.unwrap(data.base64EncodedStringWithOptions(0));

/** The pixels of a tiny copy, as base64. */
function pixelsOf(image, width, height, clear) {
  const tiny = redraw(image, width, height, clear);
  return base64(ObjC.castRefToObject($.CGDataProviderCopyData($.CGImageGetDataProvider(tiny))));
}

/** Most screenshots can hold transparency and have none. */
function seeThrough(image) {
  const context = $.CGBitmapContextCreate($(), 64, 64, 8, 64, $(), 7);
  $.CGContextDrawImage(context, $.CGRectMake(0, 0, 64, 64), image);
  const alpha = $.CGDataProviderCopyData($.CGImageGetDataProvider($.CGBitmapContextCreateImage(context)));
  // 64 x 64 bytes of 255.
  return !/^\/{5461}w==$/.test(base64(ObjC.castRefToObject(alpha)));
}

/** The average colour, as #rrggbb. */
function tintOf(image) {
  const code = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const n = pixelsOf(image, 1, 1, false).slice(0, 4).split("").reduce((sum, c) => sum * 64 + code.indexOf(c), 0);
  return "#" + n.toString(16).padStart(6, "0");
}

/** The picture in at most "stillBytes", as sharp and large as that allows. */
function still(image, o) {
  const full = sizeOf(image);
  const clear = isClear(image) && seeThrough(image);
  for (let scale = 1; ; scale *= 0.8) {
    const width = Math.max(1, Math.round(full.width * scale));
    const height = Math.max(1, Math.round(full.height * scale));
    const small = redraw(image, width, height, clear);
    for (const quality of clear ? [1] : [0.82, 0.7, 0.58]) {
      const data = encode(small, clear ? "public.png" : "public.jpeg", quality);
      if (Number(data.length) > o.stillBytes) continue;
      return { mime: clear ? "image/png" : "image/jpeg", tint: clear ? null : tintOf(small), data: base64(data) };
    }
    if (Math.max(width, height) < 32) refuse("too_heavy");
  }
}
`;

/**
 * The part of image preparation that only macOS can do (ADR 0064 decision 11): ImageIO decodes
 * and encodes, Vision reads text. Both come with the system, so nothing is installed. The script
 * runs through `osascript` in the sandbox of `isolated.ts`: the picture comes in on stdin, one
 * line of JSON goes out, and nothing touches the disk or the network.
 *
 * It is a string because it is JavaScript for another runtime: there is no Node in there.
 */
export const IMAGE_SCRIPT = PIXEL_SCRIPT + String.raw`
ObjC.import("Foundation"); ObjC.import("CoreGraphics"); ObjC.import("ImageIO"); ObjC.import("Vision");

/** The main picture of the file. Only its header is read here: nothing is decoded yet. */
function open(o) {
  const data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
  const source = $.CGImageSourceCreateWithData(data, $());
  const frames = Number($.CGImageSourceGetCount(source));
  if (!(frames > 0)) refuse("malformed");
  const type = ObjC.unwrap(ObjC.castRefToObject($.CGImageSourceGetType(source)));
  const index = type === "public.heic" || type === "public.heif" ? Number($.CGImageSourceGetPrimaryImageIndex(source)) : 0;
  const props = ObjC.deepUnwrap(ObjC.castRefToObject($.CGImageSourceCopyPropertiesAtIndex(source, index, $()))) || {};
  const stored = { width: Number(props.PixelWidth), height: Number(props.PixelHeight) };
  if (!(stored.width > 0 && stored.height > 0)) refuse("malformed");
  if (stored.width * stored.height > o.maxPixels) refuse("too_many_pixels");
  const turned = Number(props.Orientation || 1) >= 5;
  return {
    source, index,
    width: turned ? stored.height : stored.width,
    height: turned ? stored.width : stored.height,
    animated: frames > 1 && (type === "com.compuserve.gif" || type === "org.webmproject.webp" || type === "public.png")
  };
}

/** Decodes the picture upright, at most "edge" pixels long. ImageIO never makes it larger. */
function decode(file, edge) {
  const options = $.NSMutableDictionary.dictionary;
  options.setObjectForKey($.NSNumber.numberWithBool(true), "kCGImageSourceCreateThumbnailFromImageAlways");
  options.setObjectForKey($.NSNumber.numberWithBool(true), "kCGImageSourceCreateThumbnailWithTransform");
  options.setObjectForKey($.NSNumber.numberWithInt(edge), "kCGImageSourceThumbnailMaxPixelSize");
  const image = $.CGImageSourceCreateThumbnailAtIndex(file.source, file.index, options);
  if (!(Number($.CGImageGetWidth(image)) > 0)) refuse("malformed");
  return image;
}

/** A copy for a model and a small one for the tile, from one decode. */
function prepare(o) {
  const file = open(o);
  const image = decode(file, o.copyEdge);
  const size = sizeOf(image);
  const clear = o.mayBeClear && isClear(image);
  let copy = null;
  let mime = "image/png";
  // Screenshots stay sharp as PNG. Photos, and a PNG too large to send, become JPEG.
  if (o.lossless || clear) copy = encode(redraw(image, size.width, size.height, clear), "public.png", 1);
  if (!copy || Number(copy.length) > o.copyBytes) {
    const flat = redraw(image, size.width, size.height, false);
    mime = "image/jpeg";
    for (const quality of [0.88, 0.75, 0.6]) {
      copy = encode(flat, "public.jpeg", quality);
      if (Number(copy.length) <= o.copyBytes) break;
    }
  }
  const scale = Math.min(1, o.thumbEdge / Math.max(size.width, size.height), Math.max(o.thumbShort / Math.min(size.width, size.height), 0));
  const thumb = redraw(image, Math.max(1, Math.round(size.width * scale)), Math.max(1, Math.round(size.height * scale)), false);
  return {
    ok: true, width: file.width, height: file.height, animated: file.animated,
    copy: { width: size.width, height: size.height, mime, data: base64(copy) },
    thumb: base64(encode(thumb, "public.jpeg", 0.8))
  };
}

/** The still copy of a file's picture. A very tall one keeps its width, so its middle stays readable. */
function stillCopy(o) {
  const file = open(o);
  const long = Math.max(file.width, file.height);
  const scale = Math.min(1, o.stillMax / long, Math.max(o.stillEdge / long, o.stillShort / Math.min(file.width, file.height)));
  return { ok: true, width: file.width, height: file.height, ...still(decode(file, Math.max(1, Math.round(long * scale))), o) };
}

/**
 * A square around a spot, "x" and "y" in percent of the upright picture, with a ring on the spot.
 * Near an edge the square stays inside the picture, so the ring is not in its middle.
 */
function crop(o) {
  const file = open(o);
  const side = Math.max(o.cropLeast, Math.min(file.width, file.height) * o.cropShare);
  const scale = Math.min(1, o.cropEdge / Math.min(side, Math.max(file.width, file.height)));
  const image = decode(file, Math.max(1, Math.round(Math.max(file.width, file.height) * scale)));
  const full = sizeOf(image);
  const width = Math.min(full.width, Math.round(side * scale));
  const height = Math.min(full.height, Math.round(side * scale));
  const spot = { x: (o.x / 100) * full.width, y: (o.y / 100) * full.height };
  const from = (at, size, all) => Math.round(Math.min(all - size, Math.max(0, at - size / 2)));
  const left = from(spot.x, width, full.width);
  const top = from(spot.y, height, full.height);
  const piece = $.CGImageCreateWithImageInRect(image, $.CGRectMake(left, top, width, height));
  const context = $.CGBitmapContextCreate($(), width, height, 8, 0, $.CGColorSpaceCreateWithName($.kCGColorSpaceSRGB), 5);
  $.CGContextSetRGBFillColor(context, 1, 1, 1, 1);
  $.CGContextFillRect(context, $.CGRectMake(0, 0, width, height));
  $.CGContextDrawImage(context, $.CGRectMake(0, 0, width, height), piece);
  // White around magenta is seen on every picture. The middle stays free: it is what he means.
  const r = Math.max(8, Math.min(width, height) * 0.05);
  const ring = $.CGRectMake(spot.x - left - r, height - (spot.y - top) - r, r * 2, r * 2);
  for (const [line, green] of [[r * 0.5, 1], [r * 0.25, 0]]) {
    $.CGContextSetRGBStrokeColor(context, 1, green, green ? 1 : 0.6, 1);
    $.CGContextSetLineWidth(context, line);
    $.CGContextStrokeEllipseInRect(context, ring);
  }
  return { ok: true, width, height, data: base64(encode($.CGBitmapContextCreateImage(context), "public.png", 1)) };
}

function readPiece(image) {
  const request = $.VNRecognizeTextRequest.alloc.init;
  request.recognitionLevel = 0;
  // A spelling correction would "fix" names, paths and codes.
  request.usesLanguageCorrection = false;
  request.automaticallyDetectsLanguage = true;
  const handler = $.VNImageRequestHandler.alloc.initWithCGImageOptions(image, $.NSDictionary.dictionary);
  if (!handler.performRequestsError($.NSArray.arrayWithObject(request), $())) refuse("unavailable");
  return ObjC.unwrap(request.results) || [];
}

/**
 * Text with its place, in pixels from the top left. Vision finds nothing at all in a very tall
 * picture, so that one is read in overlapping pieces, and each line counts in the piece its
 * middle is in.
 */
function text(o) {
  const file = open(o);
  const scale = Math.min(1, Math.sqrt(o.textPixels / (file.width * file.height)));
  const image = decode(file, Math.max(1, Math.floor(Math.max(file.width, file.height) * scale)));
  const size = sizeOf(image);
  const tall = size.height > size.width * 2.5;
  const step = tall ? Math.max(400, Math.round(size.width * 0.8)) : size.height;
  const overlap = tall ? Math.round(step * 0.12) : 0;
  const found = [];
  for (let from = 0; from < size.height; from += step) {
    const top = Math.max(0, from - overlap);
    const height = Math.min(size.height, from + step + overlap) - top;
    const piece = tall ? $.CGImageCreateWithImageInRect(image, $.CGRectMake(0, top, size.width, height)) : image;
    for (const observation of readPiece(piece)) {
      const best = observation.topCandidates(1);
      if (Number(best.count) === 0) continue;
      const box = observation.boundingBox;
      const y = top + (1 - Number(box.origin.y) - Number(box.size.height)) * height;
      const h = Number(box.size.height) * height;
      const middle = y + h / 2;
      if (tall && (middle < from || middle >= from + step)) continue;
      found.push({
        text: ObjC.unwrap(best.objectAtIndex(0).string), sure: Number(best.objectAtIndex(0).confidence),
        x: Math.round(Number(box.origin.x) * size.width), y: Math.round(y), w: Math.round(Number(box.size.width) * size.width), h: Math.round(h)
      });
    }
  }
  return { ok: true, width: file.width, height: file.height, animated: file.animated, found };
}

/**
 * Reads a small picture of its own. macOS builds its text models the first time they are used,
 * about half a minute, once for each version of macOS. The part that reads letters is only built
 * when there are letters, so the picture holds words.
 */
function wake(o) {
  ObjC.import("CoreText");
  const space = $.CGColorSpaceCreateWithName($.kCGColorSpaceSRGB);
  const context = $.CGBitmapContextCreate($(), 900, 80 * (o.words.length + 1), 8, 0, space, 5);
  $.CGContextSetRGBFillColor(context, 1, 1, 1, 1);
  $.CGContextFillRect(context, $.CGRectMake(0, 0, 900, 80 * (o.words.length + 1)));
  const style = $.NSMutableDictionary.dictionary;
  style.setObjectForKey($.CTFontCreateWithName($("Helvetica"), 40, null), $("NSFont"));
  o.words.forEach((words, i) => {
    $.CGContextSetTextPosition(context, 40, 80 * (i + 1));
    $.CTLineDraw($.CTLineCreateWithAttributedString($.CFAttributedStringCreate(null, $(words), style)), context);
  });
  return { ok: readPiece($.CGBitmapContextCreateImage(context)).length > 0, reason: "unavailable" };
}

function run(argv) {
  const o = JSON.parse(argv[0]);
  try {
    return JSON.stringify(o.job === "wake" ? wake(o) : o.job === "text" ? text(o) : o.job === "still" ? stillCopy(o) : o.job === "crop" ? crop(o) : prepare(o));
  } catch (error) {
    return JSON.stringify({ ok: false, reason: error.reason || "malformed" });
  }
}
`;
