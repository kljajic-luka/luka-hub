/**
 * The morning brief on Calm Home, on this surface (ADR 0067, Calm slice 10d). Pure apart from the
 * transport it is given.
 *
 * - Eligibility is the hub's: it says `ready` only for today's pending brief, on its own clock.
 * - Presentation: this surface claims the offer only when it is in front, online, current, not
 *   being typed in, ready to draw it and nothing more urgent leads. It draws the offer only once
 *   the hub has recorded the presentation, so two surfaces never both interrupt. A lost answer is
 *   asked again with the same token; the hub records it once.
 * - Later and Review plan close the offer for the day and never write a verdict.
 * - Verdicts name the version they saw. A conflict brings the hub's answer and keeps the edit or
 *   the reason typed here, so nothing Luka wrote is lost.
 */
import type { MorningTransport } from "./morningOfferApi.ts";
import type { BriefActionLine, MorningOfferView } from "../shared/types/morningOffer.ts";
import type { BriefLevel, MorningBriefRecord } from "../types.ts";

export interface OfferConditions {
  /** A drawn Home is there to show it (never a prerender, never a hidden page). */
  surfaceReady: boolean;
  foreground: boolean;
  online: boolean;
  /** The brief source answered recently: no claim on an old reading. */
  current: boolean;
  /** Luka is writing on Home. */
  editing: boolean;
  /** Nothing more urgent leads Home, and every required source is current. */
  slotFree: boolean;
}

/** What Home draws: the offer this surface showed. */
export interface OfferShown {
  date: string;
  headline: string;
  level: BriefLevel;
  lines: BriefActionLine[];
  /** The last readable version while the hub cannot be reached. */
  stale: boolean;
}

type Phase =
  | { kind: "idle" }
  | { kind: "claiming"; date: string }
  | { kind: "claimed"; date: string; token: string; presenting: boolean }
  | { kind: "shown"; date: string; token: string }
  /** Later or opened here: hidden at once, told to the hub until it answers. */
  | { kind: "closing"; date: string; how: "later" | "read"; sending: boolean };

export class MorningOfferPresenter {
  private phase: Phase = { kind: "idle" };
  private view: MorningOfferView | null = null;
  private conditions: OfferConditions | null = null;
  private shownView: MorningOfferView | null = null;

  constructor(
    private readonly transport: Pick<MorningTransport, "offer">,
    private readonly claimant: string,
    private readonly changed: (shown: OfferShown | null) => void
  ) {}

  /** The offer Home draws now, or null. */
  shown(): OfferShown | null {
    if (this.phase.kind !== "shown" || !this.shownView) return null;
    const v = this.shownView;
    const stale = !(this.conditions?.online && this.conditions.current);
    return { date: v.date, headline: v.headline, level: v.level, lines: v.lines, stale };
  }

  /** A new reading of the hub's offer, or a change on this surface. */
  update(view: MorningOfferView | null, conditions: OfferConditions): void {
    const before = this.shown();
    this.conditions = conditions;
    // An offline or stale reading never changes what the hub said; keep the last one.
    if (conditions.online && conditions.current) this.view = view;
    this.step();
    this.notify(before);
  }

  /** Later: hidden now, closed for the day. Never a verdict. */
  later(): void {
    this.close("later");
  }

  /**
   * Review plan, or the brief opened from Inbox or a push: hidden now, closed for the day. Never a
   * verdict. Works before the first reading too, so a push opened at once still counts.
   */
  open(date?: string): void {
    this.close("read", date);
  }

  private close(how: "later" | "read", opened?: string): void {
    const current = this.phase.kind === "idle" ? this.view?.date : this.phase.date;
    const date = opened ?? current;
    if (!date) return;
    if (current && date !== current) {
      // Another day's brief: it never interrupts, so only the hub needs to know it was read.
      void this.transport.offer(date, { action: how });
      return;
    }
    const before = this.shown();
    if (this.phase.kind === "claimed") void this.transport.offer(date, { action: "release", token: this.phase.token });
    this.phase = { kind: "closing", date, how, sending: false };
    this.step();
    this.notify(before);
  }

  private step(): void {
    const view = this.view;
    const c = this.conditions;
    const p = this.phase;
    if (!c) return;
    const reachable = c.online && c.current;

    if (p.kind === "closing") {
      if (p.sending || !reachable) return;
      if (view && view.date === p.date && (view.state === p.how || view.state === "decided" || view.state === "past")) {
        this.phase = { kind: "idle" };
        return;
      }
      this.phase = { ...p, sending: true };
      void this.transport.offer(p.date, { action: p.how }).then((res) => {
        if (this.phase !== null && this.phase.kind === "closing" && this.phase.date === p.date) {
          // Answered: done. Lost: asked again on the next reading.
          this.phase = res.status === 0 ? { ...p, sending: false } : { kind: "idle" };
        }
      });
      return;
    }

    if (p.kind === "shown") {
      // Shown stays shown while the hub agrees, or while it cannot say otherwise.
      if (!reachable) return;
      if (view && view.date === p.date && view.state === "shown" && view.claimant === this.claimant) {
        this.shownView = view;
        return;
      }
      this.phase = { kind: "idle" };
      this.shownView = null;
      return;
    }

    if (p.kind === "claiming") return;

    const may = c.surfaceReady && c.foreground && reachable && !c.editing && c.slotFree;

    if (p.kind === "claimed") {
      if (p.presenting) return;
      if (!may || !view || view.date !== p.date || view.state === "decided" || view.state === "past") {
        void this.transport.offer(p.date, { action: "release", token: p.token });
        this.phase = { kind: "idle" };
        return;
      }
      this.present(p.date, p.token);
      return;
    }

    // Idle.
    if (!may || !view || view.state !== "ready") return;
    const date = view.date;
    this.phase = { kind: "claiming", date };
    void this.transport.offer(date, { action: "claim", claimant: this.claimant }).then((res) => {
      if (this.phase.kind !== "claiming" || this.phase.date !== date) return;
      if (res.body.offer) this.view = res.body.offer;
      if (res.status === 200 && res.body.token) {
        this.phase = { kind: "claimed", date, token: res.body.token, presenting: false };
        // Still in front and free? Then record the presentation now.
        const before = this.shown();
        this.step();
        this.notify(before);
      } else {
        // Refused (another surface has it) or lost: the next reading decides, never a tight loop.
        this.phase = { kind: "idle" };
      }
    });
  }

  private present(date: string, token: string): void {
    this.phase = { kind: "claimed", date, token, presenting: true };
    void this.transport.offer(date, { action: "present", token }).then((res) => {
      if (this.phase.kind !== "claimed" || this.phase.token !== token) return;
      const before = this.shown();
      if (res.status === 200 && res.body.offer) {
        this.view = res.body.offer;
        this.shownView = res.body.offer;
        this.phase = { kind: "shown", date, token };
      } else if (res.status === 0) {
        // Maybe recorded, maybe not: ask again with the same token, which the hub records once.
        this.phase = { kind: "claimed", date, token, presenting: false };
      } else {
        this.phase = { kind: "idle" };
      }
      this.notify(before);
    });
  }

  private notify(before: OfferShown | null): void {
    const after = this.shown();
    if (JSON.stringify(before) !== JSON.stringify(after)) this.changed(after);
  }
}

export type BriefVerdictInput =
  | { date: string; revision: number; verdict: "approved" }
  | { date: string; revision: number; verdict: "edited"; markdown: string }
  | { date: string; revision: number; verdict: "rejected"; reason: string };

/** What Luka typed, kept through a refusal or a lost answer. */
export type KeptText = { markdown?: string; reason?: string };

export type BriefVerdictResult =
  | { outcome: "saved"; brief: MorningBriefRecord; revision: number }
  /** Someone decided first: here is what won, and what Luka typed is kept. */
  | { outcome: "conflict"; brief: MorningBriefRecord; revision: number; kept: KeptText }
  | { outcome: "invalid"; message: string; kept: KeptText }
  /** No answer and no way to check: nothing is assumed. */
  | { outcome: "unknown"; kept: KeptText };

const keptOf = (input: BriefVerdictInput): KeptText =>
  input.verdict === "edited" ? { markdown: input.markdown } : input.verdict === "rejected" ? { reason: input.reason } : {};

/** Whether the current brief is exactly the verdict this device sent, one revision on. */
function isOurs(input: BriefVerdictInput, brief: MorningBriefRecord, revision: number): boolean {
  if (revision !== input.revision + 1 || brief.status !== input.verdict) return false;
  if (input.verdict === "edited") return brief.editedMarkdown === input.markdown;
  if (input.verdict === "rejected") return brief.reason === input.reason.trim();
  return true;
}

/**
 * Approve, Edit or Reject from Home. An empty edit or a rejection without a reason is refused
 * here and never sent. A lost answer reads the brief back: it is ours only when it is exactly what
 * we sent, one revision on; anything else is the competing verdict, and the text is kept.
 */
export async function sendBriefVerdict(transport: Pick<MorningTransport, "verdict" | "current">, input: BriefVerdictInput): Promise<BriefVerdictResult> {
  const kept = keptOf(input);
  if (input.verdict === "edited" && !input.markdown.trim()) return { outcome: "invalid", message: "Write the brief you want before saving", kept };
  if (input.verdict === "rejected" && !input.reason.trim()) return { outcome: "invalid", message: "Say why you reject it", kept };
  const res = await transport.verdict(input.date, {
    verdict: input.verdict,
    expectedRevision: input.revision,
    ...(input.verdict === "edited" ? { markdown: input.markdown } : {}),
    ...(input.verdict === "rejected" ? { reason: input.reason.trim() } : {})
  });
  const { brief, revision } = res.body;
  if (res.status === 200 && brief && typeof revision === "number") return { outcome: "saved", brief, revision };
  if (res.status === 409 && brief && typeof revision === "number") return { outcome: "conflict", brief, revision, kept };
  if (res.status !== 0) return { outcome: "invalid", message: res.body.error ?? "The hub refused this", kept };
  const now = await transport.current(input.date);
  const cur = now.body;
  if (now.status !== 200 || !cur.brief || typeof cur.revision !== "number") return { outcome: "unknown", kept };
  if (isOurs(input, cur.brief, cur.revision)) return { outcome: "saved", brief: cur.brief, revision: cur.revision };
  if (cur.revision === input.revision) return { outcome: "unknown", kept };
  return { outcome: "conflict", brief: cur.brief, revision: cur.revision, kept };
}
