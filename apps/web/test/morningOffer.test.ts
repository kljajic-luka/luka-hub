/**
 * The morning brief on Calm Home, on each surface (ADR 0067, Calm slice 10d). Two presenters race
 * over the hub's real watch routes (an in-memory WatchService with a clock the test moves), so a
 * pass means the real claim rules held, not a mock's.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OFFER_LEASE_MS } from "../../server/src/watch/service.ts";
import { watchHub } from "../../server/test/helpers/watchHub.ts";
import type { MorningResponse, MorningTransport } from "../src/utils/morningOfferApi.ts";
import { MorningOfferPresenter, sendBriefVerdict, type OfferConditions, type OfferShown } from "../src/utils/morningOffer.ts";
import { homeStateSummary, reconcileSelection } from "../src/utils/homeState.ts";
import { homeState, type HomeInputs } from "../src/utils/homeSources.ts";
import type { MorningFeed, MorningOfferView } from "../src/shared/types/morningOffer.ts";
import type { AccountSnapshot, RunSnapshot, ThreadRecord } from "../src/types.ts";
import type { ThreadStatusView } from "../src/api.ts";

const ORIGINAL_TZ = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "Europe/Belgrade";
});
afterAll(() => {
  if (ORIGINAL_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = ORIGINAL_TZ;
});

const DATE = "2026-12-14";

/** A hub with the watch loop on and today's brief built, reached only through its routes. */
async function hub() {
  const h = watchHub(new Date(2026, 11, 14, 7, 20), [
    { id: "rhythm", name: "MaliRitam", newCount: 1, waiting: 1, titles: ["Verify Undo on iPhone"], sweep: null, shot: null },
    { id: "hub", name: "Luka Hub", newCount: 0, waiting: 1, titles: ["Review Inbox shortcuts"], sweep: null, shot: null }
  ]);
  await h.service.tick();
  const call = <T,>(url: string, body?: Record<string, unknown>): Promise<MorningResponse<T>> => h.call<T>(url, body);
  const transport: MorningTransport = {
    feed: () => call<MorningFeed>("/api/morning-brief"),
    offer: (date, body) => call(`/api/morning-brief/${date}/offer`, body),
    verdict: (date, body) => call(`/api/morning-brief/${date}/verdict`, { ...body, via: "home" }),
    current: (date) => call(`/api/morning-brief/${date}`)
  };
  const view = async () => (await transport.feed()).body.offer as MorningOfferView;
  return { store: h.store, service: h.service, call: h.call, transport, view, advance: h.advance };
}

type Hub = Awaited<ReturnType<typeof hub>>;

/** One surface: a presenter, what it draws, and a network that can drop requests or answers. */
function surface(h: Hub, claimant: string) {
  let shown: OfferShown | null = null;
  const net = { down: false, loseAnswers: false, sent: [] as string[], hang: false };
  const wrap = <A extends unknown[], T>(fn: (...args: A) => Promise<MorningResponse<T>>, label: (...args: A) => string) =>
    async (...args: A): Promise<MorningResponse<T>> => {
      net.sent.push(label(...args));
      if (net.hang) return new Promise(() => {});
      if (net.down) return { status: 0, body: {} as T };
      const res = await fn(...args);
      return net.loseAnswers ? { status: 0, body: {} as T } : res;
    };
  const transport: MorningTransport = {
    feed: wrap(h.transport.feed, () => "feed"),
    offer: wrap(h.transport.offer, (_d, b) => b.action),
    verdict: wrap(h.transport.verdict, (_d, b) => `verdict:${b.verdict}`),
    current: wrap(h.transport.current, () => "current")
  };
  const presenter = new MorningOfferPresenter(transport, claimant, (s) => (shown = s));
  const ready: OfferConditions = { surfaceReady: true, foreground: true, online: true, current: true, editing: false, slotFree: true };
  /** A reading of the hub as this surface would get it, then a settle of every answer. */
  const look = async (over: Partial<OfferConditions> = {}) => {
    const c = { ...ready, ...over };
    const v = c.online && !net.down ? await h.view() : null;
    presenter.update(v, c);
    await settle();
  };
  return { presenter, transport, net, look, shown: () => shown };
}

const settle = async () => {
  for (let i = 0; i < 10; i += 1) await new Promise((r) => setTimeout(r, 0));
};

/** Everything that counts as a verdict, to prove nothing wrote one. */
const verdictTrace = (h: Hub) => {
  const b = h.store.getBrief(DATE)!;
  return { status: b.status, reason: b.reason, edited: b.editedMarkdown, at: b.verdictAt, revision: h.store.briefRevision(DATE) };
};

describe("one visible offer across devices (P07)", () => {
  it("shows the offer on exactly one of two devices that wake together, with its two real lines", async () => {
    const h = await hub();
    const mac = surface(h, "mac");
    const phone = surface(h, "phone");
    await Promise.all([mac.look(), phone.look()]);
    const shown = [mac.shown(), phone.shown()].filter(Boolean);
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({
      date: DATE,
      stale: false,
      lines: [
        { project: "MaliRitam", action: "Verify Undo on iPhone" },
        { project: "Luka Hub", action: "Review Inbox shortcuts" }
      ]
    });
    // Long after any lease, refreshed again and again, the other one never interrupts.
    h.advance(OFFER_LEASE_MS * 20);
    for (let i = 0; i < 3; i += 1) await Promise.all([mac.look(), phone.look()]);
    expect([mac.shown(), phone.shown()].filter(Boolean)).toHaveLength(1);
    expect(h.store.getOffer(DATE)?.presentedAt).not.toBeNull();
  });

  it("claims nothing while no drawn Home can show it (the app before slice 10e), in the background or a prerender", async () => {
    const h = await hub();
    const mac = surface(h, "mac");
    await mac.look({ surfaceReady: false });
    await mac.look({ foreground: false });
    expect(mac.net.sent.filter((s) => s !== "feed")).toEqual([]);
    expect((await h.view()).state).toBe("ready");
  });

  it("yields to urgent work and to typing, and gives an unshown claim back the moment Luka types", async () => {
    const h = await hub();
    const mac = surface(h, "mac");
    await mac.look({ slotFree: false });
    await mac.look({ editing: true });
    expect(mac.net.sent).not.toContain("claim");
    // Claim granted, then typing starts before the presentation goes out: it is released.
    mac.net.hang = false;
    const v = await h.view();
    mac.presenter.update(v, { surfaceReady: true, foreground: true, online: true, current: true, editing: false, slotFree: true });
    mac.presenter.update(v, { surfaceReady: true, foreground: true, online: true, current: true, editing: true, slotFree: true });
    await settle();
    expect(mac.shown()).toBeNull();
    expect(mac.net.sent).toContain("release");
    const phone = surface(h, "phone");
    await phone.look();
    expect(phone.shown()).not.toBeNull();
  });

  it("records the presentation once when its answer is lost, and shows it on the next reading", async () => {
    const h = await hub();
    const mac = surface(h, "mac");
    mac.net.loseAnswers = true;
    await mac.look();
    // The claim's answer was lost too: nothing shows, and the hub's lease holds the others off.
    expect(mac.shown()).toBeNull();
    mac.net.loseAnswers = false;
    h.advance(OFFER_LEASE_MS + 1);
    await mac.look();
    expect(mac.shown()).not.toBeNull();
    const first = h.store.getOffer(DATE)!.presentedAt;
    // Lose the answer to a present that did land: asked again with the same token, once.
    const phone = surface(h, "phone");
    await phone.look();
    expect(phone.shown()).toBeNull();
    expect(h.store.getOffer(DATE)!.presentedAt).toBe(first);
  });

  it("keeps a lost present's token, so the hub records one presentation", async () => {
    const h = await hub();
    const mac = surface(h, "mac");
    const v = await h.view();
    const ready = { surfaceReady: true, foreground: true, online: true, current: true, editing: false, slotFree: true };
    mac.presenter.update(v, ready);
    await settle();
    // The claim went through and the present landed, but its answer is lost.
    expect(h.store.getOffer(DATE)!.presentedAt).not.toBeNull();
    const at = h.store.getOffer(DATE)!.presentedAt;
    const tokens = new Set([h.store.getOffer(DATE)!.token]);
    mac.net.loseAnswers = true;
    await mac.look();
    mac.net.loseAnswers = false;
    await mac.look();
    tokens.add(h.store.getOffer(DATE)!.token);
    expect(tokens.size).toBe(1);
    expect(h.store.getOffer(DATE)!.presentedAt).toBe(at);
    expect(mac.shown()).not.toBeNull();
  });

  it("frees the offer of an app that restarted before showing it, and shows it once after", async () => {
    const h = await hub();
    const dead = surface(h, "mac-before-restart");
    dead.net.hang = false;
    // Claim lands, then the app dies before its present goes out.
    await h.transport.offer(DATE, { action: "claim", claimant: "mac-before-restart" });
    const restarted = surface(h, "mac-after-restart");
    await restarted.look();
    expect(restarted.shown()).toBeNull();
    h.advance(OFFER_LEASE_MS + 1);
    await restarted.look();
    expect(restarted.shown()).not.toBeNull();
    // And a restart after it was shown never shows it again.
    const again = surface(h, "mac-third-launch");
    await again.look();
    expect(again.shown()).toBeNull();
  });

  it("waits while offline, keeps the shown offer labelled while the hub is out of reach, and never claims on an old reading", async () => {
    const h = await hub();
    const mac = surface(h, "mac");
    await mac.look({ online: false });
    await mac.look({ current: false });
    expect(mac.net.sent.filter((s) => s !== "feed")).toEqual([]);
    await mac.look();
    expect(mac.shown()?.stale).toBe(false);
    mac.net.down = true;
    await mac.look({ online: false, current: false });
    expect(mac.shown()).toMatchObject({ date: DATE, stale: true, lines: [{ project: "MaliRitam" }, { project: "Luka Hub" }] });
    mac.net.down = false;
    await mac.look();
    expect(mac.shown()?.stale).toBe(false);
  });
});

describe("Later and opening are not verdicts (P07)", () => {
  it("Later hides it at once, ends the day's offer everywhere and writes no verdict", async () => {
    const h = await hub();
    const before = verdictTrace(h);
    const mac = surface(h, "mac");
    await mac.look();
    mac.presenter.later();
    expect(mac.shown()).toBeNull();
    await settle();
    expect((await h.view()).state).toBe("later");
    const phone = surface(h, "phone");
    await phone.look();
    await mac.look();
    expect([mac.shown(), phone.shown()]).toEqual([null, null]);
    expect(verdictTrace(h)).toEqual(before);
    expect(before).toMatchObject({ status: "pending", revision: 0, at: null });
  });

  it("a Later sent while offline is sent again when the hub is back, and the offer stays hidden", async () => {
    const h = await hub();
    const mac = surface(h, "mac");
    await mac.look();
    mac.net.down = true;
    mac.presenter.later();
    await settle();
    expect(mac.shown()).toBeNull();
    expect((await h.view()).state).toBe("shown");
    mac.net.down = false;
    await mac.look();
    await mac.look();
    expect((await h.view()).state).toBe("later");
    expect(mac.shown()).toBeNull();
  });

  it("opening the brief from a push before any reading ends the offer, and still writes no verdict", async () => {
    const h = await hub();
    const mac = surface(h, "mac");
    mac.presenter.open(DATE);
    await mac.look();
    await mac.look();
    expect((await h.view()).state).toBe("read");
    expect(mac.shown()).toBeNull();
    expect(verdictTrace(h)).toMatchObject({ status: "pending", revision: 0 });
  });
});

describe("authoritative verdicts from Home (P07)", () => {
  it("refuses an empty edit and a blank rejection here, sending nothing", async () => {
    const h = await hub();
    const mac = surface(h, "mac");
    expect(await sendBriefVerdict(mac.transport, { date: DATE, revision: 0, verdict: "edited", markdown: "  " })).toMatchObject({ outcome: "invalid", kept: { markdown: "  " } });
    expect(await sendBriefVerdict(mac.transport, { date: DATE, revision: 0, verdict: "rejected", reason: " " })).toMatchObject({ outcome: "invalid" });
    expect(mac.net.sent).toEqual([]);
  });

  it("the first device to decide wins; the other gets what won and keeps its edit for review", async () => {
    const h = await hub();
    const mac = surface(h, "mac");
    const phone = surface(h, "phone");
    const [a, b] = await Promise.all([
      sendBriefVerdict(phone.transport, { date: DATE, revision: 0, verdict: "rejected", reason: "Wrong order" }),
      sendBriefVerdict(mac.transport, { date: DATE, revision: 0, verdict: "edited", markdown: "# MaliRitam first" })
    ]);
    const outcomes = [a.outcome, b.outcome].sort();
    expect(outcomes).toEqual(["conflict", "saved"]);
    const lost = a.outcome === "conflict" ? a : b;
    const won = a.outcome === "saved" ? a : b;
    expect(lost).toMatchObject({ outcome: "conflict", revision: 1, brief: { status: won.outcome === "saved" ? won.brief.status : "" } });
    expect(lost.outcome === "conflict" && (lost.kept.markdown ?? lost.kept.reason)).toBeTruthy();
    expect(h.store.briefRevision(DATE)).toBe(1);
  });

  it("a lost answer is read back: saved only when the brief is exactly what was sent", async () => {
    const h = await hub();
    const mac = surface(h, "mac");
    mac.net.loseAnswers = true;
    const sent = sendBriefVerdict(
      { ...mac.transport, current: h.transport.current },
      { date: DATE, revision: 0, verdict: "rejected", reason: "Too long" }
    );
    expect(await sent).toMatchObject({ outcome: "saved", revision: 1, brief: { status: "rejected", reason: "Too long" } });
    // Never reached the hub, and nothing changed there: unknown, the reason kept to send again.
    mac.net.down = true;
    const nothing = await sendBriefVerdict(
      { ...mac.transport, current: h.transport.current },
      { date: DATE, revision: 1, verdict: "edited", markdown: "# Mine" }
    );
    expect(nothing).toEqual({ outcome: "unknown", kept: { markdown: "# Mine" } });
    // A late push Approve lands nowhere; the rejection and its reason stay.
    const push = await fetchPush(h);
    expect(push).toBe(409);
    expect(verdictTrace(h)).toMatchObject({ status: "rejected", reason: "Too long", revision: 1 });
  });
});

async function fetchPush(h: Hub): Promise<number> {
  // The push action posts like the old card, with via push.
  return (await h.call(`/api/morning-brief/${DATE}/verdict`, { verdict: "approved", via: "push" })).status;
}

// ---- Home's one state with the brief (P04, P13, P18) ----------------------------------------------

const T0 = Date.parse("2026-12-14T09:00:00.000Z");
const iso = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();
const thread = (id: string): ThreadRecord => ({ id, title: id, workspaceId: "hub", mode: "edit", activeAgent: "claude", worktreePath: null, worktreeBranch: null, createdAt: iso(-600), updatedAt: iso(-60) });
const offerView = (over: Partial<MorningOfferView> = {}): MorningOfferView => ({
  date: DATE,
  headline: "MaliRitam: 1 new",
  level: "warn",
  status: "pending",
  revision: 0,
  lines: [{ project: "MaliRitam", projectId: "rhythm", action: "Verify Undo on iPhone" }],
  state: "ready",
  claimant: null,
  presentedAt: null,
  laterAt: null,
  readAt: null,
  ...over
});
const shownOf = (v: MorningOfferView): OfferShown => ({ date: v.date, headline: v.headline, level: v.level, lines: v.lines, stale: false });

function inputs(over: Partial<HomeInputs> = {}, threads: ThreadRecord[] = []): HomeInputs {
  return {
    threads: { freshness: "current", list: threads },
    activity: { freshness: "current", statuses: new Map(), runs: [], awaitingReply: new Set(), unseen: [], pendingReviews: [] },
    unreadDone: new Set(),
    drafts: {},
    worktrees: { freshness: "current", byThread: {} },
    autoRuns: { freshness: "unavailable", state: null },
    health: { freshness: "current", alerts: [] },
    usage: { freshness: "current", accounts: [] },
    now: T0,
    ...over
  };
}

describe("the brief in Home's one state (P04, P13, P18)", () => {
  it("lists a waiting brief in Inbox without leading or making Home busy, and frees the slot only when nothing outranks it", () => {
    const brief = { freshness: "current" as const, offer: offerView(), recent: [], shown: null };
    const p = homeState(inputs({ brief }));
    expect(p.primary).toBeNull();
    expect(p.headline).toBe("clear");
    expect(p.filters.followUp).toEqual([`brief:${DATE}`]);
    expect(p.briefSlotFree).toBe(true);
    expect(homeStateSummary(p)).toContain("brief=inbox;briefSlot=free");
    // Typing, a loading source or running work hold the slot.
    expect(homeState(inputs({ brief, editing: true })).briefSlotFree).toBe(false);
    expect(homeState(inputs({ brief, threads: { freshness: "loading", list: [] } })).briefSlotFree).toBe(false);
  });

  it("in the full mix leads with the oldest decision, keeps the brief and the warning, and settles once on reconnect", () => {
    const threads = ["w1", "w2", "f", "d", "r"].map(thread);
    const statuses = new Map<string, ThreadStatusView>([
      ["w1", { threadId: "w1", status: "needs-you", reason: "question", since: iso(-30) }],
      ["w2", { threadId: "w2", status: "needs-you", reason: "plan", since: iso(-10) }],
      ["f", { threadId: "f", status: "error", reason: null, since: iso(-5) }]
    ]);
    const runs: RunSnapshot[] = [{ id: "r-r", threadId: "r", workspaceId: "hub", agent: "claude", status: "running", startedAt: iso(-2), lastSeq: 1 }];
    const week: AccountSnapshot = {
      agent: "claude",
      displayName: "Claude",
      quota: { source: "live", observedAt: iso(0), activeGroup: "all", groups: [{ name: "all", windows: [{ window: "5h", usedFraction: 0.1, resetsAt: iso(100) }, { window: "week", usedFraction: 0.82, resetsAt: iso(3000) }] }] },
      models: [],
      selection: { model: "m", effort: null },
      cliDefault: null
    };
    const shown = offerView({ state: "shown", claimant: "me" });
    const base = {
      threads: { freshness: "current" as const, list: threads },
      activity: { freshness: "current" as const, statuses, runs, awaitingReply: new Set<string>(), unseen: [], pendingReviews: [] },
      worktrees: { freshness: "current" as const, byThread: { d: { threadId: "d", branch: "feat/d", targetBranch: "main", changedCount: 2, totalAdditions: 4, totalDeletions: 1, aheadCommits: 0 } } },
      usage: { freshness: "current" as const, accounts: [week] },
      brief: { freshness: "current" as const, offer: shown, recent: [], shown: shownOf(shown) }
    };
    const p = homeState(inputs(base));
    expect(p.primary).toMatchObject({ kind: "wait", target: { threadId: "w1" } });
    expect(p.otherUrgent).toEqual([{ kind: "wait", count: 1 }, { kind: "failure", count: 1 }]);
    expect(p.warning?.kind).toBe("usage-warning");
    expect(p.briefSlotFree).toBe(false);
    // The brief this surface showed is still a row with its two lines, behind the urgent ones.
    const briefRow = p.rows.find((r) => r.key === `brief:${DATE}`)!;
    expect(briefRow.facts[0]).toMatchObject({ kind: "brief", brief: { lines: [{ action: "Verify Undo on iPhone" }] } });
    expect(new Set(p.filters.all).size).toBe(p.filters.all.length);
    // Disconnected: never clear, the brief never takes the slot.
    const down = homeState(inputs({ ...base, activity: { ...base.activity, freshness: "offline" } }));
    expect(down.headline).toBe("busy");
    expect(down.briefSlotFree).toBe(false);
  });

  it("keeps the selection on the brief while it moves from Inbox to Home and back after Later (P13)", () => {
    const waiting = homeState(inputs({ brief: { freshness: "current", offer: offerView(), recent: [], shown: null } }));
    const shown = offerView({ state: "shown", claimant: "me" });
    const onHome = homeState(inputs({ brief: { freshness: "current", offer: shown, recent: [], shown: shownOf(shown) } }), { keys: waiting.filters.all, selectedKey: `brief:${DATE}` });
    expect(onHome.selectedKey).toBe(`brief:${DATE}`);
    expect(onHome.primary?.kind).toBe("brief");
    const later = homeState(inputs({ brief: { freshness: "current", offer: offerView({ state: "later" }), recent: [], shown: null } }), { keys: onHome.filters.all, selectedKey: onHome.selectedKey });
    expect(later.selectedKey).toBe(`brief:${DATE}`);
    expect(later.primary).toBeNull();
    // Decided: the row goes, the selection moves to its neighbour and never to a stale target.
    expect(reconcileSelection([`brief:${DATE}`, "thread:x"], ["thread:x"], `brief:${DATE}`)).toBe("thread:x");
  });

  it("keeps an older day's waiting brief in Inbox, one row per date, and drops decided ones", () => {
    const today = offerView({ date: "2026-12-15", state: "ready" });
    const recent = [
      { date: "2026-12-15", headline: "h", status: "pending" as const, verdictAt: null },
      { date: "2026-12-14", headline: "h", status: "pending" as const, verdictAt: null },
      { date: "2026-12-13", headline: "h", status: "approved" as const, verdictAt: iso(-2000) }
    ];
    const p = homeState(inputs({ brief: { freshness: "current", offer: today, recent, shown: null } }));
    expect(p.filters.followUp).toEqual(["brief:2026-12-15", "brief:2026-12-14"]);
  });

  it("with Calm UI off or the watch loop off there is no brief at all (P18)", () => {
    const p = homeState(inputs({ brief: null }));
    expect(p.rows).toEqual([]);
    expect(p.sources.find((s) => s.id === "brief")).toMatchObject({ freshness: "unavailable", required: false });
  });
});
