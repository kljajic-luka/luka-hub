/* global Buffer, console, process */
// The hub's three optional sounds (ADR 0048 E4): sent, needs you, done. Pure synthesis, no
// samples, no dependencies. Writes three candidate sets (A Glass, B Felt, C Wood) and a
// preview of each:
//
//   node design/sounds/build.mjs /tmp/sounds
//
// Luka picked B "Felt" on 2026-12-11. The shipped files are that set, copied as
//   b-felt-sent.wav      → apps/web/public/sounds/sent.wav
//   b-felt-needs-you.wav → apps/web/public/sounds/needs-you.wav
//   b-felt-done.wav      → apps/web/public/sounds/done.wav
import fs from "node:fs";
import path from "node:path";

const SR = 44100;
const out = process.argv[2] ?? ".";
fs.mkdirSync(out, { recursive: true });

const buf = (seconds) => new Float32Array(Math.ceil(seconds * SR));
const mix = (dst, src, at = 0, gain = 1) => {
  const o = Math.round(at * SR);
  for (let i = 0; i < src.length && o + i < dst.length; i += 1) dst[o + i] += src[i] * gain;
  return dst;
};

/** A struck tone: partials with their own decay, a short raised-cosine attack, optional pitch glide. */
function strike({ freq, dur, attack = 0.004, decay = 0.12, partials = [[1, 1, 1]], glide = 0, glideTime = 0.05 }) {
  const b = buf(dur);
  for (const [ratio, amp, decayMul] of partials) {
    let phase = 0;
    for (let i = 0; i < b.length; i += 1) {
      const t = i / SR;
      const f = freq * ratio * (1 + glide * Math.exp(-t / glideTime));
      phase += (2 * Math.PI * f) / SR;
      const a = t < attack ? 0.5 - 0.5 * Math.cos((Math.PI * t) / attack) : 1;
      b[i] += Math.sin(phase) * amp * a * Math.exp(-t / (decay * decayMul));
    }
  }
  return tail(b);
}

/** Filtered noise burst (one-pole low-pass then high-pass), for breath and wood transients. */
function noise({ dur, lp = 2000, hp = 200, attack = 0.01, decay = 0.05, seed = 7 }) {
  const b = buf(dur);
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const aL = 1 - Math.exp((-2 * Math.PI * lp) / SR);
  const aH = 1 - Math.exp((-2 * Math.PI * hp) / SR);
  let l = 0;
  let h = 0;
  for (let i = 0; i < b.length; i += 1) {
    const t = i / SR;
    l += aL * (rnd() - l);
    h += aH * (l - h);
    const a = t < attack ? 0.5 - 0.5 * Math.cos((Math.PI * t) / attack) : Math.exp(-(t - attack) / decay);
    b[i] = (l - h) * a;
  }
  return tail(b);
}

/** 12 ms fade at the end so nothing clicks. */
function tail(b) {
  const n = Math.min(b.length, Math.round(0.012 * SR));
  for (let i = 0; i < n; i += 1) b[b.length - 1 - i] *= i / n;
  return b;
}

function normalise(b, peak) {
  let m = 0;
  for (const v of b) m = Math.max(m, Math.abs(v));
  if (m > 0) for (let i = 0; i < b.length; i += 1) b[i] = (b[i] / m) * peak;
  return b;
}

function wav(b) {
  const data = Buffer.alloc(44 + b.length * 2);
  data.write("RIFF", 0);
  data.writeUInt32LE(36 + b.length * 2, 4);
  data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(SR, 24);
  data.writeUInt32LE(SR * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write("data", 36);
  data.writeUInt32LE(b.length * 2, 40);
  for (let i = 0; i < b.length; i += 1) data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, b[i])) * 32767), 44 + i * 2);
  return data;
}

const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
// Partials: [frequency ratio, level, decay multiplier].
const GLASS = [[1, 1, 1], [2.76, 0.22, 0.45], [5.4, 0.07, 0.25]];
const FELT = [[1, 1, 1], [2, 0.28, 0.6], [3, 0.08, 0.35]];
const WOOD = [[1, 1, 1], [3.9, 0.18, 0.3], [9.2, 0.05, 0.15]];

const SETS = {
  // A. Glass: small bell-like notes high up, long soft tails. Lightest and clearest.
  "a-glass": {
    sent: () => strike({ freq: hz(86), dur: 0.22, decay: 0.05, partials: GLASS, glide: -0.06, glideTime: 0.03 }),
    "needs-you": () => {
      const b = buf(0.75);
      mix(b, strike({ freq: hz(81), dur: 0.5, decay: 0.14, partials: GLASS }), 0);
      mix(b, strike({ freq: hz(86), dur: 0.6, decay: 0.18, partials: GLASS }), 0.13);
      return b;
    },
    done: () => {
      const b = buf(0.95);
      mix(b, strike({ freq: hz(79), dur: 0.6, decay: 0.16, partials: GLASS }), 0);
      mix(b, strike({ freq: hz(83), dur: 0.7, decay: 0.2, partials: GLASS }), 0.1, 0.9);
      mix(b, strike({ freq: hz(86), dur: 0.8, decay: 0.26, partials: GLASS }), 0.2, 0.85);
      return b;
    }
  },
  // B. Felt: a soft piano-like mallet an octave lower. Warmest, most "instrument".
  "b-felt": {
    sent: () => strike({ freq: hz(72), dur: 0.2, attack: 0.008, decay: 0.045, partials: FELT }),
    "needs-you": () => {
      const b = buf(0.8);
      mix(b, strike({ freq: hz(67), dur: 0.55, attack: 0.008, decay: 0.16, partials: FELT }), 0);
      mix(b, strike({ freq: hz(72), dur: 0.65, attack: 0.008, decay: 0.2, partials: FELT }), 0.15);
      return b;
    },
    done: () => {
      const b = buf(1.0);
      mix(b, strike({ freq: hz(60), dur: 0.9, attack: 0.01, decay: 0.3, partials: FELT }), 0, 0.8);
      mix(b, strike({ freq: hz(67), dur: 0.9, attack: 0.01, decay: 0.3, partials: FELT }), 0.02, 0.7);
      mix(b, strike({ freq: hz(76), dur: 0.9, attack: 0.01, decay: 0.32, partials: FELT }), 0.12, 0.9);
      return b;
    }
  },
  // C. Wood: short dry taps with a breath of air, almost no pitch. Quietest, least musical.
  "c-wood": {
    sent: () => {
      const b = buf(0.14);
      mix(b, strike({ freq: 520, dur: 0.12, attack: 0.002, decay: 0.018, partials: WOOD, glide: 0.25, glideTime: 0.008 }), 0);
      mix(b, noise({ dur: 0.08, lp: 5000, hp: 900, attack: 0.002, decay: 0.012 }), 0, 0.5);
      return b;
    },
    "needs-you": () => {
      const b = buf(0.42);
      const tap = (f, seed) => {
        const t = buf(0.16);
        mix(t, strike({ freq: f, dur: 0.15, attack: 0.002, decay: 0.03, partials: WOOD, glide: 0.2, glideTime: 0.008 }), 0);
        mix(t, noise({ dur: 0.08, lp: 4500, hp: 800, attack: 0.002, decay: 0.012, seed }), 0, 0.4);
        return t;
      };
      mix(b, tap(440, 3), 0);
      mix(b, tap(587, 11), 0.14);
      return b;
    },
    done: () => {
      const b = buf(0.6);
      mix(b, strike({ freq: 392, dur: 0.3, attack: 0.002, decay: 0.045, partials: WOOD, glide: 0.2, glideTime: 0.008 }), 0);
      mix(b, strike({ freq: 587, dur: 0.4, attack: 0.002, decay: 0.07, partials: WOOD, glide: 0.15, glideTime: 0.008 }), 0.11);
      mix(b, noise({ dur: 0.3, lp: 2500, hp: 500, attack: 0.03, decay: 0.08, seed: 5 }), 0.1, 0.25);
      return b;
    }
  }
};

// Levels: sent is the quietest (it happens most), needs-you the most present.
const PEAK = { sent: 0.22, "needs-you": 0.42, done: 0.36 };

for (const [set, sounds] of Object.entries(SETS)) {
  const parts = {};
  for (const [name, make] of Object.entries(sounds)) {
    parts[name] = normalise(make(), PEAK[name]);
    fs.writeFileSync(path.join(out, `${set}-${name}.wav`), wav(parts[name]));
  }
  // One preview per set: sent, sent again, needs you, done, with pauses.
  const preview = buf(5.2);
  mix(preview, parts.sent, 0.3);
  mix(preview, parts.sent, 1.1);
  mix(preview, parts["needs-you"], 2.1);
  mix(preview, parts.done, 3.6);
  fs.writeFileSync(path.join(out, `preview-${set}.wav`), wav(preview));
}
console.log(fs.readdirSync(out).join("\n"));
