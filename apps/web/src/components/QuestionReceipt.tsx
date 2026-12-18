import { Check, ChevronRight, Copy } from "lucide-react";
import { useState } from "react";
import type { InteractiveQuestion } from "../types.ts";
import { answerPairs, answerRecord, answersPromptKey, OTHER_KEY } from "../utils/questionCard.ts";
import { useQuestionDraft, type QuestionDraft } from "../utils/questionDrafts.ts";
import { copyToClipboard } from "../utils/format.ts";

/** Pairs shown without a tap; a longer batch folds the rest behind "Show all". */
export const ANSWERS_SHOWN = 3;

const draftText = (draft: QuestionDraft, id: string) =>
  [...(draft.selected[id] ?? []).filter(v => v !== OTHER_KEY), draft.customText[id]?.trim()].filter(Boolean).join("\n");

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" aria-label={copied ? "Copied" : label} className="btn-icon shrink-0"
      onClick={async () => setCopied(await copyToClipboard(text))}>
      {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
    </button>
  );
}

/** A local draft is never part of the saved answers, even if another device answered. */
function UnsentDraft({ text }: { text: string }) {
  return (
    <div className="flex items-start gap-2 text-fg-2">
      <p className="min-w-0 whitespace-pre-wrap">Unsent draft · {text}</p>
      <CopyButton text={text} label="Copy draft" />
    </div>
  );
}

/**
 * What a question card leaves in the thread. Answered: the questions with Luka's answers,
 * in the card's own place, so the turn that carried them needs no bubble. Set aside: one
 * muted line that opens the questions.
 */
export function QuestionReceipt({ messageId, questions, answers, notes, answeredAt }: {
  messageId: string;
  questions: InteractiveQuestion[];
  answers?: Record<string, string | string[]>;
  /** Words written beside a pick (ADR 0079), shown exactly, line breaks kept. */
  notes?: Record<string, string>;
  answeredAt?: string;
}) {
  const [draft] = useQuestionDraft(messageId);
  const [open, setOpen] = useState(false);
  // Only a card answered just now settles in; history is simply there.
  const [fresh] = useState(() => !!answeredAt && Date.now() - Date.parse(answeredAt) < 2000);
  const pairs = answers ? answerPairs(questions, answers, notes) : [];
  const time = answeredAt && new Date(answeredAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

  if (answers && pairs.length > 0) {
    const pair = (p: (typeof pairs)[number]) => {
      const local = draftText(draft, p.id);
      return (
        <div key={p.id} data-answer className="space-y-0.5">
          <p className="text-meta text-fg-3">{p.question}</p>
          <p className="whitespace-pre-wrap text-ui text-fg">
            {p.answer}
            {p.recommended && <span className="ml-2 text-meta text-fg-3">Recommended</span>}
          </p>
          {p.note && <p data-answer-note className="whitespace-pre-wrap text-ui text-fg-2"><span className="text-meta text-fg-3">Note · </span>{p.note}</p>}
          {local && <UnsentDraft text={local} />}
        </div>
      );
    };
    const rest = pairs.slice(ANSWERS_SHOWN);
    return (
      <div data-craft="question-record" data-answered data-prompt-key={answersPromptKey(messageId)} role="group" aria-label="Your answers"
        className={`mt-2 [overflow-wrap:anywhere]${fresh ? " answers-settle" : ""}`}>
        <div className="flex min-h-[44px] items-center gap-2 text-meta text-fg-3">
          <Check className="size-4 shrink-0 text-success-fg" aria-hidden />
          <span>Answered</span>
          {time && <span className="shrink-0 tabular-nums">· {time}</span>}
          <CopyButton text={answerRecord(questions, answers, notes).detail} label="Copy answers" />
        </div>
        <div className="border-l border-hairline pl-3">
          <div className="space-y-3">{pairs.slice(0, ANSWERS_SHOWN).map(pair)}</div>
          {rest.length > 0 && <>
            <div className="activity-body" data-expanded={open} inert={!open}>
              <div className="min-h-0 overflow-hidden"><div className="space-y-3 pt-3">{rest.map(pair)}</div></div>
            </div>
            <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
              className="flex min-h-[44px] items-center gap-1 rounded-md text-meta text-fg-3 hover:text-fg">
              {open ? "Show fewer" : `Show all ${pairs.length}`}
              <ChevronRight className={`size-4 shrink-0 ${open ? "-rotate-90" : "rotate-90"}`} aria-hidden />
            </button>
          </>}
        </div>
      </div>
    );
  }

  return (
    <div data-craft="question-record" className="mt-2 text-meta text-fg-3">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex max-w-full min-h-[44px] list-none items-center gap-2 rounded-md hover:text-fg">
        <span className="min-w-0 truncate">{`${questions.length} question${questions.length === 1 ? "" : "s"} set aside`}</span>
        {!open && <span>View</span>}
        <ChevronRight className={`size-4 shrink-0 ${open ? "rotate-90" : ""}`} aria-hidden />
      </button>
      <div className="activity-body" data-expanded={open} inert={!open}>
      <div className="min-h-0 overflow-hidden space-y-4 border-l border-hairline pl-3 text-ui text-fg-2 [overflow-wrap:anywhere]">
        {questions.map(q => {
          const local = draftText(draft, q.id);
          return (
            <div key={q.id} className="space-y-1">
              <p className="font-medium text-fg">{q.question}</p>
              {q.options.map(o => <p key={o.label}>{o.label}{o.reason && ` · ${o.reason}`}</p>)}
              {local && <UnsentDraft text={local} />}
            </div>
          );
        })}
      </div>
      </div>
    </div>
  );
}
