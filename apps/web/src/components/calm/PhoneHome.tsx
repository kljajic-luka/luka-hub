import { AlertTriangle, ChevronRight, FileDiff, FileText, MessageCircleQuestion, RotateCcw, Sun } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { AttentionItem, PhoneHome as Home, RunningLine as Line } from "../../utils/homeAttention.ts";
import type { HomeStory } from "../../utils/homeStory.ts";
import { formatElapsed } from "../../utils/sidebarGroups.ts";
import type { ThreadRecord, WorkspaceWithMeta } from "../../types.ts";
import type { HomeProjection } from "../../utils/homeState.ts";
import { attentionEntries, inboxEntries } from "../../utils/macInbox.ts";
import { useInboxNews } from "../MacInbox.tsx";

const ICON: Record<AttentionItem["tone"], ReactNode> = {
  needs: <MessageCircleQuestion aria-hidden size={22} strokeWidth={1.8} />,
  failed: <AlertTriangle aria-hidden size={22} strokeWidth={1.8} />,
  review: <FileDiff aria-hidden size={22} strokeWidth={1.8} />,
  brief: <Sun aria-hidden size={22} strokeWidth={1.8} />,
  quiet: <FileText aria-hidden size={22} strokeWidth={1.8} />
};

export interface PhoneHomeProps {
  home: Home;
  /** Work and fresh reports: the length of the list View all opens. */
  count: number;
  /** What the hub offers in one tap for the card (slice 10c), as Home B's story says it. */
  story: HomeStory | null;
  onItem: (item: AttentionItem) => void;
  onStory: (command: HomeStory["actions"][number]["command"]) => void;
  onDismiss: (threadId: string) => void;
  onViewAll: () => void;
  onMoreTools: () => void;
  onThread: (thread: ThreadRecord) => void;
}

/** Phone Home with View all's count taken from the very list View all opens. */
export function PhoneHomeView(
  p: Omit<PhoneHomeProps, "count"> & {
    state: HomeProjection | null;
    workspaces: WorkspaceWithMeta[];
    threads: ThreadRecord[];
    openedBriefDate: string | null;
    recent: string[];
  }
) {
  const { companies, news } = useInboxNews();
  const count = p.state ? attentionEntries(inboxEntries(p.state, p.workspaces, p.threads, companies.projects, p.openedBriefDate, p.recent, news)).length : 0;
  return <PhoneHome {...p} count={count} />;
}

/**
 * Phone Home (ADR 0073 NavA): one direct action with its project, View all with the real count,
 * up to two recent threads and More tools. Each row is one target, whole-row tappable, and opens
 * the exact object (ADR 0075 F16, F17, F23). Nothing here holds a selected look (F25).
 */
export function PhoneHome({ home, count, story, onItem, onStory, onDismiss, onViewAll, onMoreTools, onThread }: PhoneHomeProps) {
  const { primary, recents } = home;
  // The hub's one-tap answers or a verified retry, when they belong to the card (slice 10c).
  const extra = story?.actions.filter((a) => a.tone === "option" || a.command.type === "retry" || a.command.type === "later") ?? [];
  const leads = primary && story && (story.kind === "needs" || story.kind === "failed" || story.kind === "morning");
  return (
    <section aria-label="Home" data-phone-home className="phone-home">
      {story?.warning && (
        <button type="button" className="phone-home-warning press" onClick={() => onStory(story.warning!.command)}>
          {story.warning.text}
        </button>
      )}
      {primary && (
        <div className="phone-home-lead">
          <button
            type="button"
            data-phone-card={primary.tone}
            className="phone-home-card press"
            onClick={() => onItem(primary)}
          >
            <span className="phone-home-icon" data-tone={primary.tone}>
              {ICON[primary.tone]}
            </span>
            <span className="min-w-0 flex-1">
              <span className="phone-home-title">{primary.title}</span>
              {primary.context && <span className="phone-home-context">{primary.context}</span>}
            </span>
            <ChevronRight aria-hidden size={20} className="shrink-0 text-fg-3" />
          </button>
          {((leads && extra.length > 0) || primary.failure || story?.notice) && (
            <div className="phone-home-actions">
              {leads &&
                extra.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    data-story-action={a.id}
                    data-tone={a.tone}
                    aria-pressed={a.tone === "option" ? Boolean(a.pressed) : undefined}
                    aria-disabled={a.disabled || undefined}
                    className="phone-home-action press"
                    onClick={() => {
                      if (!a.disabled) onStory(a.command);
                    }}
                  >
                    {a.command.type === "retry" && <RotateCcw aria-hidden size={15} strokeWidth={2} />}
                    {a.label}
                  </button>
                ))}
              {primary.failure && (
                <button type="button" data-story-action="dismiss" className="phone-home-action press" data-tone="quiet" onClick={() => onDismiss(primary.failure!.threadId)}>
                  Dismiss
                </button>
              )}
              {story?.notice && <p className="phone-home-notice">{story.notice}</p>}
            </div>
          )}
        </div>
      )}
      {count > 1 && (
        <button type="button" data-phone-view-all className="phone-home-row phone-home-quiet press" onClick={onViewAll}>
          <span className="flex-1 text-left">View all</span>
          <span className="phone-home-count">{count}</span>
          <ChevronRight aria-hidden size={18} className="shrink-0 text-fg-3" />
        </button>
      )}
      {recents.length > 0 && (
        <div role="group" aria-labelledby="phone-home-recent">
          <h2 id="phone-home-recent" className="phone-home-heading">
            Recent
          </h2>
          {recents.map(({ thread, context }) => (
            <button
              key={thread.id}
              type="button"
              data-phone-recent={thread.id}
              className="phone-home-row press"
              onClick={() => onThread(thread)}
            >
              <span className="min-w-0 flex-1 text-left">
                <span className="phone-home-title">{thread.title}</span>
                <span className="phone-home-context">{context}</span>
              </span>
              <ChevronRight aria-hidden size={20} className="shrink-0 text-fg-3" />
            </button>
          ))}
        </div>
      )}
      <button type="button" data-phone-more-tools className="phone-home-row phone-home-quiet press" onClick={onMoreTools}>
        <span className="flex-1 text-left">More tools</span>
        <ChevronRight aria-hidden size={18} className="shrink-0 text-fg-3" />
      </button>
    </section>
  );
}

/**
 * Work in progress on Home, beside Soot (ADR 0075 F65): project, the real step and the elapsed
 * time in one line that opens the run. The clock ticks in the picture only; the accessible name
 * is the line without it, so a screen reader is not told a new time every second.
 */
export function RunningLine({ line, onOpen }: { line: Line; onOpen: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const elapsed = line.since > 0 ? formatElapsed(new Date(line.since).toISOString(), now) : "";
  return (
    <button type="button" data-home-running={line.threadId} className="phone-home-running pointer-events-auto press" aria-label={`Running. ${line.text}. Open`} onClick={onOpen}>
      <span className="truncate">{line.text}</span>
      {elapsed && (
        <span aria-hidden className="shrink-0 tabular-nums">
          {" · "}
          {elapsed}
        </span>
      )}
      <ChevronRight aria-hidden size={14} strokeWidth={2} className="shrink-0" />
    </button>
  );
}
