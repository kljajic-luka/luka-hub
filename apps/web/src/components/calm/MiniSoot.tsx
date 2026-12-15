import { HomeSoot } from "../../mascot/homeSoot.ts";
import { useContext, useMemo } from "react";
import { miniSootPaths, type MiniSootState } from "../../utils/miniSoot.ts";

/**
 * A thread's state as a still 16 px Soot (ADR 0066 decision 3). Decorative: the row says the
 * state in words beside it, so the pose is never the only signal.
 */
export function MiniSoot({ state }: { state: MiniSootState }) {
  const home = useContext(HomeSoot);
  const paths = useMemo(() => miniSootPaths(state, home), [state, home]);
  return (
    <svg
      aria-hidden
      data-mini-soot={state}
      data-craft-allow-color="companion"
      width={16}
      height={16}
      viewBox="0 0 16 16"
      shapeRendering="crispEdges"
      className="block shrink-0"
    >
      {paths.map((p) => (
        <path key={p.fill} fill={p.fill} d={p.d} />
      ))}
    </svg>
  );
}
