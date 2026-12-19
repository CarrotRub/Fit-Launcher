import { commands, type SearchResult } from "../bindings";

// Never pass an original cover URL to the network-enabled cache command.
export function previewUrl(url: string) {
  const fastpic = /^https?:\/\/(i\d+)\.fastpic\.(?:ru|org)\/big\/(\d{4}\/\d{4}\/[a-f0-9]{2}\/[a-f0-9]{32})\.jpe?g$/i.exec(url);
  if (fastpic) return `https://${fastpic[1]}.fastpic.org/thumb/${fastpic[2]}.jpeg`;
  const match = /^https?:\/\/(i\d+\.imageban\.ru)\/out\/(\d{4})\/(\d{2})\/(\d{2})\/([a-f0-9]{32}\.jpg)$/i.exec(url);
  if (!match) return;
  const [, host, year, month, day, file] = match;
  return `https://${host}/thumbs/${year}.${month}.${day}/${file}`;
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
let pending = Promise.resolve();
let nextRequest = 0;
let blockedUntil = 0;
const failedUntil = new Map<string, number>();

async function cached(url: string) {
  const result = await commands.cachedDownloadImage(url, true).catch(() => undefined);
  return result?.status === "ok" ? result.data : undefined;
}

type CoverCallback = (src: string | null) => void;

async function loadCover(url: string, visible: () => boolean, show: CoverCallback) {
  const preview = previewUrl(url);
  const local = await cached(url) ?? (preview && visible() ? await cached(preview) : undefined);
  if (!visible()) return;
  if (local) return show(local);
  if (!preview) return show(null);

  // Serialize only network misses, across all mounted search fields.
  pending = pending.then(async () => {
    if (!visible()) return;
    if (blockedUntil > Date.now() || (failedUntil.get(preview) ?? 0) > Date.now()) return show(null);
    if (nextRequest > Date.now()) await wait(nextRequest - Date.now());
    if (!visible()) return;
    nextRequest = Date.now() + 1000;
    // The launcher checks disk again under its per-URL lock before fetching.
    const result = await commands.cachedDownloadImage(preview, false);
    if (result.status === "ok") {
      if (visible()) show(result.data);
    } else {
      failedUntil.set(preview, Date.now() + 300_000);
      if (visible()) show(null);
      if (typeof result.error === "object" && "Reqwest" in result.error && /\b(429|403)\b/.test(result.error.Reqwest)) {
        blockedUntil = Date.now() + 60_000;
      }
    }
  }).catch(() => { if (visible()) show(null); });
}

type MissingCover = { slug: string; visible: () => boolean; show: CoverCallback };
const missing = new Set<MissingCover>();
const resolved = new Map<string, string>();
let resolving = false;
let retryMetadataAt = 0;

async function resolveMissing() {
  if (resolving || Date.now() < retryMetadataAt) return;
  resolving = true;
  try {
    await wait(100);
    while (missing.size) {
      const batch = [...missing].filter(item => item.visible()).slice(0, 10);
      if (!batch.length) break;
      const slugs = [...new Set(batch.map(item => item.slug))].filter(slug => !resolved.has(slug));
      if (slugs.length) {
        const response = await commands.searchCoverUrls(slugs);
        if (response.status !== "ok") {
          retryMetadataAt = Date.now() + 60_000;
          break;
        }
        for (const [slug, url] of response.data) resolved.set(slug, url);
      }
      for (const item of batch) {
        missing.delete(item);
        const url = resolved.get(item.slug);
        if (!item.visible()) continue;
        if (url) void loadCover(url, item.visible, item.show);
        else item.show(null);
      }
      await wait(1000);
    }
  } catch {
    retryMetadataAt = Date.now() + 60_000;
  } finally {
    for (const item of missing) if (item.visible()) item.show(null);
    missing.clear();
    resolving = false;
  }
}

export function observeSearchCover(row: Element, result: Pick<SearchResult, "slug" | "img">, show: CoverCallback) {
  let timer: number | undefined;
  let generation = 0;
  let loaded = false;
  let request: MissingCover | undefined;
  const observer = new IntersectionObserver(([entry]) => {
    if (request) missing.delete(request);
    const current = ++generation;
    clearTimeout(timer);
    if (loaded || entry.intersectionRatio < 0.25) return;
    timer = window.setTimeout(() => {
      const visible = () => generation === current;
      const display: CoverCallback = src => {
        loaded = true;
        observer.disconnect();
        show(src);
      };
      const url = result.img || resolved.get(result.slug);
      if (url) {
        void loadCover(url, visible, display);
      } else if (Date.now() >= retryMetadataAt) {
        request = { show: display, slug: result.slug, visible };
        missing.add(request);
        void resolveMissing();
      } else {
        display(null);
      }
    }, 250);
  }, { threshold: 0.25 });
  observer.observe(row);
  return () => {
    if (request) missing.delete(request);
    generation++;
    observer.disconnect();
    clearTimeout(timer);
  };
}
