import { Check, ChevronRight, Copy } from "lucide-react";
import { useState } from "react";
import type { InteractiveQuestion } from "../types.ts";
import { answerRecord, OTHER_KEY } from "../utils/questionCard.ts";
import { useQuestionDraft } from "../utils/questionDrafts.ts";
import { copyToClipboard } from "../utils/format.ts";

/** A local draft is never part of the saved answers, even if another device answered. */
export function QuestionReceipt({ messageId, questions, answers, answeredAt }: {
  messageId: string;
  questions: InteractiveQuestion[];
  answers?: Record<string, string | string[]>;
  answeredAt?: string;
}) {
  const [draft] = useQuestionDraft(messageId);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<string>();
  const record = answers && answerRecord(questions, answers);
  const time = answeredAt && new Date(answeredAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return (
    <div data-craft="question-record" className="mt-2 text-meta text-fg-3">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex max-w-full min-h-[44px] list-none items-center gap-2 rounded-md hover:text-fg">
        {record && <Check className="size-4 shrink-0 text-success-fg" aria-hidden />}
        <span className="min-w-0 truncate">{record ? `You chose: ${record.short}` :
          `${questions.length} question${questions.length === 1 ? "" : "s"} set aside`}</span>
        {time && <span className="shrink-0 tabular-nums">· {time}</span>}
        {!open && <span>View</span>}
        <ChevronRight className={`size-4 shrink-0 ${open ? "rotate-90" : ""}`} aria-hidden />
      </button>
      <div className="activity-body" data-expanded={open} inert={!open}>
      <div className="min-h-0 overflow-hidden space-y-4 border-l border-hairline pl-3 text-ui text-fg-2 [overflow-wrap:anywhere]">
        {questions.map(q => {
          const answer = answers?.[q.id];
          const local = [...(draft.selected[q.id] ?? []).filter(v => v !== OTHER_KEY), draft.customText[q.id]].filter(Boolean).join("\n");
          return (
            <div key={q.id} className="space-y-1">
              <p className="font-medium text-fg">{q.question}</p>
              {answer ? <p>{Array.isArray(answer) ? answer.join(", ") : answer}</p> :
                q.options.map(o => <p key={o.label}>{o.label}{o.reason && ` · ${o.reason}`}</p>)}
              {local && <div className="flex items-start gap-2">
                <p className="min-w-0 whitespace-pre-wrap">Unsent draft · {local}</p>
                <button type="button" aria-label={copied === q.id ? "Copied" : "Copy draft"} className="btn-icon shrink-0"
                  onClick={async () => setCopied(await copyToClipboard(local) ? q.id : undefined)}>
                  {copied === q.id ? <Check className="size-4" /> : <Copy className="size-4" />}
                </button>
              </div>}
            </div>
          );
        })}
      </div>
      </div>
    </div>
  );
}
