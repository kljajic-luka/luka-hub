import { outputFamily } from "@luka-ai-hub/core/runOutputs";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useContext, useEffect, useRef, type CSSProperties } from "react";
import { OutputView } from "../../components/OutputView.tsx";
import { OutputDelete } from "../../utils/outputCollections.ts";
import { FAMILY, number } from "./families.ts";
import { Picture, Swipe } from "./Swipe.tsx";
import type { MarksHere } from "./useFileMarks.ts";
import { usePointing } from "./usePointing.tsx";
import { typing, type useStage } from "./useStage.ts";

/**
 * The open file with the way to the others. `over`: over the thread, with the title bar and the
 * message box around it. `touch`: fingers go through the files, and what they need is in `Swipe`.
 */
export function Stage({ stage, over, touch = false, marks, showToast }: {
  stage: ReturnType<typeof useStage>; over: boolean; touch?: boolean;
  /** What he marked for his next message. Null: this thread's message box takes no marks. */
  marks: MarksHere | null; showToast: (message: string) => void;
}) {
  const { file, files, at, click, step, close, escape } = stage;
  const remove = useContext(OutputDelete);
  const body = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);

  const pointing = usePointing({ file, marks, touch, body, showToast });
  // The view has its own Escape, for the question before a delete. A point comes first.
  const inView = useRef<(() => boolean) | null>(null);
  escape.current = () => pointing.escape() || Boolean(inView.current?.());

  useEffect(() => {
    if (!typing()) body.current?.focus({ preventScroll: true });
  }, [click]);

  if (!file) return null;
  const where = files.length > 1 && at >= 0 ? `${number(at + 1)} of ${number(files.length)}` : "";
  const said = [file.title, FAMILY[outputFamily(file)], where].filter(Boolean).join(", ");
  const beside = (by: 1 | -1) => {
    const [label, Icon, end] = by > 0 ? ["Next file", ChevronRight, at === files.length - 1] as const : ["Previous file", ChevronLeft, at === 0] as const;
    // It keeps the focus at the end of the list, so it is never really disabled.
    return (
      <button type="button" aria-label={label} title={`${label} (${by > 0 ? "→" : "←"})`} aria-disabled={end || undefined} onClick={() => step(by)} className="btn-icon btn-icon-sm hit-44">
        <Icon aria-hidden className="h-4 w-4" />
      </button>
    );
  };
  return (
    <div ref={root} data-touch={touch || undefined} data-files-stage={over ? "over" : "beside"} data-craft="files-stage" role={over ? "region" : undefined} aria-label={over ? "Open file" : undefined}
      style={file.tint ? { "--tint": file.tint } as CSSProperties : undefined} className="file-stage">
      <p role="status" className="sr-only">{said}</p>
      {touch && <div className="file-ground" />}
      <OutputView output={file} onClose={() => close("close")} onDelete={remove} escape={inView} lead={pointing.buttons}
        picture={file.kind === "image" ? <div className="file-mat"><Picture key={file.id} file={file} here pointing={pointing} /></div> : undefined}
        body={{ ref: body, label: said, className: "file-stage-body" }}
        frame={touch ? (words) => <Swipe stage={stage} root={root} body={body} said={said} pointing={pointing}>{words}</Swipe> : undefined}
        nav={where && (
          <div className="file-stage-nav">
            {beside(-1)}
            <span aria-hidden className="tabular-nums">{where}</span>
            {beside(1)}
          </div>
        )} />
    </div>
  );
}
