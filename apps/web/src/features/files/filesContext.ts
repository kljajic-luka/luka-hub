import { createContext, type RefObject } from "react";
import type { RunOutputRecord as Output } from "../../shared/types/messages.ts";
import type { LiveRow } from "./liveRow.ts";
import type { Placement, ReplyFiles } from "./placement.ts";
import type { FromWall } from "../../shared/types/stage.ts";

export interface InReply extends ReplyFiles {
  /** The run still works: names only, and one without a record is on its way. */
  live: boolean;
  placed: Placement[];
  /** The files of the running reply so far, and where they are drawn. */
  row: LiveRow | null;
  rowRef: RefObject<HTMLDivElement | null>;
  open: (file: Output, button?: HTMLButtonElement, wall?: FromWall) => void;
  /** A file this reply does not know: the hub looks it up, or says why it does not open. */
  openPath: (path: string) => void;
}

/** Null with the switch `filesInReply` off, and around text that is no reply. */
export const InReplyContext = createContext<InReply | null>(null);

/** The file on the stage. Null: there is no stage, and a file opens in the old preview. */
export const OpenFileContext = createContext<{ id: string | null } | null>(null);

/** Saved files of the open thread, for a name that means a file of an earlier run. */
export const ThreadFilesContext = createContext<Output[]>([]);
