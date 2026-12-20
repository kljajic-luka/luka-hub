import { useInspectorLayout, useInspectorShell } from "../../components/inspector/useInspectorShell.ts";
import { useCallback, useRef, useState } from "react";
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
  const inspector = useInspectorShell(activeWorkspaceId);
  const inspectorLayoutMode = useInspectorLayout();
  const [transientInspectorOpen, setTransientInspectorOpen] = useState(false);
  const desktopInspectorOpen = (inspector.open || transientInspectorOpen) && inspectorLayoutMode !== "sheet";
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);
  const closeMobileInspector = useCallback(() => setMobileInspectorOpen(false), []);
  // A quick look starts at half height; Files and Changes need the whole screen (ADR 0075 F40).
  const inspectorSheetRoot = useNativeSheet(mobileInspectorOpen, closeMobileInspector, { id: "inspector", detent: inspectorSheetDetent(inspector.view) });
  const [diffDrawerOpen, setDiffDrawerOpen] = useState(false);
  const [diffInitialFile, setDiffInitialFile] = useState<string | null>(null);
  const [inspectorItem, setInspectorItem] = useState<InspectorItemTarget | null>(null);
  const [inspectorItemExpanded, setInspectorItemExpanded] = useState(false);
  const [fromReply, setFromReply] = useState(false);
  const returnPointRef = useRef<InspectorReturnPoint | null>(null);
  const clearInspectorSource = useCallback(() => {
    setInspectorItem(null);
    setInspectorItemExpanded(false);
    setTransientInspectorOpen(false);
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
    clearInspectorSource
  };
}
