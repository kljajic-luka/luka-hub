import { ChevronRight, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { HomeStory as Story, HomeStoryCommand } from "../../utils/homeStory.ts";

/**
 * Home B's story above the message bar (ADR 0067, Calm slice 10e): the question with its two
 * answers, the failure with Retry and Inspect, the morning brief with Review plan and Later. It is
 * placed apart from the editor, so a story arriving or leaving moves no text and takes no focus.
 * It has no live region of its own: the slot on the bar's edge says each story once.
 */
export function HomeStory({ story, onCommand }: { story: Story; onCommand: (command: HomeStoryCommand) => void }) {
  const body = story.eyebrow || story.title || story.lines.length > 0 || story.actions.length > 0;
  if (!body && !story.warning && !story.more && !story.notice) return null;
  return (
    <section aria-label="What needs you" data-home-story={story.kind} className="home-story">
      {story.warning && (
        <button type="button" className="home-story-warning" onClick={() => onCommand(story.warning!.command)}>
          {story.warning.text}
        </button>
      )}
      {story.eyebrow && <p className="home-story-eyebrow">{story.eyebrow}</p>}
      {story.title && <h2 className="home-story-title">{story.title}</h2>}
      {story.lines.length > 0 && (
        <ul className="home-story-lines">
          {story.lines.map((l, i) => (
            <li key={i}>
              {l.project && <span className="home-story-project">{l.project}</span>}
              <span className="home-story-action">{l.action}</span>
            </li>
          ))}
        </ul>
      )}
      {story.detail && <p className="home-story-detail">{story.detail}</p>}
      {(story.actions.length > 0 || story.more) && (
        <div className="home-story-actions">
          {story.actions.map((a) => (
            <button
              key={a.id}
              type="button"
              data-story-action={a.id}
              data-tone={a.tone}
              aria-pressed={a.tone === "option" ? Boolean(a.pressed) : undefined}
              aria-disabled={a.disabled || undefined}
              onClick={() => {
                if (!a.disabled) onCommand(a.command);
              }}
              className="home-story-button press"
            >
              {a.command.type === "retry" && <RotateCcw aria-hidden className="h-[15px] w-[15px]" strokeWidth={2} />}
              {a.label}
            </button>
          ))}
          {story.more && (
            <button type="button" data-story-action="more" className="home-story-button" data-tone="quiet" onClick={() => onCommand(story.more!.command)}>
              {story.more.text}
            </button>
          )}
        </div>
      )}
      {story.notice && <p className="home-story-notice">{story.notice}</p>}
    </section>
  );
}

/**
 * The line beside Soot on the bar's edge, and Home's one live region. Running work is one line
 * that opens its thread; checking says so and never claims clear. Each story is said once: the
 * same words again are no news.
 */
export function HomeSlotLine({ story, onCommand }: { story: Story; onCommand: (command: HomeStoryCommand) => void }) {
  const [said, setSaid] = useState("");
  const last = useRef("");
  useEffect(() => {
    const next = [story.announce, story.notice].filter(Boolean).join(". ");
    if (next === last.current) return;
    last.current = next;
    setSaid(next);
  }, [story.announce, story.notice]);
  const line = story.line;
  const kind = story.kind === "running" ? "working" : story.kind === "checking" ? "idle" : story.kind;
  return (
    <span className="calm-status" data-calm-status={kind} data-home-line="">
      {line &&
        (line.command ? (
          <button type="button" className="calm-status-line pointer-events-auto" onClick={() => onCommand(line.command!)}>
            <span className="truncate">{line.text}</span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
          </button>
        ) : (
          <span className="calm-status-line">
            <span className="truncate">{line.text}</span>
          </span>
        ))}
      <span className="sr-only" role="status">
        {said}
      </span>
    </span>
  );
}
