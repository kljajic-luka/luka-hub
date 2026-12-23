import { POSTER_SIZE } from "@luka-ai-hub/core/runOutputs";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { ReportText } from "../../components/OutputView.tsx";
import { getOutputContentUrl, getOutputStillUrl, outputAvailable } from "../../shared/api/outputs.ts";
import type { RunOutputRecord as Output } from "../../shared/types/messages.ts";
import { FileIcon } from "./FileName.tsx";
import { Still } from "./Still.tsx";
import { arrive, arrived, depart, placeOf } from "./travel.ts";
import type { Pointing } from "./usePointing.tsx";
import { typing, type useStage } from "./useStage.ts";
import { useTouch } from "./useTouch.ts";

/**
 * The small picture is there at once, and the original comes over it. Both have the same place.
 * The original waits until the picture has stopped: to draw a large one takes longer than the way there.
 */
export function Picture({ file, here, name = here ? file.title : "", pointing, children }: {
  file: Output; here: boolean; name?: string; pointing?: Pick<Pointing, "over" | "click">; children?: ReactNode;
}) {
  const key = `${file.id}/${file.version}`;
  const [read, setRead] = useState<{ key: string; width: number; height: number } | null>(null);
  // Never the size the browser reads from a poster: Safari can say 87 x 54 of one of 1280 x 800.
  // Of a picture it is right, and a record without a size has no other.
  const { width, height } = file.kind === "mockup" ? POSTER_SIZE : file.width && file.height ? file : read?.key === key ? read : { width: undefined, height: undefined };
  const own = getOutputContentUrl(file);
  const small = getOutputStillUrl(file);
  const sized = Boolean(width && height);
  const [still, setStill] = useState(false);
  useEffect(() => {
    if (!here) return setStill(false);
    const timer = setTimeout(() => setStill(true), arrived());
    return () => clearTimeout(timer);
  }, [here]);
  return (
    <div className="file-picture" data-sized={sized || undefined} data-points={(sized && pointing?.click && true) || undefined} onClick={sized ? pointing?.click : undefined} style={sized ? { "--w": width, "--ratio": width! / height! } as CSSProperties : undefined}>
      {(sized || !here) && <Still output={file} alt={name} className="" loading="eager">{children}</Still>}
      {here && (!sized || (still && small !== own)) && <img src={own} alt={sized ? "" : name} decoding="async" onError={() => void outputAvailable(file.id)}
        onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => naturalWidth && !sized && setRead({ key, width: naturalWidth, height: naturalHeight })} />}
      {sized && pointing?.over}
    </div>
  );
}

/** An agent's page is a picture until it is tapped. Then it runs, in the box it always had. */
function Design({ file, runs, run }: { file: Output; runs: boolean; run: () => void }) {
  const [there, setThere] = useState(false);
  const plate = <div className="file-plate"><FileIcon file={file} className="h-6 w-6" />{file.title}</div>;
  return (
    <>
      {file.version && file.still !== false ? <Picture file={file} here={false} name={runs ? "" : file.title}>{plate}</Picture> : plate}
      {runs
        ? <iframe title={file.title} src={`${getOutputContentUrl(file)}${file.version ? "&" : "?"}touch`} sandbox="allow-scripts" onLoad={() => setThere(true)} data-there={there || undefined} className="file-page" />
        : <button type="button" onClick={run} aria-label={`Run ${file.title}`} className="file-run"><span className="btn btn-sm">Tap to run</span></button>}
    </>
  );
}

/** What the file next to this one looks like while it comes in. A page does not run and a text is its start. */
function Beside({ file }: { file: Output }) {
  if (file.kind === "report" && file.previewText) return <ReportText output={file} text={file.previewText} />;
  return <div className="file-plate"><FileIcon file={file} className="h-6 w-6" />{file.filename}</div>;
}

/** The open file on a touch screen, with its neighbours to the left and right of it. */
export function Swipe({ stage, root, body, said, pointing, children }: {
  stage: ReturnType<typeof useStage>; root: RefObject<HTMLDivElement | null>; body: RefObject<HTMLDivElement | null>; said: string; pointing: Pointing;
  /** A text or a file without a viewer, as every stage draws it. */
  children: ReactNode;
}) {
  const { files, at, click, opener, step, close, leave } = stage;
  const file = stage.file!;
  const track = useRef<HTMLDivElement>(null);
  const ends = { previous: at > 0, next: at >= 0 && at < files.length - 1 };
  useTouch({ stage: root, track, file, ends, step, close, hold: pointing.hold });

  // The tap that opened a page is the tap that runs it. One that a swipe brought waits for its own.
  const [ran, setRan] = useState({ click, id: file.id });
  if (ran.click !== click) setRan({ click, id: file.id });
  else if (ran.id && ran.id !== file.id) setRan({ click, id: "" });

  const from = useRef({ opener, place: "" });
  useLayoutEffect(() => {
    from.current = { opener, place: placeOf(document.querySelector(".thread-scroller")) };
    // Not `root`: the one around this gets its ref after this has run.
    const el = track.current?.closest<HTMLElement>(".file-stage");
    if (el) arrive(el, opener);
  }, [click]);
  useEffect(() => {
    leave.current = () => {
      const el = root.current;
      const same = placeOf(document.querySelector(".thread-scroller")) === from.current.place;
      return el ? depart(el, { file, opener: from.current.opener, same, sideways: Boolean(el.style.transform) }) : undefined;
    };
    return () => void (leave.current = null);
  }, [file, leave]);
  // The focus was in the file that went out of sight.
  useLayoutEffect(() => {
    if (document.activeElement === document.body && !typing()) body.current?.focus({ preventScroll: true });
  }, [file.id]);

  const panes = at < 0 ? [{ f: file, i: 0 }] : [-1, 0, 1].flatMap((i) => (files[at + i] ? [{ f: files[at + i]!, i }] : []));
  return (
    <div className="file-swipe">
      <div ref={track} className="file-track">
        {panes.map(({ f, i }) => {
          const here = i === 0;
          const drawn = f.kind === "image" || f.kind === "mockup";
          return (
            <div key={f.id} className="file-pane" data-kind={drawn ? "picture" : "text"} style={{ "--i": i } as CSSProperties}
              {...(here ? { "data-here": "", ref: body, tabIndex: 0, role: "group", "aria-label": said } : { inert: true, "aria-hidden": true })}>
              <div className="file-lift">
                {f.kind === "image" ? <Picture file={f} here={here} pointing={here ? pointing : undefined} />
                  : f.kind === "mockup" ? <Design file={f} runs={here && ran.id === f.id} run={() => setRan({ click, id: f.id })} />
                    : here ? children : <Beside file={f} />}
              </div>
            </div>
          );
        })}
      </div>
      {pointing.strip}
    </div>
  );
}
