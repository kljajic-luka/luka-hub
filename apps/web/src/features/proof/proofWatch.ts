import type { ProofNeeds, ProofView } from "../../shared/types/proof.ts";

/**
 * How far the last answer can be believed. `sure`: nothing this page knows of happened since it
 * was asked for. `unsure`: something did, so a "Proven" is taken back and the rest may stay until
 * the next answer. `old`: another turn or thread, so nothing of it stands on the line.
 */
type Trust = "sure" | "unsure" | "old";
export interface ProofShown {
  threadId: string | null;
  /** The last answer about this thread, also when it is old: an open sheet keeps it. */
  view: ProofView | null;
  trust: Trust;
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
  private shown: ProofShown = { threadId: null, view: null, trust: "old" };
  private asked = 0;
  private askedAt = -Infinity;
  /** A question or a tap is on its way. */
  private waiting = 0;
  private failures = 0;
  /** The newest moment the hub told this page about. */
  private heardMark: string | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly opts: ProofWatchOptions) {}

  /** Another thread, or a turn that starts or ends. */
  moved(threadId: string | null) {
    const same = threadId === this.shown.threadId;
    this.drop();
    if (!same) this.heardMark = null;
    this.show({ threadId, view: same ? this.shown.view : null, trust: "old" });
  }

  /** The code may be another one now, or nobody looks at the page. What is on its way is old too. */
  doubt() {
    this.drop();
    if (this.shown.trust === "sure") this.show({ ...this.shown, trust: "unsure" });
  }

  /** The hub's runs moved to this moment, maybe because of another device. */
  heard(mark: string) {
    this.heardMark = mark;
    // An answer on its way is compared when it arrives.
    if (this.waiting || !this.shown.view || this.shown.trust === "old" || this.shown.view.mark === mark || before(mark, this.shown.view.mark)) return;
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
    this.waiting = 0;
    // A page in the background asks when it comes back.
    if (!threadId || !this.opts.visible()) return;
    const mine = ++this.asked;
    this.askedAt = Date.now();
    this.waiting = mine;
    this.opts.ask(threadId).then(
      (view) => { if (mine === this.asked) this.answer(view); },
      () => {
        if (mine !== this.asked) return;
        this.waiting = 0;
        this.show({ ...this.shown, trust: "old" });
        this.later(Math.min(SLOWEST_MS, POLL_MS * 2 ** this.failures++));
      }
    );
  }

  /** Something he tapped. Its reply counts unless something was asked or happened meanwhile. */
  async act(work: (threadId: string) => Promise<ProofView | ProofNeeds>): Promise<ProofNeeds["needs"] | null> {
    const { threadId } = this.shown;
    if (!threadId) return null;
    const mine = ++this.asked;
    clearTimeout(this.timer);
    this.waiting = mine;
    try {
      const reply = await work(threadId);
      if (mine !== this.asked) return "needs" in reply ? reply.needs : null;
      if (!("needs" in reply)) {
        this.answer(reply);
        return null;
      }
      this.look();
      return reply.needs;
    } catch (err) {
      if (mine === this.asked) this.look();
      throw err;
    }
  }

  stop() {
    this.drop();
  }

  private drop() {
    this.asked++;
    this.waiting = 0;
    this.askedAt = -Infinity;
    this.failures = 0;
    clearTimeout(this.timer);
  }

  private answer(view: ProofView) {
    clearTimeout(this.timer);
    this.waiting = 0;
    this.failures = 0;
    // The hub already told of something newer, so this one was on its way too long.
    if (this.heardMark && before(view.mark, this.heardMark)) return this.later(AGAIN_MS);
    this.show({ ...this.shown, view, trust: "sure" });
    // Counted from the answer, so a slow link never has two questions chasing each other.
    if (view.state === "checking") this.later(POLL_MS);
  }

  private later(ms: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.look(), ms);
  }

  private show(next: ProofShown) {
    this.shown = next;
    this.opts.onChange(next);
  }
}
