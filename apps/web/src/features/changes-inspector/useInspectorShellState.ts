import { useInspectorLayout, useInspectorShell } from "../../components/inspector/useInspectorShell.ts";
import { useCallback, useState } from "react";
import { useNativeSheet } from "../../hooks/useNativeSheet.ts";

interface UseInspectorShellStateInputs {
  activeWorkspaceId: string;
}

export function useInspectorShellState({ activeWorkspaceId }: UseInspectorShellStateInputs) {
  const inspector = useInspectorShell(activeWorkspaceId);
  const inspectorLayoutMode = useInspectorLayout();
  const desktopInspectorOpen = inspector.open && inspectorLayoutMode !== "sheet";
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);
  const closeMobileInspector = useCallback(() => setMobileInspectorOpen(false), []);
  const inspectorSheetRoot = useNativeSheet(mobileInspectorOpen, closeMobileInspector, { id: "inspector", detent: "medium" });
  const [diffDrawerOpen, setDiffDrawerOpen] = useState(false);
  const [diffInitialFile, setDiffInitialFile] = useState<string | null>(null);
  return { setDiffInitialFile, setDiffDrawerOpen, inspector, inspectorLayoutMode, setMobileInspectorOpen, diffDrawerOpen, mobileInspectorOpen, desktopInspectorOpen, closeMobileInspector, inspectorSheetRoot, diffInitialFile };
}
