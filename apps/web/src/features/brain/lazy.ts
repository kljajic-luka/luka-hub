import { lazy } from "react";

export const LazyCaptureModal = lazy(() =>
  import("../../components/CaptureModal.tsx").then((m) => ({ default: m.CaptureModal }))
);

export const LazyDecisionHistoryModal = lazy(() =>
  import("../../components/DecisionHistoryModal.tsx").then((m) => ({ default: m.DecisionHistoryModal }))
);

export const LazyDistillReviewSheet = lazy(() =>
  import("../../components/DistillReviewSheet.tsx").then((m) => ({ default: m.DistillReviewSheet }))
);
