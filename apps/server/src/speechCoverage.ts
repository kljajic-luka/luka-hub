/**
 * Checks a transcript against the audio it came from, so speech the engine skipped is
 * noticed instead of lost (docs/voice-input.md). It only looks at loudness and at the
 * engine's own segment times: cheap, and independent of the model.
 */

export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
}

const FRAME_SECONDS = 0.1;
/** A frame counts as speech above this share of the recording's loud (90th percentile) frames. */
const SPEECH_SHARE = 0.2;
const MIN_SPEECH_RMS = 0.006;
/** Whisper's segment times are rough; speech this close to a segment belongs to it. */
const EDGE_SECONDS = 0.6;
/** Fewer words than this per second of speech means the segment covers more than it wrote down. */
const MIN_WORDS_PER_SECOND = 0.5;
/** Short segments ("Hmm.") are too small to judge by their word rate. */
const MIN_JUDGED_SECONDS = 4;

/** Samples of a 16-bit mono PCM WAV, or undefined for any other layout. */
export function readWavSamples(wav: Buffer): { samples: Int16Array; sampleRate: number } | undefined {
  let offset = 12;
  let sampleRate = 0;
  while (offset + 8 <= wav.length) {
    const id = wav.toString("ascii", offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === "fmt " && body + 16 <= wav.length) {
      const pcm16Mono = wav.readUInt16LE(body) === 1 && wav.readUInt16LE(body + 2) === 1 && wav.readUInt16LE(body + 14) === 16;
      if (!pcm16Mono) return undefined;
      sampleRate = wav.readUInt32LE(body + 4);
    } else if (id === "data") {
      if (!sampleRate) return undefined;
      const count = Math.floor(Math.min(size, wav.length - body) / 2);
      const samples = new Int16Array(count);
      for (let i = 0; i < count; i += 1) samples[i] = wav.readInt16LE(body + i * 2);
      return { samples, sampleRate };
    }
    offset = body + size + (size % 2);
  }
  return undefined;
}

/** One flag per 0.1 s: is somebody speaking (or at least is it as loud as the speech)? */
export function speechFrames(samples: Int16Array, sampleRate: number): boolean[] {
  const size = Math.max(1, Math.round(sampleRate * FRAME_SECONDS));
  const levels: number[] = [];
  for (let start = 0; start + size <= samples.length; start += size) {
    let energy = 0;
    for (let i = start; i < start + size; i += 1) energy += (samples[i] / 32768) ** 2;
    levels.push(Math.sqrt(energy / size));
  }
  const loud = [...levels].sort((a, b) => a - b)[Math.floor(levels.length * 0.9)] ?? 0;
  const threshold = Math.max(MIN_SPEECH_RMS, loud * SPEECH_SHARE);
  return levels.map((level) => level > threshold);
}

export function countWords(text: string): number {
  return text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

/**
 * Seconds of speech with no words to show for it: speech outside every segment, plus
 * segments with far too few words for the speech they span.
 */
export function missedSpeechSeconds(wav: Buffer, segments: TranscriptSegment[]): number {
  const audio = readWavSamples(wav);
  if (!audio) return 0;
  const speech = speechFrames(audio.samples, audio.sampleRate);
  const covered = new Array<boolean>(speech.length).fill(false);
  for (const segment of segments) {
    const words = countWords(segment.text);
    if (words === 0) continue;
    const from = Math.max(0, Math.floor((segment.start - EDGE_SECONDS) / FRAME_SECONDS));
    const to = Math.min(speech.length, Math.ceil((segment.end + EDGE_SECONDS) / FRAME_SECONDS));
    let spoken = 0;
    for (let i = from; i < to; i += 1) if (speech[i]) spoken += FRAME_SECONDS;
    if (spoken >= MIN_JUDGED_SECONDS && words / spoken < MIN_WORDS_PER_SECOND) continue;
    for (let i = from; i < to; i += 1) covered[i] = true;
  }
  const missed = speech.filter((isSpeech, i) => isSpeech && !covered[i]).length;
  return Math.round(missed * FRAME_SECONDS * 10) / 10;
}
