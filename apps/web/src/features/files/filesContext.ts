import type { OutputFamily } from "@luka-ai-hub/core/runOutputs";
import { createContext } from "react";
import type { RunOutputRecord as Output } from "../../shared/types/messages.ts";
import type { Placement, ReplyFiles } from "./placement.ts";

export interface InReply extends ReplyFiles {
  /** The run still works: names only, and one without a record is on its way. */
  live: boolean;
  placed: Placement[];
  open: (file: Output, button?: HTMLButtonElement) => void;
  /** A file this reply does not know: the hub looks it up, or says why it does not open. */
  openPath: (path: string) => void;
}

/** Null with the switch `filesInReply` off, and around text that is no reply. */
export const InReplyContext = createContext<InReply | null>(null);

/** Saved files of the open thread, for a name that means a file of an earlier run. */
export const ThreadFilesContext = createContext<Output[]>([]);

/** How a file is called out loud, and by the last line. */
export const FAMILY: Record<OutputFamily, string> = { design: "design", picture: "picture", clip: "clip", document: "document", other: "other file" };
