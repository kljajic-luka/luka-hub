import fs from "node:fs/promises";
import path from "node:path";
import {
  ARCHIVE_EXPIRED_DIR,
  BRAIN_FTS_FILE,
  BRAIN_GENERATED_DIR,
  BRAIN_PRIVATE_DIR,
  EXTRACTION_JSON_SCHEMA,
  RESOLVER_JSON_SCHEMA,
  buildResolverPrompt,
  listBrainRecords,
  loadBrainCore,
  parseCoreRecords,
  parseResolution,
  quickResolve,
  resolutionFiles,
  resolverPeers,
  resolverQuery,
  searchBrainFts,
  mayEscalateResolution,
  type RecordResolution,
  buildExtractionPrompt,
  chunkWalk,
  gateWalk,
  isProvisionalExpired,
  isoDay,
  listProvisionalRecords,
  mayEscalate,
  parseCandidateJson,
  pickProvisional,
  provisionalFromCandidate,
  renderProvisionalRecord,
  verifyCandidates,
  type ProvisionalRecord,
  type VerifiedCandidate,
  type WalkChunk,
  type WalkTurn
} from "@luka-ai-hub/core";
import type { HubDatabase, MessageRecord, ThreadRecord } from "./db.js";
import { assertPersonalGitIdentity, isGitRepoWithHead, runGit } from "./git.js";
import type { LocalChatModel } from "./localModel.js";
import type { SayBackCard, SayBackFiled, SayBackItem } from "./walkCaptureStore.js";

/**
 * End-of-Walk Say-Back (ADR 0042 decisions 8 and 9, ledger P03 / P04 / P05).
 *
 * A brainstorm thread's owner turns go through the local model (never a cloud engine), the
 * quote-verified candidates come back as a 3-part card (what I heard, what I filed, what is
 * still open), and up to 3 are filed into `~/luka-brain` as 21-day provisional records, each
 * in its own git commit so one tap can take it back out.
 *
 * Writing into the brain is off unless `brainDir` and `fileProvisional` are both set; only the
 * live hub's entry point sets them, so tests and scratch hubs never touch the real brain.
 */

export interface BrainCaptureOptions {
  db: HubDatabase;
  /** The local model; undefined when it isn't configured (the card then says so). */
  model?: LocalChatModel;
  modelName?: string;
  brainDir?: string;
  /** Write provisional records into `brainDir`. Off by default. */
  fileProvisional?: boolean;
  /** Commit each filing and revert in `brainDir` (when it is a git repo). Default true. */
  commit?: boolean;
  personalGitName?: string;
  personalGitEmail?: string;
  /** Called after a record is filed or taken out, so the next turn's compile sees it. */
  onBrainChanged?: () => void | Promise<void>;
  now?: () => Date;
  /**
   * Start the Say-Back by itself once a brainstorm has been quiet this long (minutes; Luka's
   * call, 2026-12-12: 10). 0 or unset leaves it to the tap.
   */
  quietMinutes?: number;
}

/** A quiet walk older than this is never wrapped up by itself (an old thread reopened). */
export const AUTO_SAY_BACK_LOOKBACK_HOURS = 24;

/**
 * A thread becomes a brainstorm by itself when its first turn is dictated, in any mode; the
 * Brainstorm command and "Not a walk" flip it either way. Mode is no signal: Luka runs every
 * thread with full permissions (`HUB_ALWAYS_EDIT`), and all his real walks were Edit threads
 * (his call, 2026-12-12). Auto-run threads never become one.
 */
export function shouldStartAsBrainstorm(
  thread: Pick<ThreadRecord, "threadKind" | "autoRunId">,
  priorMessages: Array<Pick<MessageRecord, "role">>,
  provenance: string | null
): boolean {
  return (
    thread.threadKind === "execution" &&
    !thread.autoRunId &&
    provenance === "owner_voice" &&
    !priorMessages.some((m) => m.role === "user")
  );
}

export class SayBackError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

function itemKey(c: VerifiedCandidate, i: number): string {
  return `${c.turnId}:${i}`;
}

function toItem(c: VerifiedCandidate, i: number): SayBackItem {
  return {
    key: itemKey(c, i),
    type: c.type,
    stance: c.stance,
    title: c.title,
    statement: c.statement,
    ...(c.yes ? { yes: c.yes } : {}),
    ...(c.no ? { no: c.no } : {}),
    quote: c.matchedQuote,
    matchScore: c.matchScore,
    confidence: c.confidence,
    sensitivity: c.sensitivity,
    provenance: c.provenance,
    turnId: c.turnId
  };
}

/** Turns a card item back into the candidate shape the record writer takes. */
function itemCandidate(item: SayBackItem): VerifiedCandidate {
  return {
    type: item.type,
    stance: item.stance,
    title: item.title,
    statement: item.statement,
    ...(item.yes ? { yes: item.yes } : {}),
    ...(item.no ? { no: item.no } : {}),
    quote: item.quote,
    turn: "",
    confidence: item.confidence,
    sensitive: item.sensitivity === "local_only",
    matchedQuote: item.quote,
    matchScore: item.matchScore,
    turnId: item.turnId,
    turnLabel: "",
    provenance: item.provenance,
    sensitivity: item.sensitivity,
    chunkIndex: 0
  };
}

export class BrainCaptureService {
  private readonly running = new Map<string, Promise<SayBackCard>>();
  /** Brain writes one at a time: filing, reverting and expiring all commit. */
  private brainQueue: Promise<unknown> = Promise.resolve();

  constructor(private readonly opts: BrainCaptureOptions) {}

  private now(): Date {
    return this.opts.now?.() ?? new Date();
  }

  private get canFile(): boolean {
    return Boolean(this.opts.fileProvisional && this.opts.brainDir);
  }

  status(): { model: ReturnType<LocalChatModel["status"]> | null; filing: boolean } {
    return { model: this.opts.model?.status() ?? null, filing: this.canFile };
  }

  get(threadId: string): SayBackCard | null {
    return this.opts.db.walkCaptures.get(threadId);
  }

  /**
   * When this thread's Say-Back will start by itself, or undefined (not a brainstorm, the
   * feature is off, a turn is running, or a Say-Back already covers the last turn).
   */
  autoAt(threadId: string): string | undefined {
    const minutes = this.opts.quietMinutes ?? 0;
    if (minutes <= 0 || !this.opts.model) return undefined;
    const thread = this.opts.db.getThread(threadId);
    if (!thread || thread.threadKind !== "brainstorm" || thread.archivedAt) return undefined;
    const messages = this.opts.db.listMessages(threadId);
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    if (!lastUser || !messages.some((m) => m.role === "user" && m.provenance === "owner_voice")) return undefined;
    const card = this.get(threadId);
    if (card && card.startedAt >= lastUser.createdAt) return undefined;
    return new Date(new Date(lastUser.createdAt).getTime() + minutes * 60_000).toISOString();
  }

  /**
   * Starts the Say-Back on every brainstorm quiet for `quietMinutes` that no Say-Back covers
   * yet. Runs from a timer, so it also catches walks that went quiet while the hub was down.
   * Returns the thread ids started.
   */
  sweepQuiet(): string[] {
    const minutes = this.opts.quietMinutes ?? 0;
    if (minutes <= 0 || !this.opts.model) return [];
    const now = this.now().getTime();
    const quietBefore = new Date(now - minutes * 60_000).toISOString();
    const since = new Date(now - AUTO_SAY_BACK_LOOKBACK_HOURS * 60 * 60_000).toISOString();
    const started: string[] = [];
    for (const { threadId, lastUserAt } of this.opts.db.listQuietBrainstorms(quietBefore, since)) {
      const card = this.get(threadId);
      // Any Say-Back since the last turn, even a failed one, settles it: no retry loop.
      if (card && card.startedAt >= lastUserAt) continue;
      if (this.running.has(threadId)) continue;
      try {
        this.start(threadId);
        started.push(threadId);
      } catch {
        // The next tap shows why; the sweep stays quiet.
      }
    }
    return started;
  }

  /**
   * Starts a Say-Back for a brainstorm thread and returns the running card at once. Asking
   * again while it runs returns the same run; asking again later re-reads the whole walk.
   */
  start(threadId: string): { card: SayBackCard; done: Promise<SayBackCard> } {
    const thread = this.opts.db.getThread(threadId);
    if (!thread) throw new SayBackError(404, `Unknown thread: ${threadId}`);
    if (thread.threadKind !== "brainstorm") throw new SayBackError(409, "Say-Back runs on brainstorm threads only.");
    const existing = this.running.get(threadId);
    const current = this.get(threadId);
    if (existing && current) return { card: current, done: existing };
    if (!this.opts.model) throw new SayBackError(503, "The local model isn't set up on this hub (LOCAL_MODEL_PATH).");

    const messages = this.opts.db.listMessages(threadId);
    const card: SayBackCard = {
      threadId,
      status: "running",
      upToMessageId: messages.at(-1)?.id ?? null,
      startedAt: this.now().toISOString(),
      ...(this.opts.modelName ? { model: this.opts.modelName } : {}),
      items: [],
      stats: { ownerTurns: 0, words: 0, voiceMinutes: 0, chunks: 0, localOnlyChunks: 0, rejected: {} }
    };
    this.opts.db.walkCaptures.save(card);
    const turns: WalkTurn[] = messages.map((m) => ({ id: m.id, role: m.role, provenance: m.provenance, text: m.content }));
    const done = this.run(card, turns)
      .catch((err: unknown) =>
        this.opts.db.walkCaptures.save({
          ...card,
          status: "failed",
          finishedAt: this.now().toISOString(),
          error: err instanceof Error ? err.message : String(err)
        })
      )
      .finally(() => this.running.delete(threadId));
    this.running.set(threadId, done);
    return { card, done };
  }

  private async run(card: SayBackCard, turns: WalkTurn[]): Promise<SayBackCard> {
    const started = Date.now();
    const walk = gateWalk(turns);
    const chunks = chunkWalk(walk);
    card.stats = {
      ownerTurns: walk.turns.length,
      words: walk.words,
      voiceMinutes: Math.round(walk.voiceMinutes * 10) / 10,
      chunks: chunks.length,
      localOnlyChunks: chunks.filter((c) => c.sensitivity === "local_only").length,
      rejected: {}
    };
    if (walk.turns.length === 0) {
      return this.opts.db.walkCaptures.save({ ...card, status: "empty", finishedAt: this.now().toISOString() });
    }

    const raws: Array<{ chunk: WalkChunk; raw: string }> = [];
    const today = isoDay(this.now());
    try {
      for (const chunk of chunks) raws.push({ chunk, raw: await this.extract(chunk, today) });
    } catch (err) {
      return this.opts.db.walkCaptures.save({
        ...card,
        status: "failed",
        finishedAt: this.now().toISOString(),
        escalationEligible: mayEscalate(walk, chunks),
        error: err instanceof Error ? err.message : String(err)
      });
    }

    const verified = verifyCandidates(raws, walk);
    for (const r of verified.rejected) card.stats.rejected[r.reason] = (card.stats.rejected[r.reason] ?? 0) + 1;
    const items = verified.accepted.map(toItem);
    const toFile = new Set(pickProvisional(verified.accepted).map((c) => itemKey(c, verified.accepted.indexOf(c))));

    if (this.canFile && toFile.size > 0) {
      await this.expire();
      const taken = await this.takenIds();
      for (const item of items.filter((i) => toFile.has(i.key))) {
        // Stage 5: a duplicate or a chore is shown on the card but not filed.
        item.resolution = await this.resolveItem(item);
        if (!resolutionFiles(item.resolution)) continue;
        item.filed = await this.fileItem(card.threadId, item, taken);
        // Compile now, so the next record of this walk is compared with this one too.
        await this.opts.onBrainChanged?.();
      }
    }

    card.stats.seconds = Math.round((Date.now() - started) / 100) / 10;
    return this.opts.db.walkCaptures.save({
      ...card,
      status: items.length > 0 ? "ready" : "empty",
      finishedAt: this.now().toISOString(),
      items,
      ...(verified.parseFailed && mayEscalate(walk, chunks) ? { escalationEligible: true } : {})
    });
  }

  /** One chunk through the model; a non-JSON answer gets one retry before it counts as failed. */
  private async extract(chunk: WalkChunk, today: string): Promise<string> {
    const prompt = buildExtractionPrompt(chunk, { today });
    const ask = () => this.opts.model!.chat({ system: prompt.system, user: prompt.user, schema: EXTRACTION_JSON_SCHEMA });
    const first = await ask();
    return parseCandidateJson(first) ? first : ask();
  }

  // -------------------------------------------------------------------------
  // Stage 5: the BELIEFMEM resolver

  /**
   * Classes one card item against `core.md` and the top 5 `brain_fts` hits, on the local model.
   * A clear duplicate needs no model. When the model fails, the item has no class and files as
   * before: the resolver never blocks a filing it cannot judge.
   */
  private async resolveItem(item: SayBackItem): Promise<RecordResolution | undefined> {
    const brainDir = this.opts.brainDir;
    if (!brainDir) return undefined;
    try {
      const [core, cloud, local] = await Promise.all([
        loadBrainCore(brainDir),
        listBrainRecords(brainDir, "cloud_safe"),
        listBrainRecords(brainDir, "local_only")
      ]);
      const records = [...cloud.records, ...local.records];
      const query = resolverQuery(item);
      const hits = searchBrainFts(path.join(brainDir, BRAIN_GENERATED_DIR, BRAIN_FTS_FILE), query, 10);
      // brain_fts never holds local-only records; they are compared by their words directly.
      const localHits = local.records.map((r) => ({ path: r.relPath, title: r.title, snippet: r.statement, score: 0 }));
      const peers = resolverPeers({ self: { id: "" }, core: parseCoreRecords(core.text), hits: [...hits, ...localHits], records });
      const quick = quickResolve(item, peers);
      if (quick) return quick;
      if (!this.opts.model) return undefined;
      const prompt = buildResolverPrompt(item, peers);
      const raw = await this.opts.model.chat({ system: prompt.system, user: prompt.user, schema: RESOLVER_JSON_SCHEMA, maxTokens: 300 });
      const resolution = parseResolution(raw, peers) ?? undefined;
      // ADR 0042 decision 9 lets a cloud-safe clash with core.md go to `claude -p`; flagged only.
      return resolution && mayEscalateResolution({ sensitivity: item.sensitivity }, resolution, peers)
        ? { ...resolution, escalate: true }
        : resolution;
    } catch {
      return undefined;
    }
  }

  // -------------------------------------------------------------------------
  // Filing, reverting and expiry in ~/luka-brain

  /** Brain writes, one at a time (the Sunday digest uses the same queue). */
  withBrain<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.brainQueue.then(fn, fn);
    this.brainQueue = next.catch(() => undefined);
    return next;
  }

  private async takenIds(): Promise<Set<string>> {
    const brainDir = this.opts.brainDir!;
    const [cloud, local] = await Promise.all([listProvisionalRecords(brainDir, "cloud_safe"), listProvisionalRecords(brainDir, "local_only")]);
    return new Set([...cloud.records, ...local.records].map((r) => r.id));
  }

  private async gitReady(): Promise<boolean> {
    if (this.opts.commit === false) return false;
    return isGitRepoWithHead(this.opts.brainDir!);
  }

  /** Commits these paths only; `private/` never. Returns the commit, or undefined when off. */
  async commit(relPaths: string[], message: string): Promise<string | undefined> {
    const brainDir = this.opts.brainDir!;
    // `private/` is ignored by the brain's git on purpose; nothing under it is ever committed.
    const tracked = relPaths.filter((p) => !p.startsWith(`${BRAIN_PRIVATE_DIR}/`));
    if (tracked.length === 0 || !(await this.gitReady())) return undefined;
    const identity = await assertPersonalGitIdentity(brainDir, { name: this.opts.personalGitName, email: this.opts.personalGitEmail });
    // A path that never reached git (filed while commits were off) has nothing to commit.
    const changed = (await runGit(["status", "--porcelain", "--", ...tracked], { cwd: brainDir })).stdout.trim();
    if (!changed) return undefined;
    await runGit(["add", "-A", "--", ...tracked], { cwd: brainDir });
    // Only these paths: Luka's own unsaved edits elsewhere in the brain stay out of the commit.
    await runGit(
      ["-c", `user.name=${identity.name}`, "-c", `user.email=${identity.email}`, "commit", "-q", "-m", message, "--", ...tracked],
      { cwd: brainDir }
    );
    return (await runGit(["rev-parse", "HEAD"], { cwd: brainDir })).stdout.trim();
  }

  private fileItem(threadId: string, item: SayBackItem, taken: Set<string>): Promise<SayBackFiled> {
    return this.withBrain(async () => {
      const brainDir = this.opts.brainDir!;
      const record = provisionalFromCandidate(itemCandidate(item), { threadId, now: this.now(), taken });
      if (item.resolution) record.resolution = item.resolution;
      const abs = path.join(brainDir, record.relPath);
      await fs.mkdir(path.dirname(abs), { recursive: true });
      await fs.writeFile(abs, renderProvisionalRecord(record), { encoding: "utf8", flag: "wx" });
      const commit = await this.commit([record.relPath], `brain: file provisional ${record.id} (walk ${threadId.slice(0, 8)})`);
      return { id: record.id, relPath: record.relPath, expires: record.expires, ...(commit ? { commit } : {}) };
    });
  }

  /** Files one card item Luka tapped (any type, typed or spoken: he chose it). */
  async file(threadId: string, key: string): Promise<SayBackCard> {
    if (!this.canFile) throw new SayBackError(409, "Filing into the brain is off on this hub.");
    const card = this.get(threadId);
    const item = card?.items.find((i) => i.key === key);
    if (!card || !item) throw new SayBackError(404, "That Say-Back item no longer exists.");
    if (item.filed && !item.filed.revertedAt) return card;
    // He chose it, so it is filed whatever the class; the class still reaches the digest.
    item.resolution ??= await this.resolveItem(item);
    item.filed = await this.fileItem(threadId, item, await this.takenIds());
    await this.opts.onBrainChanged?.();
    return this.opts.db.walkCaptures.save(card);
  }

  /** One-tap revert: the record leaves the brain in a commit of its own. */
  async revert(threadId: string, key: string): Promise<SayBackCard> {
    if (!this.canFile) throw new SayBackError(409, "Filing into the brain is off on this hub.");
    const card = this.get(threadId);
    const item = card?.items.find((i) => i.key === key);
    if (!card || !item?.filed) throw new SayBackError(404, "That record was not filed.");
    if (item.filed.revertedAt) return card;
    const filed = item.filed;
    await this.withBrain(async () => {
      const abs = path.join(this.opts.brainDir!, filed.relPath);
      await fs.rm(abs, { force: true });
      await this.commit([filed.relPath], `brain: revert provisional ${filed.id}`);
    });
    item.filed = { ...filed, revertedAt: this.now().toISOString() };
    await this.opts.onBrainChanged?.();
    return this.opts.db.walkCaptures.save(card);
  }

  /**
   * Moves provisional records past their 21 days into `archive/expired/` (local_only ones into
   * `private/archive/expired/`, so they stay out of git). Returns the ids moved.
   */
  expire(): Promise<string[]> {
    if (!this.canFile) return Promise.resolve([]);
    return this.withBrain(async () => {
      const brainDir = this.opts.brainDir!;
      const now = this.now();
      const moved: string[] = [];
      const touched: string[] = [];
      for (const sensitivity of ["cloud_safe", "local_only"] as const) {
        const { records } = await listProvisionalRecords(brainDir, sensitivity);
        for (const r of records.filter((x: ProvisionalRecord) => isProvisionalExpired(x.expires, now))) {
          const dest = sensitivity === "local_only" ? `${BRAIN_PRIVATE_DIR}/${ARCHIVE_EXPIRED_DIR}` : ARCHIVE_EXPIRED_DIR;
          const to = `${dest}/${path.basename(r.relPath)}`;
          await fs.mkdir(path.join(brainDir, dest), { recursive: true });
          await fs.rename(path.join(brainDir, r.relPath), path.join(brainDir, to));
          moved.push(r.id);
          touched.push(r.relPath, to);
        }
      }
      if (moved.length > 0) {
        await this.commit(touched, `brain: expire ${moved.length} provisional record${moved.length === 1 ? "" : "s"} (21 days)`);
        await this.opts.onBrainChanged?.();
      }
      return moved;
    });
  }
}
