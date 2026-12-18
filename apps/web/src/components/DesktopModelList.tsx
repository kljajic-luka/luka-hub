import { useLayoutEffect, useRef, useState } from "react";
import type { AccountModelOption, EffortLevel } from "../types.ts";
import { forModel, type Pair } from "../utils/wheelSelection.ts";

/** Scrolling the list is browsing. Only an explicit activation changes the pair. */
export function DesktopModelList({ models, current, locked, choose }: {
  models: AccountModelOption[]; current: Pair; locked: boolean; choose: (pair: Pair) => void;
}) {
  const selected = models.findIndex(m => m.id === current.model);
  const [cursor, setCursor] = useState(Math.max(0, selected));
  const rows = useRef<HTMLDivElement>(null);
  const efforts = models[selected]?.efforts ?? [];
  const openingSelection = useRef(selected);
  useLayoutEffect(() => {
    const list = rows.current;
    const row = list?.children[Math.max(0, openingSelection.current)] as HTMLElement | undefined;
    if (list && row) list.scrollTop = Math.max(0, row.offsetTop - (list.clientHeight - row.offsetHeight) / 2);
    // Only on opening (catalog changes remount the picker); browsing never snaps.
  }, []);
  function focus(index: number) {
    const i = Math.max(0, Math.min(models.length - 1, index));
    setCursor(i);
    (rows.current?.children[i] as HTMLElement | undefined)?.focus();
  }
  return <>
    <div ref={rows} className="iris-model-list" role="listbox" aria-label="Model"
      onKeyDown={e => {
        const positions: Record<string, number> = { ArrowDown: cursor + 1, ArrowUp: cursor - 1, Home: 0, End: models.length - 1 };
        if (Object.hasOwn(positions, e.key)) { e.preventDefault(); focus(positions[e.key]); }
      }}>
      {models.map((m, i) => <button key={m.id} type="button" role="option" tabIndex={i === cursor ? 0 : -1}
        disabled={locked} aria-selected={selected === i} onFocus={() => setCursor(i)}
        onClick={() => choose(forModel(m, current.effort))}><span>{m.label}</span></button>)}
    </div>
    <label className="iris-effort">Thinking
      <select aria-label="Thinking choices" disabled={locked || !efforts.length} value={current.effort ?? ""}
        onChange={e => choose({ ...current, effort: e.target.value as EffortLevel })}>
        {!efforts.includes(current.effort as EffortLevel) && <option value={current.effort ?? ""} disabled>{efforts.length ? "Choose" : "None"}</option>}
        {efforts.map(e => <option key={e} value={e}>{e}</option>)}
      </select>
    </label>
  </>;
}
