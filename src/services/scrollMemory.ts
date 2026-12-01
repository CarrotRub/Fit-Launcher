import { createEffect, onCleanup, type Accessor } from "solid-js";

const positions = new Map<string, number>();
const maxPositions = 128;

export function rememberScroll(element: HTMLElement, key: Accessor<string>) {
  createEffect(() => {
    const page = key();
    const target = positions.get(page) ?? 0;
    let restoring = true;
    let observer: ResizeObserver | undefined;
    let childrenChanged: MutationObserver | undefined;

    const save = () => {
      if (restoring) return;
      positions.delete(page);
      positions.set(page, element.scrollTop);
      if (positions.size > maxPositions) {
        const oldest = positions.keys().next().value;
        if (oldest !== undefined) positions.delete(oldest);
      }
    };

    const finish = () => {
      restoring = false;
      observer?.disconnect();
      childrenChanged?.disconnect();
    };
    const restore = () => {
      element.scrollTo({ behavior: "instant", top: target });
      if (Math.abs(element.scrollTop - target) < 1) finish();
    };

    // Let the route render before measuring. Asynchronous content can grow the pane later.
    const frame = requestAnimationFrame(() => {
      if (!restoring) return;
      restore();
      if (!restoring) return;
      observer = new ResizeObserver(restore);
      observer.observe(element);
      for (const child of element.children) observer.observe(child);
      childrenChanged = new MutationObserver(records => {
        for (const record of records) {
          for (const node of record.removedNodes) if (node instanceof Element) observer?.unobserve(node);
          for (const node of record.addedNodes) if (node instanceof Element) observer?.observe(node);
        }
        restore();
      });
      childrenChanged.observe(element, { childList: true });
    });

    // User input takes precedence over a pending restoration.
    const inputEvents = ["wheel", "pointerdown", "keydown", "touchstart"] as const;
    for (const event of inputEvents) element.addEventListener(event, finish, { passive: true });
    element.addEventListener("scroll", save, { passive: true });

    onCleanup(() => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      childrenChanged?.disconnect();
      for (const event of inputEvents) element.removeEventListener(event, finish);
      element.removeEventListener("scroll", save);
    });
  });
}
