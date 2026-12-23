import type { RunOutputRecord as Output } from "./messages.ts";

/** The list a file was opened from. It goes when the file is there, and Escape brings it back. */
export interface FromWall {
  close: () => void;
  reopen: (path: string) => void;
}

/** The open file. Its thread is `scope`, so another thread never shows it. */
export interface Opened {
  file: Output;
  scope: string;
  /** What opened it, also when the reply was drawn again since. */
  opener: () => HTMLElement | null;
  wall?: FromWall;
  /** Counts the clicks, so a file that is opened again takes the focus again. */
  click: number;
}
