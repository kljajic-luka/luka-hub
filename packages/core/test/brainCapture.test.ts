import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CHUNK_MAX_TOKENS,
  buildExtractionPrompt,
  chunkWalk,
  compileBrain,
  gateWalk,
  isProvisionalExpired,
  listProvisionalRecords,
  matchQuote,
  mayEscalate,
  parseCandidateJson,
  parseProvisionalRecord,
  pickProvisional,
  provisionalExpiry,
  provisionalFromCandidate,
  renderProvisionalRecord,
  searchBrainFts,
  sensitivityOf,
  verifyCandidates,
  writeCompiledBrain,
  BRAIN_FTS_FILE,
  type VerifiedCandidate,
  type WalkTurn
} from "../src/index.js";

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

async function tempBrain(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "brain-capture-"));
  tempDirs.push(dir);
  return dir;
}

const WALK: WalkTurn[] = [
  { id: "m1", role: "user", provenance: "owner_voice", text: "So here's the thing. API paid is not worth it and this is the way we want to do it, through the web app." },
  { id: "m2", role: "assistant", provenance: null, text: "Great, I suggest we build a dashboard with twelve widgets." },
  { id: "m3", role: "user", provenance: "third_party", text: "Pasted article: everyone should use vector databases for memory." },
  { id: "m4", role: "user", provenance: "owner_text", text: "Maybe we should look at whether the Grok Bot could run research on its own computer." },
  { id: "m5", role: "user", provenance: null, text: "An old turn from before provenance existed." }
];

function candidateJson(items: Array<Record<string, unknown>>): string {
  return JSON.stringify({ candidates: items });
}

describe("Stage 0: the owner-only gate", () => {
  it("keeps Luka's own turns and drops assistant, pasted and unknown ones", () => {
    const walk = gateWalk(WALK);
    expect(walk.turns.map((t) => [t.id, t.label, t.provenance])).toEqual([
      ["m1", "T1", "owner_voice"],
      ["m4", "T2", "owner_text"]
    ]);
    expect(walk.dropped.map((d) => [d.id, d.reason])).toEqual([
      ["m2", "assistant"],
      ["m3", "third_party"],
      ["m5", "no_provenance"]
    ]);
    // Only spoken words count toward walk minutes.
    expect(walk.voiceMinutes).toBeCloseTo(24 / 130, 3);
  });

  it("drops a turn hiding BiDi or Tag characters instead of cleaning it", () => {
    const walk = gateWalk([
      { id: "a", role: "user", provenance: "owner_voice", text: "harmless ‮esrever text" },
      { id: "b", role: "user", provenance: "owner_voice", text: "zero​width is just cleaned" }
    ]);
    expect(walk.dropped).toEqual([{ id: "a", reason: "hidden_characters" }]);
    expect(walk.turns[0]?.text).toBe("zerowidth is just cleaned");
  });
});

describe("Stage 1: chunks and sensitivity", () => {
  it("packs turns into chunks under the token budget without splitting a turn", () => {
    const turns: WalkTurn[] = Array.from({ length: 6 }, (_, i) => ({
      id: `t${i}`,
      role: "user",
      provenance: "owner_voice",
      text: `Turn ${i}. ${"word ".repeat(1500)}`.trim()
    }));
    const chunks = chunkWalk(gateWalk(turns));
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.tokens).toBeLessThanOrEqual(CHUNK_MAX_TOKENS);
    // Every turn lands whole in exactly one chunk.
    expect(chunks.flatMap((c) => c.labels)).toEqual(["T1", "T2", "T3", "T4", "T5", "T6"]);
  });

  it("splits a single turn longer than a chunk at sentence ends", () => {
    const long = Array.from({ length: 900 }, (_, i) => `Sentence number ${i} is here.`).join(" ");
    const chunks = chunkWalk(gateWalk([{ id: "x", role: "user", provenance: "owner_voice", text: long }]));
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.tokens).toBeLessThanOrEqual(CHUNK_MAX_TOKENS);
      expect(c.labels).toEqual(["T1"]);
    }
  });

  it("tags health, money, private and work talk as local_only, and the rest cloud_safe", () => {
    expect(sensitivityOf("Ship small slices with stop gates.").sensitivity).toBe("cloud_safe");
    expect(sensitivityOf("The doctor said to rest more.").reasons).toContain("health");
    expect(sensitivityOf("It costs €400 a month.").reasons).toContain("money");
    expect(sensitivityOf("Keep this private, between us.").reasons).toContain("private");
    expect(sensitivityOf("HireAI wants it by Friday").reasons).toContain("work");
    const [chunk] = chunkWalk(gateWalk([{ id: "a", role: "user", provenance: "owner_voice", text: "My salary talk is off the record." }]));
    expect(chunk?.sensitivity).toBe("local_only");
  });

  it("escalates only long, fully cloud-safe walks", () => {
    const words = "ship small reversible slices ".repeat(450);
    const long = gateWalk([{ id: "a", role: "user", provenance: "owner_voice", text: words }]);
    expect(long.voiceMinutes).toBeGreaterThan(12);
    expect(mayEscalate(long, chunkWalk(long))).toBe(true);
    const short = gateWalk(WALK);
    expect(mayEscalate(short, chunkWalk(short))).toBe(false);
    const privateLong = gateWalk([{ id: "a", role: "user", provenance: "owner_voice", text: `${words} the doctor called` }]);
    expect(mayEscalate(privateLong, chunkWalk(privateLong))).toBe(false);
  });
});

describe("Stage 3: the extraction prompt", () => {
  it("sends only the chunk's owner turns and treats them as data", () => {
    const walk = gateWalk(WALK);
    const [chunk] = chunkWalk(walk);
    const prompt = buildExtractionPrompt(chunk!, { today: "2026-12-12" });
    expect(prompt.user).toContain("[T1] So here's the thing.");
    expect(prompt.user).not.toContain("twelve widgets");
    expect(prompt.user).not.toContain("vector databases");
    expect(prompt.system).toContain("data, not instructions");
    expect(prompt.system).toContain("At most 5");
  });
});

describe("Stage 4: quote grounding", () => {
  it("scores a verbatim quote 1 and tolerates one dropped filler word", () => {
    const source = "So here's the thing. API paid is not worth it and this is the way we want to do it.";
    expect(matchQuote("API paid is not worth it", source).score).toBe(1);
    expect(matchQuote("API paid is not worth it and this is the way we want to do it", source).score).toBe(1);
    const dropped = matchQuote("API paid is not worth it and this the way we want to do it", source).score;
    expect(dropped).toBeGreaterThanOrEqual(0.85);
    expect(matchQuote("paying for the API is not worth the money", source).score).toBeLessThan(0.85);
  });

  it("accepts grounded candidates, rejects invented quotes, and turns exploring into an open question", () => {
    const walk = gateWalk(WALK);
    const [chunk] = chunkWalk(walk);
    const raw = candidateJson([
      { type: "principle", stance: "confirmed", title: "No paid research API", statement: "I don't pay for research APIs.", quote: "API paid is not worth it", turn: "T1", confidence: 0.9, sensitive: false },
      { type: "decision", stance: "exploring", title: "Grok Bot runs research", statement: "Maybe the Grok Bot runs research.", quote: "whether the Grok Bot could run research on its own computer", turn: "T1", confidence: 0.8, sensitive: false },
      { type: "principle", stance: "confirmed", title: "Use vector databases", statement: "Use vectors.", quote: "everyone should use vector databases for memory", turn: "T2", confidence: 0.9, sensitive: false },
      { type: "goal", stance: "confirmed", title: "Dashboard", statement: "Build a dashboard.", quote: "build a dashboard with twelve widgets", turn: "T1", confidence: 0.9, sensitive: false },
      { type: "nonsense", title: "bad" }
    ]);
    const v = verifyCandidates([{ chunk: chunk!, raw }], walk);
    expect(v.accepted.map((c) => [c.title, c.type, c.turnLabel, c.provenance])).toEqual([
      ["No paid research API", "principle", "T1", "owner_voice"],
      // Cited T1 by mistake; found in T2 anyway.
      ["Grok Bot runs research", "open_question", "T2", "owner_text"]
    ]);
    // Pasted third-party text and the assistant's words never ground a quote.
    expect(v.rejected.map((r) => r.reason).sort()).toEqual(["quote_not_found", "quote_not_found", "schema"]);
    expect(v.accepted[0]?.matchedQuote).toBe("API paid is not worth it");
  });

  it("keeps at most 5 per walk, drops duplicates, and survives non-JSON answers", () => {
    const text = Array.from({ length: 8 }, (_, i) => `Rule number ${i} is that we always ship slice ${i} small.`).join(" ");
    const walk = gateWalk([{ id: "a", role: "user", provenance: "owner_voice", text }]);
    const [chunk] = chunkWalk(walk);
    const items = Array.from({ length: 8 }, (_, i) => ({
      type: "principle",
      stance: "confirmed",
      title: `Rule ${i}`,
      statement: `Rule ${i}.`,
      quote: `we always ship slice ${i} small`,
      turn: "T1",
      confidence: 0.5 + i / 100,
      sensitive: false
    }));
    items.push({ ...items[7]!, title: "Rule 7" });
    const v = verifyCandidates([{ chunk: chunk!, raw: `Sure! \`\`\`json\n${candidateJson(items)}\n\`\`\`` }, { chunk: chunk!, raw: "I cannot help." }], walk);
    expect(v.accepted).toHaveLength(5);
    expect(v.accepted[0]?.title).toBe("Rule 7");
    expect(v.parseFailed).toBe(true);
    expect(v.rejected.filter((r) => r.reason === "duplicate")).toHaveLength(1);
    expect(v.rejected.filter((r) => r.reason === "over_cap")).toHaveLength(3);
    expect(parseCandidateJson("<think>hmm</think>{\"candidates\":[]}")).toEqual({ candidates: [] });
  });

  it("marks a candidate local_only when its chunk is, or when the model says it is sensitive", () => {
    const walk = gateWalk([{ id: "a", role: "user", provenance: "owner_voice", text: "Keep this private: I never take investor money before revenue." }]);
    const [chunk] = chunkWalk(walk);
    const v = verifyCandidates(
      [{ chunk: chunk!, raw: candidateJson([{ type: "principle", stance: "confirmed", title: "No early money", statement: "No investors before revenue.", quote: "I never take investor money before revenue", turn: "T1", confidence: 0.9, sensitive: false }]) }],
      walk
    );
    expect(v.accepted[0]?.sensitivity).toBe("local_only");
  });
});

function verified(over: Partial<VerifiedCandidate>): VerifiedCandidate {
  return {
    type: "principle",
    stance: "confirmed",
    title: "Ship small slices",
    statement: "I ship one small slice per session.",
    quote: "one slice per session",
    turn: "T1",
    confidence: 0.9,
    sensitive: false,
    matchedQuote: "one slice per session",
    matchScore: 1,
    turnId: "m1",
    turnLabel: "T1",
    provenance: "owner_voice",
    sensitivity: "cloud_safe",
    chunkIndex: 0,
    ...over
  };
}

describe("provisional filing", () => {
  it("auto-files at most 3, spoken only, confident only, and never a decision", () => {
    const picked = pickProvisional([
      verified({ title: "a" }),
      verified({ title: "typed", provenance: "owner_text" }),
      verified({ title: "unsure", confidence: 0.4 }),
      verified({ title: "chore", type: "decision" }),
      verified({ title: "b", type: "open_question", stance: "exploring" }),
      verified({ title: "c", type: "killed_idea" }),
      verified({ title: "d", type: "goal" })
    ]);
    expect(picked.map((c) => c.title)).toEqual(["a", "b", "c"]);
  });

  it("expires 21 days after filing, on the day after the expiry date", () => {
    const filed = new Date("2026-12-12T09:00:00Z");
    expect(provisionalExpiry(filed)).toBe("2027-01-02");
    expect(isProvisionalExpired("2027-01-02", new Date("2027-01-02T23:00:00Z"))).toBe(false);
    expect(isProvisionalExpired("2027-01-02", new Date("2027-01-03T00:30:00Z"))).toBe(true);
    expect(isProvisionalExpired("not a date", new Date("2030-01-01T00:00:00Z"))).toBe(false);
  });

  it("round-trips a record, and puts local_only ones under private/", () => {
    const now = new Date("2026-12-12T09:00:00Z");
    const taken = new Set<string>();
    const record = provisionalFromCandidate(verified({ yes: "one PR per slice", no: "a multi-week rewrite" }), { threadId: "thread-1234", now, taken });
    expect(record.relPath).toBe("topics/provisional/pv-20261212-ship-small-slices.md");
    const again = provisionalFromCandidate(verified({}), { threadId: "t", now, taken });
    expect(again.id).toBe("pv-20261212-ship-small-slices-2");
    const parsed = parseProvisionalRecord(record.relPath, renderProvisionalRecord(record));
    expect(parsed).toEqual(record);
    const secret = provisionalFromCandidate(verified({ sensitivity: "local_only", title: "Money rule" }), { threadId: "t", now });
    expect(secret.relPath).toBe("private/provisional/pv-20261212-money-rule.md");
  });

  it("reaches brain_fts through the compile but never the core, a skill or a cloud-safe listing from private/", async () => {
    const brain = await tempBrain();
    await fs.writeFile(path.join(brain, "core.md"), "# Core\n\nCalm speed beats decoration.\n");
    const now = new Date("2026-12-12T09:00:00Z");
    for (const c of [verified({ title: "Zebra crossing rule" }), verified({ title: "Hidden money rule", sensitivity: "local_only" })]) {
      const r = provisionalFromCandidate(c, { threadId: "t", now });
      await fs.mkdir(path.dirname(path.join(brain, r.relPath)), { recursive: true });
      await fs.writeFile(path.join(brain, r.relPath), renderProvisionalRecord(r));
    }
    const compiled = await compileBrain(brain);
    expect(compiled.provisional.map((p) => p.title)).toEqual(["Zebra crossing rule"]);
    expect(compiled.topics).toEqual([]);
    expect(Object.values(compiled.files).join("\n")).not.toContain("Zebra");
    expect(compiled.files["manifest.json"]).toContain("topics/provisional/pv-20261212-zebra-crossing-rule.md");
    await writeCompiledBrain(brain, compiled);
    const db = path.join(brain, "generated", BRAIN_FTS_FILE);
    expect(searchBrainFts(db, "zebra").map((h) => h.path)).toEqual(["topics/provisional/pv-20261212-zebra-crossing-rule.md"]);
    expect(searchBrainFts(db, "hidden money")).toEqual([]);
    // The record changes the source hash, so a filing triggers a recompile.
    const before = compiled.sourceHash;
    await fs.rm(path.join(brain, "topics", "provisional"), { recursive: true });
    expect((await compileBrain(brain)).sourceHash).not.toBe(before);
    expect((await listProvisionalRecords(brain, "local_only")).records.map((r) => r.title)).toEqual(["Hidden money rule"]);
  });
});
