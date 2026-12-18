import { useLayoutEffect, useRef, useState } from "react";
import type { AccountsState } from "./AccountControls.tsx";
import type { AccountSnapshot } from "../types.ts";
import { forModel, samePair, settlePair, validPair, type Pair } from "../utils/wheelSelection.ts";
import { DesktopModelList } from "./DesktopModelList.tsx";
import { ChoiceWheel } from "./ChoiceWheel.tsx";

type Selection = AccountSnapshot["selection"];
interface Props {
  snap: AccountSnapshot;
  desktop: boolean;
  save: AccountsState["savePair"];
  hint?: string;
  onPreview: (active: boolean) => void;
  locked: boolean;
}

export function ModelWheels({ snap, save, hint, onPreview, locked, desktop }: Props) {
  const { selection, models } = snap;
  const [preview, setPreview] = useState<Pair | null>(null);
  const [saving, setSaving] = useState<Pair | null>(null);
  const [failed, setFailed] = useState<Pair | null>(null);
  const [undo, setUndo] = useState<{ from: Selection; to: Pair } | null>(null);
  const [announcement, announce] = useState("");
  const [reset, setReset] = useState(0);
  const next = useRef<Pair | null>(null);
  const wanted = useRef<Pair["effort"] | undefined>(undefined);
  const serial = useRef(0);
  const confirmed = useRef(selection);
  const commit = useRef<() => void>(() => {});
  const [gate] = useState(() => settlePair(() => commit.current()));
  const current = saving ?? selection;
  const shown = preview ?? current;
  const model = models.find(m => m.id === shown.model);
  const efforts = model?.efforts ?? [];
  const restore = undo && samePair(undo.from, selection) && undo.from.revision === selection.revision
    && validPair(models, undo.to) ? undo.to : null;

  function clear() {
    gate.cancel();
    next.current = null;
    wanted.current = undefined;
    setPreview(null);
    onPreview(false);
  }
  function cancel() {
    clear();
    setReset(n => n + 1);
  }
  function move(pair: Pair) {
    next.current = pair;
    setPreview(pair);
    onPreview(true);
    setFailed(null);
    gate.move();
  }

  async function persist(pair: Pair, restoring = false) {
    clear();
    setFailed(null);
    if (locked || !validPair(models, pair) || samePair(pair, current)) return;
    const request = ++serial.current;
    setSaving(pair);
    const saved = await save(snap.agent, { model: pair.model, effort: pair.effort });
    const before = confirmed.current;
    if (saved && (saved.revision ?? 0) >= (before.revision ?? 0)) confirmed.current = saved;
    if (request !== serial.current) return;
    setSaving(null);
    if (!saved) {
      setFailed(pair);
      return;
    }
    if (confirmed.current !== saved || samePair(before, saved)) return;
    setUndo(restoring ? null : { from: saved, to: before });
    const label = models.find(m => m.id === saved.model)?.label ?? saved.model;
    announce([label, saved.effort].filter(Boolean).join(", "));
  }

  useLayoutEffect(() => {
    commit.current = () => {
      if (next.current) void persist(next.current);
      else clear();
    };
  });
  useLayoutEffect(() => {
    confirmed.current = selection;
  }, [selection]);
  useLayoutEffect(() => {
    const disconnect = () => cancel();
    window.addEventListener("offline", disconnect);
    return () => {
      window.removeEventListener("offline", disconnect);
      gate.cancel();
      onPreview(false);
      serial.current++;
    };
  }, [gate, onPreview]);

  // Allow large text and long names to use the native controls before rows collide.
  const area = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  useLayoutEffect(() => {
    const root = area.current;
    if (!root || desktop) return;
    const observer = new ResizeObserver(entries => {
      if (entries.some(({ target }) => target.clientHeight > 0 &&
        (target.scrollHeight > target.clientHeight || target.scrollWidth > target.clientWidth))) {
        setOverflow(true);
      }
    });
    root.querySelectorAll('[role="option"]').forEach(el => observer.observe(el));
    return () => observer.disconnect();
  }, [models, model, desktop]);
  const simple = overflow || models.some(m => m.label.length > 24);
  const shared = { gate, cancel, reset, locked, simple };
  return (
    <div ref={area} data-engine-picks>
      {models.length && desktop ? <DesktopModelList models={models} current={current} locked={locked} choose={p => void persist(p)} /> : models.length ? (
        <div className={simple ? "pair-list" : "pair-wheels"}>
          <ChoiceWheel {...shared} label="Model" options={models.map(m => m.label)}
            index={models.findIndex(m => m.id === shown.model)}
            choose={i => {
              // Passing a restricted model must not downgrade later rows in the same gesture.
              if (wanted.current === undefined) wanted.current = current.effort;
              move(forModel(models[i], wanted.current));
            }} />
          <ChoiceWheel {...shared} label="Thinking" options={efforts} index={shown.effort ? efforts.indexOf(shown.effort) : -1}
            choose={i => {
              wanted.current = efforts[i];
              move({ ...shown, effort: efforts[i] });
            }} />
        </div>
      ) : <p>{snap.modelsError || "Model choices are unavailable."}</p>}
      <div className="pair-detail">
        <div>
          {locked ? "Account change in progress" : !model ? `${shown.model || "Default"} unavailable. Choose a model.`
            : !efforts.length ? `${model.label} has no thinking levels.`
            : !shown.effort || !efforts.includes(shown.effort) ? "Choose a thinking level."
            : model.detail || model.label}
        </div>
        {preview ? <span>Preview</span> : saving ? <span>Saving…</span> :
          failed ? <button type="button" onClick={() => void persist(failed)}>Retry</button> :
          restore && <button type="button" title="Restore the previous model and thinking for the next send"
            onClick={() => void persist(restore, true)}>Undo</button>}
      </div>
      {failed && !preview && <p role="alert">Couldn’t confirm this choice. Check your connection and retry.</p>}
      {hint && <p data-model-hint>{hint}</p>}
      <span className="sr-only" role="status" aria-atomic="true">{announcement}</span>
    </div>
  );
}
