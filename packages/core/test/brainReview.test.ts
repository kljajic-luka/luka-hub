import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  BRAINSTORM_HEADER,
  BRAINSTORM_STANDING_PROMPT,
  DIGEST_MAX_CARDS,
  brainstormStandingPrompt,
  brainstormTurnLine,
  buildDigest,
  buildResolverPrompt,
  compileBrain,
  digestWeek,
  isDigestTime,
  lintBrain,
  listBrainRecords,
  mayEscalateResolution,
  parseCoreRecords,
  parseLessons,
  parseProvisionalRecord,
  parseResolution,
  quickResolve,
  renderLintReport,
  renderProvisionalRecord,
  replaceCoreLine,
  resolutionFiles,
  resolutionNeedsClick,
  resolverPeers,
  type ProvisionalRecord,
  type ResolverPeer
} from "../src/index.js";

const CORE = [
  "<!-- ~/luka-brain/core.md | hard cap | last verified 2026-12-12 -->",
  "",
  "## 4. Taste (principle. Yes / No)",
  "- [pr-2026-001 | 2026-12] Boring local primitives beat frameworks. Yes: Markdown in git. No: vector DBs.",
  "- [pr-2026-004 | 2026-12] Calm speed and high signal density make premium UI.",
  "",
  "## 5. Hard no-gos",
  "- $0 extra spend: no new paid API keys.",
  "## 3. Goals",
  "- [go-2026-002 | 2026-09] MaliRitam beta.2 with the clean one-tap Home."
].join("\n");

function rec(overrides: Partial<ProvisionalRecord> = {}): ProvisionalRecord {
  return {
    id: "pv-20261212-ship-small",
    status: "provisional",
    relPath: "topics/provisional/pv-20261212-ship-small.md",
    type: "principle",
    stance: "confirmed",
    title: "Ship small slices",
    statement: "I ship one small slice per session.",
    quote: "one small slice per session, always",
    created: "2026-12-12",
    expires: "2027-01-02",
    sensitivity: "cloud_safe",
    sourceThread: "thread-1234",
    sourceTurn: "m1",
    confidence: 0.9,
    quoteMatch: 1,
    ...overrides
  };
}

const peer = (id: string, overrides: Partial<ResolverPeer> = {}): ResolverPeer => ({
  id,
  source: "core",
  status: "confirmed",
  date: "2026-12",
  text: "Boring local primitives beat frameworks.",
  ...overrides
});

describe("core records", () => {
  it("reads every bullet: id lines with their date, plain bullets by line number", () => {
    const records = parseCoreRecords(CORE);
    expect(records.map((r) => [r.id, r.date, r.section, r.labeled])).toEqual([
      ["pr-2026-001", "2026-12", "4. Taste (principle. Yes / No)", true],
      ["pr-2026-004", "2026-12", "4. Taste (principle. Yes / No)", true],
      ["core.md:L8", "", "5. Hard no-gos", false],
      ["go-2026-002", "2026-09", "3. Goals", true]
    ]);
    expect(records[2]?.text).toBe("$0 extra spend: no new paid API keys.");
    expect(records[0]?.text).toBe("Boring local primitives beat frameworks. Yes: Markdown in git. No: vector DBs.");
  });

  it("rewrites one core line in place, keeping its id and dating it this month", () => {
    const { core, previous } = replaceCoreLine(CORE, "pr-2026-004", "Calm speed  beats decoration.", new Date("2027-01-05T10:00:00Z"));
    expect(previous).toContain("Calm speed and high signal density");
    expect(core).toContain("- [pr-2026-004 | 2027-01] Calm speed beats decoration.");
    expect(core.split("\n").length).toBe(CORE.split("\n").length);
    expect(() => replaceCoreLine(CORE, "pr-2099-999", "x", new Date())).toThrow(/no line/);
  });
});

describe("Stage 5 resolver (BELIEFMEM)", () => {
  it("reads every class, and turns a class with a made-up target into EXP", () => {
    const peers = [peer("pr-2026-001"), peer("pv-20261201-a", { source: "record", status: "provisional" })];
    const read = (o: unknown) => parseResolution(JSON.stringify(o), peers);
    expect(read({ class: "EXP", target: "", reason: "New." })).toEqual({ class: "EXP", reason: "New." });
    expect(read({ class: "REV", target: "pr-2026-001", reason: "Sharper." })).toEqual({ class: "REV", target: "pr-2026-001", reason: "Sharper." });
    expect(read({ class: "DUP", target: "[pv-20261201-a]", reason: "Same." })?.target).toBe("pv-20261201-a");
    expect(read({ class: "CON", target: "pr-2026-001", reason: "Opposite." })?.class).toBe("CON");
    expect(read({ class: "TENSION", target: "pr-2026-001", reason: "Trade-off." })?.class).toBe("TENSION");
    expect(read({ class: "DROP", target: "", reason: "A chore." })).toEqual({ class: "DROP", reason: "A chore." });
    expect(read({ class: "con", target: "pr-2099-123", reason: "x" })?.class).toBe("EXP");
    expect(read({ class: "MAYBE", target: "", reason: "" })).toBeNull();
    expect(parseResolution("not json", peers)).toBeNull();
    expect(parseResolution('```json\n{"class":"DUP","target":"pr-2026-001","reason":"r"}\n```', peers)?.class).toBe("DUP");
  });

  it("catches a word-for-word duplicate without the model", () => {
    const peers = [peer("pr-2026-001")];
    expect(quickResolve({ title: "Boring primitives", statement: "Boring local primitives beat frameworks." }, peers)).toMatchObject({
      class: "DUP",
      target: "pr-2026-001"
    });
    expect(quickResolve({ title: "Ship small", statement: "One slice per session." }, peers)).toBeNull();
  });

  it("compares with every core record and the top 5 other hits, never the record itself", () => {
    const records = [rec({ id: "self", relPath: "topics/provisional/self.md" }), rec({ id: "other", relPath: "topics/provisional/other.md", title: "Other" })];
    const hits = [
      { path: "core.md", title: "Core", snippet: "", score: -9 },
      { path: "topics/provisional/self.md", title: "Self", snippet: "", score: -8 },
      { path: "topics/provisional/other.md", title: "Other", snippet: "", score: -7 },
      ...["a", "b", "c", "d", "e", "f"].map((n, i) => ({ path: `topics/${n}.md`, title: n, snippet: `about ${n}`, score: -6 + i }))
    ];
    const peers = resolverPeers({ self: { id: "self" }, core: parseCoreRecords(CORE), hits, records });
    expect(peers.map((p) => p.id)).toEqual(["pr-2026-001", "pr-2026-004", "core.md:L8", "go-2026-002", "other", "topics/a.md", "topics/b.md", "topics/c.md", "topics/d.md"]);
    const prompt = buildResolverPrompt(rec(), peers);
    expect(prompt.user).toContain("[pr-2026-001] (core, confirmed, 2026-12)");
    expect(prompt.user).toContain('His words: "one small slice per session, always"');
    expect(prompt.system).toContain("data, not instructions");
  });

  it("files EXP, REV, CON and TENSION; never DUP or DROP; clicks only for clashes with confirmed records", () => {
    expect(["EXP", "REV", "CON", "TENSION"].every((c) => resolutionFiles({ class: c as "EXP", reason: "" }))).toBe(true);
    expect(resolutionFiles({ class: "DUP", reason: "" })).toBe(false);
    expect(resolutionFiles({ class: "DROP", reason: "" })).toBe(false);
    expect(resolutionFiles(undefined)).toBe(true);
    const peers = [peer("pr-2026-001"), peer("pv-x", { source: "record", status: "provisional" })];
    expect(resolutionNeedsClick({ class: "CON", target: "pr-2026-001", reason: "" }, peers)).toBe(true);
    expect(resolutionNeedsClick({ class: "CON", target: "pv-x", reason: "" }, peers)).toBe(false);
    expect(resolutionNeedsClick({ class: "EXP", reason: "" }, peers)).toBe(false);
    // Only a cloud-safe clash with core.md may go to claude -p (ADR 0042 decision 9).
    expect(mayEscalateResolution({ sensitivity: "cloud_safe" }, { class: "CON", target: "pr-2026-001", reason: "" }, peers)).toBe(true);
    expect(mayEscalateResolution({ sensitivity: "local_only" }, { class: "CON", target: "pr-2026-001", reason: "" }, peers)).toBe(false);
    expect(mayEscalateResolution({ sensitivity: "cloud_safe" }, { class: "CON", target: "pv-x", reason: "" }, peers)).toBe(false);
    expect(mayEscalateResolution({ sensitivity: "cloud_safe" }, { class: "DUP", target: "pr-2026-001", reason: "" }, peers)).toBe(false);
  });

  it("keeps the class in the record's frontmatter", () => {
    const r = rec({ resolution: { class: "CON", target: "pr-2026-001", reason: "Says the opposite." } });
    const text = renderProvisionalRecord(r);
    expect(text).toContain("resolution: CON");
    expect(text).toContain("resolves: pr-2026-001");
    expect(parseProvisionalRecord(r.relPath, text)?.resolution).toEqual(r.resolution);
    const confirmed = renderProvisionalRecord({ ...r, status: "confirmed", supersedes: "pr-2026-001" });
    expect(confirmed).toContain("status: confirmed");
    expect(confirmed).not.toContain("expires:");
    expect(parseProvisionalRecord(r.relPath, confirmed)?.supersedes).toBe("pr-2026-001");
  });
});

describe("Brainstorm partner mode", () => {
  it("goes to brainstorm threads only", () => {
    expect(brainstormStandingPrompt("brainstorm")).toBe(BRAINSTORM_STANDING_PROMPT);
    for (const kind of ["execution", "council", undefined, null, ""]) expect(brainstormStandingPrompt(kind)).toBeUndefined();
  });

  it("holds ADR 0042 decision 11's rules", () => {
    expect(BRAINSTORM_STANDING_PROMPT.startsWith(BRAINSTORM_HEADER)).toBe(true);
    for (const rule of ["[Brain tension: <id>, <date>]", "first 2 turns", "pre-mortem", "steelman", "At most 3 constraint bets", "At most 1 open question", "120 words or fewer", "What I heard", "Still open"]) {
      expect(BRAINSTORM_STANDING_PROMPT).toContain(rule);
    }
  });

  it("says which turn it is and whether it was spoken", () => {
    expect(brainstormTurnLine({ ownerTurn: 1, spoken: true })).toBe(
      "(Brainstorm turn 1 from Luka; spoken on a walk: 120 words or fewer; listen first: mirror and ask, no solutions yet.)"
    );
    expect(brainstormTurnLine({ ownerTurn: 3, spoken: false })).toBe("(Brainstorm turn 3 from Luka; typed.)");
  });
});

describe("Sunday lint", () => {
  const now = new Date("2027-04-04T08:00:00Z");

  it("finds contradictions, stale claims, expired records, cap breaches and promotions", () => {
    const oldCore = CORE.replace("last verified 2026-12-12", "last verified 2026-12-01");
    const report = lintBrain({
      now,
      core: oldCore,
      topics: [
        { relPath: "topics/product-taste.md", title: "Taste", meta: { review_by: "2027-03-10" } },
        { relPath: "topics/fresh.md", title: "Fresh", meta: { valid_from: "2027-03-20" } }
      ],
      records: [
        rec({ id: "pv-con", resolution: { class: "CON", target: "pr-2026-001", reason: "" }, expires: "2027-04-20" }),
        rec({ id: "pv-old", expires: "2027-03-01" }),
        rec({ id: "pv-secret", sensitivity: "local_only", title: "Money talk", expires: "2027-03-02" }),
        rec({ id: "pr-2026-004", status: "confirmed", created: "2026-12-01" })
      ],
      repoLessons: [
        { repo: "luka-ai-hub", date: "2027-03-28", text: "Run the whole test suite before calling a check done" },
        { repo: "MaliRitam", date: "2027-04-01", text: "Run the whole test suite before calling a UI check done" },
        { repo: "MaliRitam", date: "2027-01-01", text: "Old lesson about the whole test suite before calling done" }
      ]
    });
    const by = (check: string) => report.findings.filter((f) => f.check === check);
    expect(by("contradiction").map((f) => f.ref)).toEqual(["pv-con", "pr-2026-004"]);
    expect(by("stale").map((f) => f.ref)).toEqual(["pr-2026-001", "pr-2026-004", "go-2026-002", "topics/product-taste.md", "pr-2026-004"]);
    expect(by("expired").map((f) => f.ref)).toEqual(["pv-old", "pv-secret"]);
    expect(by("promotion")).toHaveLength(1);
    expect(by("promotion")[0]?.ref).toBe("MaliRitam + luka-ai-hub");
    // A local-only record is named by its id, never by its words.
    const secret = by("expired")[1]!;
    expect(secret.localOnly).toBe(true);
    expect(secret.line).not.toContain("Money talk");
    expect(report.counts).toEqual({ contradiction: 2, stale: 5, expired: 2, cap: 0, promotion: 1 });

    const md = renderLintReport(report);
    expect(md).toContain("## Contradictions (2)");
    expect(md).toContain("## Cap breaches (0)\n\n- None.");
    expect(md).toContain("(local only)");
    expect(md).not.toContain("Money talk");
  });

  it("counts a recent verification and warns near and over the core cap", () => {
    const fresh = lintBrain({ now: new Date("2027-01-10T08:00:00Z"), core: CORE, topics: [], records: [] });
    expect(fresh.findings).toEqual([]);
    const near = lintBrain({ now, core: `${CORE}\n${"x".repeat(5100)}`, topics: [], records: [] });
    expect(near.findings.find((f) => f.check === "cap")?.line).toMatch(/9\d% of its cap/);
    const over = lintBrain({ now, core: `${CORE}\n${"x".repeat(6000)}`, topics: [], records: [] });
    expect(over.findings.find((f) => f.check === "cap")?.line).toContain("over its cap");
  });

  it("reads dated lessons only", () => {
    expect(parseLessons("hub", "# Lessons\n- 2027-01-02: Did a thing → a rule\n- not dated\n")).toEqual([
      { repo: "hub", date: "2027-01-02", text: "Did a thing → a rule" }
    ]);
  });
});

describe("Weekly Diff Digest", () => {
  const now = new Date("2026-12-27T09:00:00");

  it("shows at most 7 cards, clashes with confirmed records first, then the ones expiring soonest", () => {
    const records = Array.from({ length: 10 }, (_, i) =>
      rec({ id: `pv-${String(i).padStart(2, "0")}`, relPath: `topics/provisional/pv-${i}.md`, confidence: 0.5 + i / 100, expires: "2027-01-10" })
    );
    records.push(rec({ id: "pv-soon", expires: "2026-12-30", confidence: 0.1 }));
    records.push(rec({ id: "pv-clash", resolution: { class: "CON", target: "pr-2026-001", reason: "" }, confidence: 0.1 }));
    records.push(rec({ id: "pv-gone", expires: "2026-12-20" }));
    records.push(rec({ id: "pv-done", status: "confirmed" }));
    const digest = buildDigest({ now, records, core: parseCoreRecords(CORE) });
    expect(digest.cards).toHaveLength(DIGEST_MAX_CARDS);
    expect(digest.waiting).toBe(5);
    expect(digest.cards.slice(0, 3).map((c) => c.id)).toEqual(["pv-clash", "pv-soon", "pv-09"]);
    expect(digest.cards.map((c) => c.id)).not.toContain("pv-gone");
    expect(digest.cards.map((c) => c.id)).not.toContain("pv-done");
    expect(digest.week).toBe("2026-12-27");
  });

  it("shows the prior text, and lets Accept rewrite a core line only for a cloud-safe REV or CON", () => {
    const records = [
      rec({ id: "pv-rev", resolution: { class: "REV", target: "pr-2026-004", reason: "Sharper." } }),
      rec({ id: "pv-local", sensitivity: "local_only", resolution: { class: "CON", target: "pr-2026-004", reason: "" } }),
      rec({ id: "pv-tension", resolution: { class: "TENSION", target: "pr-2026-004", reason: "" } }),
      rec({ id: "pv-rec", resolution: { class: "REV", target: "pv-old" } as never }),
      rec({ id: "pv-new", yes: "one PR", no: "a rewrite" }),
      rec({ id: "pv-plain", resolution: { class: "CON", target: "core.md:L8", reason: "" } })
    ];
    const confirmed = [rec({ id: "pv-old", status: "confirmed", title: "Old view", statement: "Big rewrites are fine." })];
    const cards = new Map(buildDigest({ now, records, core: parseCoreRecords(CORE), confirmed }).cards.map((c) => [c.id, c]));
    expect(cards.get("pv-rev")).toMatchObject({ kind: "revision", needsClick: true, editsCore: "pr-2026-004", prior: { id: "pr-2026-004", source: "core" } });
    expect(cards.get("pv-local")?.editsCore).toBeUndefined();
    expect(cards.get("pv-local")?.needsClick).toBe(true);
    expect(cards.get("pv-tension")?.editsCore).toBeUndefined();
    expect(cards.get("pv-rec")?.prior).toEqual({ id: "pv-old", text: "Old view: Big rewrites are fine.", source: "record" });
    // A plain core bullet is compared with and shown, but Accept never rewrites it.
    expect(cards.get("pv-plain")).toMatchObject({ needsClick: true, prior: { id: "core.md:L8", text: "$0 extra spend: no new paid API keys." } });
    expect(cards.get("pv-plain")?.editsCore).toBeUndefined();
    expect(cards.get("pv-new")).toMatchObject({ kind: "new", needsClick: false, proposed: "I ship one small slice per session. Yes: one PR No: a rewrite" });
  });

  it("belongs to the week's Sunday and shows by itself from 6:00 on Sundays", () => {
    expect(digestWeek(new Date("2026-12-30T12:00:00"))).toBe("2026-12-27");
    expect(digestWeek(new Date("2026-12-27T00:30:00"))).toBe("2026-12-27");
    expect(isDigestTime(new Date("2026-12-27T06:00:00"))).toBe(true);
    expect(isDigestTime(new Date("2026-12-27T05:59:00"))).toBe(false);
    expect(isDigestTime(new Date("2026-12-28T09:00:00"))).toBe(false);
  });
});

describe("confirmed records on disk", () => {
  const dirs: string[] = [];
  afterEach(async () => {
    while (dirs.length) await fs.rm(dirs.pop()!, { recursive: true, force: true });
  });

  it("lets the folder decide the status, and puts confirmed records in brain_fts", async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-brain-review-"));
    dirs.push(brainDir);
    await fs.writeFile(path.join(brainDir, "core.md"), CORE);
    await fs.mkdir(path.join(brainDir, "topics/provisional"), { recursive: true });
    await fs.mkdir(path.join(brainDir, "topics/records"), { recursive: true });
    const p = rec();
    const c = rec({ id: "pv-confirmed", status: "confirmed", relPath: "topics/records/pv-confirmed.md" });
    await fs.writeFile(path.join(brainDir, p.relPath), renderProvisionalRecord(p));
    await fs.writeFile(path.join(brainDir, c.relPath), renderProvisionalRecord(c));
    // A file claiming "confirmed" inside provisional/ is not promoted by its own say-so.
    await fs.writeFile(path.join(brainDir, "topics/provisional/sneaky.md"), renderProvisionalRecord({ ...p, id: "sneaky", status: "confirmed" }));
    const { records } = await listBrainRecords(brainDir);
    expect(records.map((r) => [r.id, r.status])).toEqual([
      ["pv-20261212-ship-small", "provisional"],
      ["pv-confirmed", "confirmed"]
    ]);
    const compiled = await compileBrain(brainDir);
    expect(compiled.provisional.map((r) => r.relPath)).toEqual(["topics/provisional/pv-20261212-ship-small.md", "topics/records/pv-confirmed.md"]);
    expect(compiled.files["core-cloud-safe.md"]).not.toContain("pv-confirmed");
  });
});
