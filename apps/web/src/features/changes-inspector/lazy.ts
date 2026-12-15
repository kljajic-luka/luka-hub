import { lazy } from "react";

export const LazyContextDetail = lazy(() =>
  import("../../components/inspector/ContextDetail.tsx").then((m) => ({ default: m.ContextDetail }))
);

export const LazyDiffDrawer = lazy(() =>
  import("../../components/DiffDrawer.tsx").then((m) => ({ default: m.DiffDrawer }))
);

export const LazyMarkdownFileSheet = lazy(() =>
  import("../../components/MarkdownFileSheet.tsx").then((m) => ({ default: m.MarkdownFileSheet }))
);

export const LazyOutputPreviewModal = lazy(() =>
  import("../../components/OutputPreviewModal.tsx").then((m) => ({ default: m.OutputPreviewModal }))
);
