import { lazy } from "react";

export { Still } from "./Still.tsx";
export { FILES_IN_WORDS, FilesAfterWords, FilesInReply } from "./InReply.tsx";
export { FilesWhileRunning } from "./Running.tsx";
export { OpenFileContext, ThreadFilesContext } from "./filesContext.ts";
export { useStage } from "./useStage.ts";

/** The open file is fetched with the first click on one. */
export const LazyStage = lazy(() => import("./Stage.tsx").then((m) => ({ default: m.Stage })));
