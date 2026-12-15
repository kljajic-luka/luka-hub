import { useCallback, useState } from "react";
import type { AutoRunState } from "../../types.ts";
import type { AutoRunSeed } from "../../components/AutoRunCard.tsx";
import type { AutoRunLink } from "../../api.ts";

export function useAutoRunState() {
  // Auto-runs (ADR 0065): live state over SSE; a push opens the card with ?autoRuns=1. The flag
  // and "Queue as Auto Run" open it on its input (`autoRunSeed`).
  const [autoRunState, setAutoRunState] = useState<AutoRunState | null>(null);
  const [autoRunSheetOpen, setAutoRunSheetOpen] = useState(
    () => new URLSearchParams(window.location.search).get("autoRuns") === "1"
  );
  const [autoRunSeed, setAutoRunSeed] = useState<AutoRunSeed | null>(null);
  const openAutoRunInput = useCallback((job?: { note: string; origin: { threadId: string; messageId: string } }) => {
    setAutoRunSeed({ nonce: Date.now(), ...(job ?? {}) });
    setAutoRunSheetOpen(true);
  }, []);
  const [autoRunLink, setAutoRunLink] = useState<AutoRunLink | null>(null);
  return { autoRunState, setAutoRunState, setAutoRunLink, autoRunSheetOpen, setAutoRunSheetOpen, autoRunLink, openAutoRunInput, setAutoRunSeed, autoRunSeed };
}
