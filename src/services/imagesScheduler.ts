import { commands } from "../bindings";

type ImageRequest = ReturnType<typeof commands.cachedDownloadImage>;
const inFlight = new Map<string, ImageRequest>();
const queue: (() => void)[] = [];
const maxConcurrent = 12;
let active = 0;

function startNext() {
  if (active >= maxConcurrent) return;
  const task = queue.shift();
  if (!task) return;
  active++;
  task();
}

export function queueImage(src: string): ImageRequest {
  const existing = inFlight.get(src);
  if (existing) return existing;

  const request: ImageRequest = new Promise((resolve, reject) => {
    queue.push(() => {
      void commands.cachedDownloadImage(src, false).then(resolve, reject).finally(() => {
        inFlight.delete(src);
        active--;
        startNext();
      });
    });
  });
  inFlight.set(src, request);
  startNext();
  return request;
}

type VisibilityCallback = (entry: IntersectionObserverEntry) => void;

const callbacks = new WeakMap<Element, VisibilityCallback>();

const observer = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      callbacks.get(entry.target)?.(entry);
    }
  },
  {
    rootMargin: "400px",
    threshold: 0.01,
  }
);

export function observeVisibility(el: Element, cb: VisibilityCallback) {
  callbacks.set(el, cb);
  observer.observe(el);

  return () => {
    callbacks.delete(el);
    observer.unobserve(el);
  };
}
