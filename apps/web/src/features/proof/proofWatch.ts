import type { ProofNeeds, ProofView } from "../../shared/types/proof.ts";

/**
 * How far the last answer can be believed. `sure`: nothing this page knows of happened since it
 * was asked for. `unsure`: something did, so a "Proven" is taken back and the rest may stay until
 * the next answer. `old`: another turn or thread, so nothing of it stands on the line.
 */
export type Trust = "sure" | "unsure" | "old";
export interface ProofShown {
  threadId: string | null;
  /** The last answer about this thread, also when it is old: an open sheet keeps it. */
  view: ProofView | null;
  trust: Trust;
  /** Something he tapped is on its way, and no answer says yet what came of it. */
  acting: boolean;
}
export interface ProofWatchOptions {
  ask: (threadId: string) => Promise<ProofView>;
  onChange: (shown: ProofShown) => void;
  visible: () => boolean;
}

const POLL_MS = 2_000;
const SLOWEST_MS = 30_000;
/** Coming back fires several events at once. They are one question. */
const TOGETHER_MS = 1_000;
const AGAIN_MS = 300;

/** Whether `have` is from before `seen`, in the same life of the hub. */
function before(have: string, seen: string): boolean {
  const [start, n] = have.split(":");
  const [other, m] = seen.split(":");
  return start === other && Number(n) < Number(m);
}

/**
 * When the page asks the hub about a thread's code, and which answer it may show (ADR 0081). A
 * stale "Proven" is worse than nothing: whatever may have changed the code or its result takes it
 * back at once, and only a question asked after that can bring it again.
 */
export class ProofWatch {
  private shown: ProofShown = { threadId: null, view: null, trust: "old", acting: false };
  private asked = 0;
  private askedAt = -Infinity;
  /** What he tapped, the moment that was on screen then, and whether it came to an end. */
  private tap: { mark: string | undefined; over: boolean } | undefined;
  private failures = 0;
  /** The newest moment the hub told this page about. */
  private heardMark: string | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly opts: ProofWatchOptions) {}

  /** Another thread, or a turn that starts or ends. */
  moved(threadId: string | null) {
    const same = threadId === this.shown.threadId;
    this.stop();
    if (!same) this.heardMark = null;
    this.show({ threadId, view: same ? this.shown.view : null, trust: "old" });
  }

  /** The code may be another one now, or nobody looks at the page. What is on its way is old too. */
  doubt() {
    this.drop();
    if (this.shown.trust === "sure") this.show({ trust: "unsure" });
  }

  /** The hub's runs moved to this moment, maybe because of another device. */
  heard(mark: string) {
    // Every heartbeat says it again. The first time is the news.
    if (mark === this.heardMark) return;
    this.heardMark = mark;
    const { view, trust } = this.shown;
    // The first answer is compared when it arrives.
    if (!view || trust === "old" || view.mark === mark || before(mark, view.mark)) return;
    this.doubt();
    this.look();
  }

  /** The page is looked at again. */
  wake() {
    if (Date.now() - this.askedAt >= TOGETHER_MS) this.look();
  }

  /** Ask again. What is shown stays until the answer comes. */
  look() {
    const { threadId } = this.shown;
    clearTimeout(this.timer);
    // A page in the background asks when it comes back.
    if (!threadId || !this.opts.visible()) return;
    const mine = ++this.asked;
    this.askedAt = Date.now();
    this.opts.ask(threadId).then(
      (view) => { if (mine === this.asked) this.answer(view); },
      () => {
        if (mine !== this.asked) return;
        if (this.tap?.over) this.tap = undefined;
        this.show({ trust: "old" });
        this.later(Math.min(SLOWEST_MS, POLL_MS * 2 ** this.failures++));
      }
    );
  }

  /**
   * Something he tapped. It may start a run, so "Proven" goes before it leaves. Its reply counts
   * unless something was asked or happened meanwhile. The buttons come back with the first answer
   * from after it, or he would tap on what stood there before.
   */
  async act(work: (threadId: string) => Promise<ProofView | ProofNeeds>): Promise<ProofNeeds["needs"] | null> {
    const { threadId, view } = this.shown;
    if (!threadId) return null;
    const tap = { mark: view?.mark, over: false };
    this.tap = tap;
    this.doubt();
    this.show({});
    const mine = this.asked;
    try {
      const reply = await work(threadId);
      const needs = "needs" in reply ? reply.needs : null;
      if (this.tap !== tap) return needs;
      tap.over = true;
      if (!("needs" in reply) && mine === this.asked) this.answer(reply);
      else this.look();
      return needs;
    } catch (err) {
      // A newer answer already said what came of it.
      if (this.tap !== tap) return null;
      tap.over = true;
      this.look();
      throw err;
    }
  }

  stop() {
    this.tap = undefined;
    this.drop();
  }

  private drop() {
    this.asked++;
    this.askedAt = -Infinity;
    this.failures = 0;
    clearTimeout(this.timer);
  }

  private answer(view: ProofView) {
    clearTimeout(this.timer);
    this.failures = 0;
    // The hub already told of something newer, so this one was on its way too long.
    if (this.heardMark && before(view.mark, this.heardMark)) return this.later(AGAIN_MS);
    if (this.tap?.over || view.mark !== this.tap?.mark) this.tap = undefined;
    this.show({ view, trust: "sure" });
    // Counted from the answer, so a slow link never has two questions chasing each other.
    if (view.state === "checking") this.later(POLL_MS);
  }

  private later(ms: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.look(), ms);
  }

  private show(next: Partial<ProofShown>) {
    this.shown = { ...this.shown, ...next, acting: this.tap !== undefined };
    this.opts.onChange(this.shown);
  }
}
