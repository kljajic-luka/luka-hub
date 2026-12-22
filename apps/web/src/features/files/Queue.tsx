import { Check, Copy } from "lucide-react";
import { useContext, useState } from "react";
import { fetchOutputText } from "../../shared/api/outputs.ts";
import { copyToClipboard } from "../../utils/format.ts";
import { copyOutputToClipboard } from "../../utils/outputCopy.ts";
import { noteCopied, readCopied } from "./copied.ts";
import { saysMissing } from "./FileName.tsx";
import { InReplyContext } from "./filesContext.ts";
import type { QueueItem } from "./placement.ts";

/** Rule 3: a list of prompts. Each one has Copy, and the next one to copy is marked. */
export function Queue({ items, first }: { items: QueueItem[]; first: number }) {
  const reply = useContext(InReplyContext);
  const [copied, setCopied] = useState(readCopied);
  const [failed, setFailed] = useState<string | null>(null);
  const next = items.find(({ file }) => !file.missing && !copied.includes(file.id));

  async function copy({ file }: QueueItem) {
    setFailed(null);
    const { ok } = await copyOutputToClipboard({ outputId: file.id, fetchText: () => fetchOutputText(file), copyText: copyToClipboard });
    if (ok) setCopied((before) => [...before, ...noteCopied(file.id)]);
    else setFailed(file.id);
  }

  return (
    <ol data-file-queue className="file-queue">
      {items.map((item, i) => {
        const { file, label, note } = item;
        const done = copied.includes(file.id);
        const isNext = item === next;
        const words = failed === file.id ? "Try again" : done ? "Copied" : "Copy";
        return (
          <li key={`${file.id}-${i}`} aria-current={isNext ? "step" : undefined} data-copied={done || undefined} className="file-queue-item">
            <span aria-hidden className="file-queue-number">{done ? <Check className="h-3 w-3" /> : first + i}</span>
            {file.missing ? (
              <span className="min-w-0 flex-1 text-fg-3"><s>{label}</s> <span className="text-meta">{saysMissing}</span></span>
            ) : (
              <>
                <button type="button" aria-label={`Open ${label}, document`} onClick={(event) => reply?.open(file, event.currentTarget)} className="file-queue-open">
                  <span className="block truncate font-medium">{label}</span>
                  {note && <span className="block truncate text-meta text-fg-3">{note}</span>}
                </button>
                <button type="button" aria-label={failed === file.id ? `Copy failed. Try ${label} again` : `${words} ${label}`} onClick={() => void copy(item)}
                  className={`btn btn-sm hit-44 shrink-0 ${isNext ? "btn-primary" : "btn-ghost"}`}>
                  {done ? <Check aria-hidden className="h-3.5 w-3.5" /> : <Copy aria-hidden className="h-3.5 w-3.5" />}{words}
                </button>
              </>
            )}
          </li>
        );
      })}
    </ol>
  );
}
