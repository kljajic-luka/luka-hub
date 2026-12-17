import * as Popover from "@radix-ui/react-popover";
import {
  Camera,
  Check,
  ChevronDown,
  Command,
  Folder,
  FolderOpen,
  ImagePlus,
  Paperclip,
  Plus,
  X
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { holdNativeKeyboard } from "../../utils/nativeComposer.ts";

/** One more row of the + menu (Calm UI: Tidy up, Copy draft, Session context). */
export interface PlusMenuRow {
  id: string;
  label: string;
  icon: ReactNode;
  shortcut?: string;
  /** A current value shown at the right, such as "42%". */
  value?: string;
  disabled?: boolean;
  run: () => void;
}

/**
 * Home B (Calm slice 10e): the + and the draft's project are one control. Its menu starts with
 * where the draft goes; another project is "Move this draft here" (R23), never "open it" (R17).
 */
interface PlusMenuProject {
  name: string;
  destinations: Array<{ id: string; name: string; current: boolean }>;
  onBrowse: (workspaceId:string)=>void;
  onMove: (workspaceId: string) => void;
}

export interface AttachmentPlusMenuProps {
  /** False: file attachments are off, so the menu has no picker rows. */
  attach?: boolean;
  extra?: PlusMenuRow[];
  project?: PlusMenuProject;
  touch?: boolean;
  destinationOnly?: boolean;
  onPickPhotos: () => void;
  onPickCamera: () => void;
  onPickFiles: () => void;
  onOpenCommands: () => void;
}

const KEEPS_TYPING = { "data-keeps-typing": true } as const;

/**
 * Replaces the bare + trigger when attachments are enabled without altering the 32x32 button
 * geometry or stealing typing focus when dismissed.
 */
export function AttachmentPlusMenu({
  attach = true,
  extra,
  project,
  touch = false,
  destinationOnly = false,
  onPickPhotos,
  onPickCamera,
  onPickFiles,
  onOpenCommands
}: AttachmentPlusMenuProps) {
  const [open, setOpen] = useState(false);

  const runAction = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  const filesRow = (
    <button
      key="files"
      type="button"
      role="menuitem"
      data-attachment-pick={touch ? "files" : "finder"}
      onClick={() => runAction(onPickFiles)}
      className="att-plus-item hit-44"
    >
      {touch ? (
        <Folder aria-hidden className="h-4 w-4 shrink-0 text-fg-2" />
      ) : (
        <FolderOpen aria-hidden className="h-4 w-4 shrink-0 text-fg-2" />
      )}
      <span className="min-w-0 flex-1 text-left">
        {touch ? "Files" : "Choose from Finder"}
      </span>
    </button>
  );

  const photosRow = (
    <button
      key="photos"
      type="button"
      role="menuitem"
      data-attachment-pick="photos"
      onClick={() => runAction(onPickPhotos)}
      className="att-plus-item hit-44"
    >
      <ImagePlus aria-hidden className="h-4 w-4 shrink-0 text-fg-2" />
      <span className="min-w-0 flex-1 text-left">Photos</span>
    </button>
  );

  const cameraRow = (
    <button
      key="camera"
      type="button"
      role="menuitem"
      data-attachment-pick="camera"
      onClick={() => runAction(onPickCamera)}
      className="att-plus-item hit-44"
    >
      <Camera aria-hidden className="h-4 w-4 shrink-0 text-fg-2" />
      <span className="min-w-0 flex-1 text-left">Camera</span>
    </button>
  );

  const orderedRows = touch
    ? [photosRow, cameraRow, filesRow]
    : [filesRow, photosRow, cameraRow];

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        {project ? (
          <button
            type="button"
            data-attachment-plus-trigger
            data-home-project
            aria-label={destinationOnly ? "Project: " + project.name + ". Choose where this draft goes" : `${project.name}: where this draft goes. Move it, attach files or open actions`}
            title={destinationOnly ? project.name : `${project.name}: move this draft, attach files or open actions`}
            className="home-project press"
          >
            {!destinationOnly && <Plus aria-hidden className="h-4 w-4 shrink-0" strokeWidth={1.9} />}
            <span className="truncate">{project.name}</span>
            <ChevronDown aria-hidden className="h-3.5 w-3.5 shrink-0 text-fg-3" strokeWidth={1.9} />
          </button>
        ) : (
          <button
            type="button"
            data-attachment-plus-trigger
            aria-label="Attach files or open actions"
            title="Attach files or open actions (⌘K)"
            className="btn-icon btn-icon-sm !h-8 !w-8 shrink-0 data-[state=open]:bg-surface-hover"
          >
            <Plus className="h-[18px] w-[18px]" />
          </button>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          role="menu"
          aria-label={destinationOnly ? "Project destination" : project ? "Project and actions" : "Attach files or open actions"}
          data-attachment-plus-menu
          className="menu anim-pop att-plus-menu p-1.5"
        >
          {project && (
            <>
              <div role="group" aria-label="Where this draft goes" className="flex flex-col gap-0.5">
                {project.destinations.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={d.current}
                    title={d.current ? "Browse project threads" : undefined}
                    data-destination={d.id}
                    onClick={() => runAction(() => (d.current ? project.onBrowse(d.id) : project.onMove(d.id)))}
                    className="att-plus-item hit-44 !h-auto !py-1.5"
                  >
                    {d.current ? <Check aria-hidden className="h-4 w-4 shrink-0 text-fg-2" /> : <Folder aria-hidden className="h-4 w-4 shrink-0 text-fg-2" />}
                    <span className="flex min-w-0 flex-1 flex-col text-left">
                      <span className="truncate">{d.name}</span>
                      <span className="text-caption text-fg-3">{d.current ? "Current destination" : "Move this draft here"}</span>
                    </span>
                  </button>
                ))}
              </div>
              {!destinationOnly && <div role="separator" className="att-plus-divider" />}
            </>
          )}
          {attach && <div className="flex flex-col gap-0.5">{orderedRows}</div>}
          {attach && <div role="separator" className="att-plus-divider" />}
          {!destinationOnly && <button
            type="button"
            role="menuitem"
            data-attachment-pick="commands"
            onClick={() => runAction(onOpenCommands)}
            className="att-plus-item hit-44"
          >
            <Command aria-hidden className="h-4 w-4 shrink-0 text-fg-2" />
            <span className="min-w-0 flex-1 text-left">{project ? "Search or jump to" : "Actions and review chains"}</span>
            <span className="text-caption text-fg-3">⌘K</span>
          </button>}
          {extra && extra.length > 0 && (
            <>
              <div role="separator" className="att-plus-divider" />
              <div className="flex flex-col gap-0.5">
                {extra.map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    role="menuitem"
                    data-plus-row={row.id}
                    aria-disabled={row.disabled || undefined}
                    onClick={() => {
                      if (!row.disabled) runAction(row.run);
                    }}
                    className="att-plus-item hit-44 aria-disabled:opacity-45"
                  >
                    {row.icon}
                    <span className="min-w-0 flex-1 text-left">{row.label}</span>
                    {(row.value || row.shortcut) && <span className="text-caption tabular-nums text-fg-3">{row.value ?? row.shortcut}</span>}
                  </button>
                ))}
              </div>
            </>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export interface MissingBytesNoticeProps {
  placement?: "card" | "dock";
  onChoose: () => void;
  onDismiss: () => void;
}

export function MissingBytesNotice({
  placement = "card",
  onChoose,
  onDismiss
}: MissingBytesNoticeProps) {
  const keepFocus = (e: { preventDefault: () => void }) => {
    if (placement === "card") e.preventDefault();
  };

  return (
    <div
      data-attachment-missing-bytes
      data-placement={placement}
      role="status"
      className="att-missing-bytes-bar"
      onTouchStart={
        placement === "dock"
          ? (e) => {
              if ((e.target as Element | null)?.closest("[data-keeps-typing]")) {
                holdNativeKeyboard();
              }
            }
          : undefined
      }
    >
      <Paperclip aria-hidden className="h-3.5 w-3.5 shrink-0 text-accent-fg" />
      <span className="min-w-0 flex-1 text-meta text-fg-2">
        Clipboard did not expose file bytes; your text stayed intact.
      </span>
      <button
        type="button"
        data-attachment-choose-fallback
        {...KEEPS_TYPING}
        onMouseDown={keepFocus}
        onClick={onChoose}
        className="btn btn-ghost btn-sm hit-44 !h-7 shrink-0 !px-2 text-accent-fg"
      >
        Choose from Files or Photos
      </button>
      <button
        type="button"
        {...KEEPS_TYPING}
        aria-label="Dismiss clipboard notice"
        onMouseDown={keepFocus}
        onClick={onDismiss}
        className="btn-icon btn-icon-sm hit-44 !h-7 !w-7 shrink-0"
      >
        <X aria-hidden className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
