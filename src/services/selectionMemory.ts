import { createMemo, createSignal, type Accessor } from "solid-js";

type Selection = { item: string; index: number };
const selections = new Map<string, Selection>();

export function rememberSelection(key: Accessor<string>, items: Accessor<readonly string[]>) {
  const [lastChange, setLastChange] = createSignal<{ key: string; selection: Selection }>();
  const index = createMemo(() => {
    const change = lastChange();
    const saved = change?.key === key() ? change.selection : selections.get(key());
    const list = items();
    if (!saved || !list.length) return 0;
    const matching = list.indexOf(saved.item);
    return matching >= 0 ? matching : Math.min(saved.index, list.length - 1);
  });

  function select(next: number | ((index: number) => number)) {
    const requested = typeof next === "function" ? next(index()) : next;
    const list = items();
    if (!list.length) return;
    const position = Math.max(0, Math.min(requested, list.length - 1));
    const selection = { index: position, item: list[position] };
    const id = key();
    selections.delete(id);
    selections.set(id, selection);
    if (selections.size > 128) {
      const oldest = selections.keys().next().value;
      if (oldest !== undefined) selections.delete(oldest);
    }
    setLastChange({ key: id, selection });
  }

  return [index, select] as const;
}
