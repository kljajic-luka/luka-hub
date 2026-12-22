/* global Buffer */
/**
 * 16 kHz mono 16-bit WAV, the one format every speech model in the bake-off reads.
 * Pure functions on buffers, tested in apps/server/test/sottoBakeoff.test.ts.
 */

export const RATE = 16_000;

/** The samples of a 16 kHz mono 16-bit WAV. Anything else is refused, so no model gets a clip another did not. */
export function readWav(buf) {
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("not a WAV file");
  }
  let at = 12;
  let format;
  while (at + 8 <= buf.length) {
    const id = buf.toString("ascii", at, at + 4);
    const size = buf.readUInt32LE(at + 4);
    const body = at + 8;
    if (id === "fmt ") {
      format = { tag: buf.readUInt16LE(body), channels: buf.readUInt16LE(body + 2), rate: buf.readUInt32LE(body + 4), bits: buf.readUInt16LE(body + 14) };
    } else if (id === "data") {
      if (!format || format.tag !== 1 || format.channels !== 1 || format.rate !== RATE || format.bits !== 16) {
        throw new Error("expected 16 kHz mono 16-bit PCM");
      }
      const end = Math.min(buf.length, body + size);
      const bytes = buf.subarray(body, end - ((end - body) % 2));
      return new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
    }
    at = body + size + (size % 2);
  }
  throw new Error("WAV has no data");
}

export function writeWav(samples) {
  const header = Buffer.alloc(44);
  const bytes = samples.length * 2;
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + bytes, 4);
  header.write("WAVEfmt ", 8, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(bytes, 40);
  return Buffer.concat([header, Buffer.from(samples.buffer, samples.byteOffset, bytes)]);
}

export const seconds = (samples) => samples.length / RATE;

/**
 * One long take from short ones: the clips in order, a pause between them, again from the
 * first until the take is at least `targetSeconds` long. Returns the samples and which clips
 * went in, so the words of the long take are known.
 */
export function joinClips(clips, targetSeconds, pauseSeconds = 0.6) {
  if (!clips.length || clips.every((c) => c.samples.length === 0)) throw new Error("no audio to join");
  const pause = new Int16Array(Math.round(pauseSeconds * RATE));
  const parts = [];
  const ids = [];
  let length = 0;
  for (let i = 0; length < targetSeconds * RATE; i++) {
    const clip = clips[i % clips.length];
    if (parts.length) {
      parts.push(pause);
      length += pause.length;
    }
    parts.push(clip.samples);
    ids.push(clip.id);
    length += clip.samples.length;
  }
  const out = new Int16Array(length);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return { samples: out, ids };
}

/** The loudest sample as a share of full scale, 0 to 1. Near 0 means the microphone gave silence. */
export function peak(samples) {
  let max = 0;
  for (const s of samples) max = Math.max(max, Math.abs(s));
  return max / 32768;
}
