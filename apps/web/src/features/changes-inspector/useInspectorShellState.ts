import { useInspectorLayout, useInspectorShell } from "../../components/inspector/useInspectorShell.ts";
import { useCallback, useState } from "react";
import { useNativeSheet } from "../../hooks/useNativeSheet.ts";
import type { InspectorView } from "../../utils/inspectorPrefs.ts";
import type { SheetDetent } from "../../utils/nativeSheet.ts";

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
  const desktopInspectorOpen = inspector.open && inspectorLayoutMode !== "sheet";
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);
  const closeMobileInspector = useCallback(() => setMobileInspectorOpen(false), []);
  // A quick look starts at half height; Files and Changes need the whole screen (ADR 0075 F40).
  const inspectorSheetRoot = useNativeSheet(mobileInspectorOpen, closeMobileInspector, { id: "inspector", detent: inspectorSheetDetent(inspector.view) });
  const [diffDrawerOpen, setDiffDrawerOpen] = useState(false);
  const [diffInitialFile, setDiffInitialFile] = useState<string | null>(null);
  return { setDiffInitialFile, setDiffDrawerOpen, inspector, inspectorLayoutMode, setMobileInspectorOpen, diffDrawerOpen, mobileInspectorOpen, desktopInspectorOpen, closeMobileInspector, inspectorSheetRoot, diffInitialFile };
}
