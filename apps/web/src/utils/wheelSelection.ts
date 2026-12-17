import { fitEffort } from "@luka-ai-hub/core/effort";
import type { AccountModelOption, AccountSnapshot, EffortLevel } from "../types.ts";

export type Pair = Pick<AccountSnapshot["selection"], "model" | "effort">;

export function samePair(a: Pair, b: Pair) {
  return a.model === b.model && a.effort === b.effort;
}

export function forModel(model: AccountModelOption, wanted: EffortLevel | null): Pair {
  return { model: model.id, effort: fitEffort(wanted ?? model.defaultEffort, model.efforts) };
}

export function validPair(models: AccountModelOption[], pair: Pair) {
  const model = models.find(m => m.id === pair.model);
  return !!model && (pair.effort ? model.efforts.includes(pair.effort) : !model.efforts.length);
}

// One quiet period for both wheels. Input events own the position, so layout,
// refreshes and browser scrollend support cannot trigger a save.
export function settlePair(commit: () => void) {
  const pointers = new Set<number>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  function cancel() {
    clearTimeout(timer);
    pointers.clear();
  }
  function move() {
    clearTimeout(timer);
    if (!pointers.size) timer = setTimeout(commit, 200);
  }
  return {
    cancel, move,
    hold(id: number) {
      clearTimeout(timer);
      pointers.add(id);
    },
    release(id: number) {
      if (pointers.delete(id)) move();
    }
  };
}
