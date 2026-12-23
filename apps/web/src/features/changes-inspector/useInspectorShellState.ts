import { useInspectorLayout, useInspectorShell, type InspectorToggleSource } from "../../components/inspector/useInspectorShell.ts";
import { useCallback, useRef, useState, type SetStateAction } from "react";
import type { Opened } from "../../shared/types/stage.ts";
import { useNativeSheet } from "../../hooks/useNativeSheet.ts";
import type { InspectorView } from "../../utils/inspectorPrefs.ts";
import type { SheetDetent } from "../../utils/nativeSheet.ts";
import type { InspectorItemTarget, InspectorReturnPoint } from "../../utils/inspectorSource.ts";

/** The phone inspector's height for what it shows (ADR 0075 F40). */
export function inspectorSheetDetent(view: InspectorView): SheetDetent {
  return view === "changes" || view === "files" ? "large" : "medium";
}

interface UseInspectorShellStateInputs {
  activeWorkspaceId: string;
}

export function useInspectorShellState({ activeWorkspaceId }: UseInspectorShellStateInputs) {
  const shell = useInspectorShell(activeWorkspaceId);
  // The right side has one slot, and what was asked for last has it (ADR 0043, ADR 0082 slice 06).
  // An open file only covers the inspector: that is still open under it, and is back when it closes.
  const [openedFile, setOpenedFile] = useState<Opened | null>(null);
  const fileRef = useRef(openedFile);
  fileRef.current = openedFile;
  const leavingFile = useRef<(() => void) | null>(null);
  const showInspector = useCallback(() => {
    if (!fileRef.current) return false;
    leavingFile.current?.();
    setOpenedFile(null);
    return true;
  }, []);
  const setOpen = useCallback((open: boolean, source?: InspectorToggleSource) => {
    if (open) showInspector();
    shell.setOpen(open, source);
  }, [showInspector, shell.setOpen]);
  const toggle = useCallback((source?: InspectorToggleSource) => {
    if (showInspector()) shell.setOpen(true, source);
    else shell.toggle(source);
  }, [showInspector, shell.setOpen, shell.toggle]);
  const inspector = { ...shell, setOpen, toggle };
  const inspectorLayoutMode = useInspectorLayout();
  const [transientInspectorOpen, setTransient] = useState(false);
  const setTransientInspectorOpen = useCallback((next: SetStateAction<boolean>) => {
    if (next === true) showInspector();
    setTransient(next);
  }, [showInspector]);
  const desktopInspectorOpen = (inspector.open || transientInspectorOpen) && inspectorLayoutMode !== "sheet";
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);
  const closeMobileInspector = useCallback(() => setMobileInspectorOpen(false), []);
  // A quick look starts at half height; Files and Changes need the whole screen (ADR 0075 F40).
  const inspectorSheetRoot = useNativeSheet(mobileInspectorOpen, closeMobileInspector, { id: "inspector", detent: inspectorSheetDetent(inspector.view) });
  const [diffDrawerOpen, setDiffDrawerOpen] = useState(false);
  const [diffInitialFile, setDiffInitialFile] = useState<string | null>(null);
  const [inspectorItem, setItem] = useState<InspectorItemTarget | null>(null);
  const setInspectorItem = useCallback((next: SetStateAction<InspectorItemTarget | null>) => {
    if (next && typeof next === "object") showInspector();
    setItem(next);
  }, [showInspector]);
  const [inspectorItemExpanded, setInspectorItemExpanded] = useState(false);
  const [fromReply, setFromReply] = useState(false);
  const returnPointRef = useRef<InspectorReturnPoint | null>(null);
  const clearInspectorSource = useCallback(() => {
    setItem(null);
    setInspectorItemExpanded(false);
    setTransient(false);
    setFromReply(false);
    returnPointRef.current = null;
  }, []);
  return {
    setDiffInitialFile,
    setDiffDrawerOpen,
    inspector,
    inspectorLayoutMode,
    setMobileInspectorOpen,
    diffDrawerOpen,
    mobileInspectorOpen,
    desktopInspectorOpen,
    transientInspectorOpen,
    setTransientInspectorOpen,
    closeMobileInspector,
    inspectorSheetRoot,
    diffInitialFile,
    inspectorItem,
    setInspectorItem,
    inspectorItemExpanded,
    setInspectorItemExpanded,
    fromReply,
    setFromReply,
    returnPointRef,
    clearInspectorSource,
    openedFile,
    setOpenedFile,
    leavingFile
  };
}
