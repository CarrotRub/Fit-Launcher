import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { createStore } from "solid-js/store";
import type { DownloadedGame, Game } from "../../bindings";

export type Entry = Game | DownloadedGame;
export const slots = ["grid", "hero", "logo", "icon"] as const;
export type Slot = typeof slots[number];
type Files = Partial<Record<Slot | "cover" | "screenshot", string>>;
const [library, setLibrary] = createStore<Record<string, Files>>({});
const pending = new Map<string, Promise<void>>();

export const artworkId = (game: Entry) => game.href || game.title;
const [hiddenTitles, setHiddenTitles] = createStore<Record<string, boolean>>({});
const titleKey = (game: Entry) => "hide-hero-title:" + artworkId(game);

export function hideHeroTitle(game: Entry) {
  const key = titleKey(game);
  return hiddenTitles[key] ?? (localStorage.getItem(key) === "true");
}

export function setHideHeroTitle(game: Entry, hidden: boolean) {
  const key = titleKey(game);
  localStorage.setItem(key, String(hidden));
  setHiddenTitles(key, hidden);
}

export const custom = (game: Entry, slot: Slot) => library[artworkId(game)]?.[slot];

export function artwork(game: Entry, slot: Slot) {
  const files = library[artworkId(game)];
  return files?.[slot] || (slot === "grid" ? files?.cover : slot === "hero" ? files?.screenshot || files?.cover : undefined);
}

async function refresh(id: string) {
  const paths = await invoke<Record<string, string>>("library_artwork", { id });
  const files: Files = {};
  for (const [name, path] of Object.entries(paths)) {
    files[name as keyof Files] = convertFileSrc(path) + "?v=" + Date.now();
  }
  setLibrary(id, () => ({ grid: undefined, hero: undefined, icon: undefined, logo: undefined, ...files }));
}

export function prepareArtwork(game: Entry) {
  const id = artworkId(game);
  if (pending.has(id)) return pending.get(id);
  const task = (async () => {
    await refresh(id);
    if (id.startsWith("local://")) return;
    const screenshot = "secondary_images" in game ? game.secondary_images?.[0] || "" : "";
    if ((library[id]?.cover || !game.img) && library[id]?.screenshot) return;
    try {
      await invoke("cache_artwork", { cover: game.img, id, offline: !navigator.onLine, screenshot });
    } finally {
      await refresh(id);
    }
  })().catch(error => console.warn("Artwork unavailable", game.title, error)).finally(() => pending.delete(id));
  pending.set(id, task);
  return task;
}

export async function changeArtwork(game: Entry, slot: Slot, source?: File | string) {
  const id = artworkId(game);
  if (source instanceof File && source.size > 20 * 1024 * 1024) throw new Error("Choose an image under 20 MB.");
  const bytes = source instanceof File ? Array.from(new Uint8Array(await source.arrayBuffer())) : null;
  await invoke("set_artwork", { bytes, id, slot, url: typeof source === "string" ? source : null });
  await refresh(id);
}
