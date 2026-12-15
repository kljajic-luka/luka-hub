import { lazy } from "react";

export const LazyCraftLabPanel = lazy(() =>
  import("../../components/CraftLabPanel.tsx").then((m) => ({ default: m.CraftLabPanel }))
);

export const LazyMascotLabModal = lazy(() =>
  import("../../components/MascotLabModal.tsx").then((m) => ({ default: m.MascotLabModal }))
);
