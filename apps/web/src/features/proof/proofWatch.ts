import type { ProofNeeds, ProofView } from "../../shared/types/proof.ts";

export interface ProofShown {
  threadId: string | null;
  /** The last answer about this thread, also when it is old: an open sheet keeps it. */
  view: ProofView | null;
  /** It was asked for after everything this page knows to have happened to the code. */
  fresh: boolean;
}
export interface ProofWatchOptions {
  ask: (threadId: string) => Promise<ProofView>;
  onChange: (shown: ProofShown) => void;
  visible: () => boolean;
}

const POLL_MS = 2_000;
const SLOWEST_MS = 30_000;

/**
 * When the page asks the hub about a thread's code, and which answer it may show (ADR 0081). A
 * stale "Proven" is worse than nothing: whatever may have changed the code makes the answer on
 * screen old at once, and only a question asked after that can replace it.
 */
export class ProofWatch {
  private shown: ProofShown = { threadId: null, view: null, fresh: false };
  private asked = 0;
  private failures = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly opts: ProofWatchOptions) {}

  /** Another thread, a turn that starts or ends, or newer changes: what is shown is old. */
  moved(threadId: string | null) {
    this.asked++;
    this.failures = 0;
    clearTimeout(this.timer);
    this.show({ threadId, view: threadId === this.shown.threadId ? this.shown.view : null, fresh: false });
  }

  /** Ask again. What is shown stays until the answer comes. */
  look() {
    const { threadId } = this.shown;
    clearTimeout(this.timer);
    // A page in the background asks when it comes back.
    if (!threadId || !this.opts.visible()) return;
    const mine = ++this.asked;
    this.opts.ask(threadId).then(
      (view) => { if (mine === this.asked) this.answer(view); },
      () => {
        if (mine !== this.asked) return;
        this.show({ ...this.shown, fresh: false });
        this.later(Math.min(SLOWEST_MS, POLL_MS * 2 ** this.failures++));
      }
    );
  }

  /** Something he tapped. Its reply counts unless something was asked or happened meanwhile. */
  async act(work: (threadId: string) => Promise<ProofView | ProofNeeds>): Promise<ProofNeeds["needs"] | null> {
    const { threadId } = this.shown;
    if (!threadId) return null;
    const before = this.asked;
    const reply = await work(threadId);
    if ("needs" in reply) return reply.needs;
    if (before === this.asked) this.answer(reply);
    else this.look();
    return null;
  }

  stop() {
    this.asked++;
    clearTimeout(this.timer);
  }

  private answer(view: ProofView) {
    clearTimeout(this.timer);
    this.failures = 0;
    this.show({ ...this.shown, view, fresh: true });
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
