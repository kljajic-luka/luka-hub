import { lazy } from "react";

export { Still } from "./Still.tsx";
export { FILES_IN_WORDS, FilesAfterWords, FilesInReply } from "./InReply.tsx";
export { FilesWhileRunning } from "./Running.tsx";
export { OpenFileContext, ThreadFilesContext } from "./filesContext.ts";
export { useStage } from "./useStage.ts";

/** The open file is fetched with the first click on one, and on a touch screen when a reply has files. */
export const LazyStage = lazy(() => import("./Stage.tsx").then((m) => ({ default: m.Stage })));
export { MarkChips } from "./MarkChips.tsx";
export type { Marks } from "./marks.ts";
export { useFileMarks } from "./useFileMarks.ts";
