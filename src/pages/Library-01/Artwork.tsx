import Button from "../../components/UI/Button/Button";
import CheckboxClassic from "../../components/UI/Checkbox/CheckboxClassic";
import Dropdown from "../../components/UI/Dropdown/Dropdown";
import TextInput from "../../components/UI/TextInput/TextInput";
import { artworkSearchTitle } from "../../helpers/format";
import { useNavigate } from "@solidjs/router";
import { createSignal, For, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { ImagePlus, X } from "lucide-solid";
import { invoke } from "@tauri-apps/api/core";
import { artwork, artworkId, changeArtwork, custom, Entry, hideHeroTitle, setHideHeroTitle, Slot, slots } from "../../api/library/artwork";

type Match = { id: number; name: string };
type Choice = { thumb: string; url: string; width: number; height: number };
export function ArtworkButton(props: { game: Entry; class?: string; label?: string }) {
  const [open, setOpen] = createSignal(false);
  return <>
    <Button class={props.class} variant={props.label ? "glass" : "quiet"} size={props.label ? "md" : "sm"}
      title="Customize artwork" ariaLabel="Customize artwork" icon={<ImagePlus class="size-4" />}
      label={props.label} onClick={() => setOpen(true)} />
    <Show when={open()}>
      <Portal><Editor game={props.game} close={() => setOpen(false)} /></Portal>
    </Show>
  </>;
}

function Editor(props: { game: Entry; close: () => void }) {
  const navigate = useNavigate();
  let fileInput!: HTMLInputElement;
  const [configured, setConfigured] = createSignal(false);
  const [keyStatus, setKeyStatus] = createSignal("Checking saved key…");
  const [slot, setSlot] = createSignal<Slot>("grid");
  const matchKey = "steamgriddb-match:" + artworkId(props.game);
  const title = artworkSearchTitle(props.game.title);
  const [query, setQuery] = createSignal(title);
  const [matches, setMatches] = createSignal<Match[]>([]);
  const [match, setMatch] = createSignal<Match>();
  const [choices, setChoices] = createSignal<Choice[]>([]);
  const [loading, setLoading] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [status, setStatus] = createSignal("");

  onMount(async () => {
    try {
      const enabled = await invoke<boolean>("steamgrid_configured");
      setConfigured(enabled);
      setKeyStatus("Add an API key in Settings to search SteamGridDB.");
      if (!enabled || !navigator.onLine) {
        if (enabled) setStatus("Offline. You can still choose local files.");
        return;
      }
      const saved = localStorage.getItem(matchKey);
      if (saved) {
        try {
          const game: Match = JSON.parse(saved);
          if (Number.isSafeInteger(game?.id) && game.id > 0 && typeof game.name === "string") {
            setQuery(game.name);
            browse(game);
            return;
          }
        } catch {
          localStorage.removeItem(matchKey);
        }
      }
      if (title) search();
    } catch (error) {
      setKeyStatus(String(error));
    }
  });

  async function run(action: () => Promise<void>, remote = false) {
    if (remote ? loading() : busy()) return;
    const setPending = remote ? setLoading : setBusy;
    setPending(true);
    setStatus("");
    try { await action(); }
    catch (error) { setStatus(String(error)); }
    finally { setPending(false); }
  }

  function search() {
    void run(async () => {
      setMatch(undefined);
      setChoices([]);
      setMatches([]);
      const games = await invoke<Match[]>("artwork_search", { query: query() });
      setMatches(games);
      if (!games.length) setStatus("No games found. Try a shorter title.");
    }, true);
  }

  function browse(game: Match, remember = false) {
    void run(async () => {
      if (remember) localStorage.setItem(matchKey, JSON.stringify(game));
      setMatch(game);
      setChoices([]);
      const images = await invoke<Choice[]>("artwork_choices", { game: game.id, slot: slot() });
      setChoices(images);
      if (!images.length) setStatus("No images found for this category.");
    }, true);
  }

  function apply(source?: string | File) {
    void run(async () => {
      await changeArtwork(props.game, slot(), source);
      setStatus(source ? "Saved to this device." : "Default restored.");
    });
  }

  return <dialog ref={el => queueMicrotask(() => el.isConnected && el.showModal())} onClose={props.close}
    aria-labelledby="artwork-heading"
    class="thin-scrollbar m-auto max-h-[90vh] w-[min(960px,94vw)] overflow-y-auto rounded-xl border border-secondary-20 bg-popup-background text-sm text-text backdrop:bg-black/70">
    <header class="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-secondary-20 bg-popup-background px-5 py-4">
      <div class="min-w-0">
        <h2 id="artwork-heading" class="text-lg font-semibold">Customize artwork</h2>
        <p class="truncate text-muted" title={props.game.title}>{props.game.title}</p>
      </div>
      <Button variant="quiet" ariaLabel="Close" icon={<X class="size-5" />} onClick={props.close} />
    </header>
    <div class="grid md:grid-cols-[19rem_minmax(0,1fr)]">
      <section class="border-b border-secondary-20 bg-background/40 p-4 md:border-r md:border-b-0">
        <h3 class="mb-3 font-semibold">Current artwork</h3>
        <div class="grid grid-cols-2 gap-2">
          <For each={slots}>{name =>
            <Button disabled={busy() || (loading() && !!match())} ariaPressed={name === slot()}
              variant={name === slot() ? "bordered" : "glass"} class="capitalize aria-pressed:text-accent"
              onClick={() => { setSlot(name); setStatus(""); const game = match(); if (game) browse(game); }}
              label={<>
                <span class="mb-2 grid h-20 place-items-center overflow-hidden rounded bg-background">
                  <Show when={artwork(props.game, name)} fallback={<ImagePlus class="size-5 text-muted" />}>
                    {src => <img class="h-20 w-full object-contain" src={src()} alt="" />}
                  </Show>
                </span>{name}
              </>} />
          }</For>
        </div>
        <fieldset disabled={busy()} class="mt-3 grid grid-cols-2 gap-2">
          <input ref={fileInput} type="file" hidden accept="image/png,image/jpeg,image/webp,.ico" onChange={e => {
            const file = e.currentTarget.files?.[0];
            if (file) apply(file);
            e.currentTarget.value = "";
          }} />
          <Button size="sm" label="Choose file…" variant="glass" onClick={() => fileInput.click()} />
          <Button size="sm" label={`Reset ${slot()}`} variant="quiet" disabled={!custom(props.game, slot())} onClick={() => apply()} />
          <Button class="col-span-2" label="Export to Downloads" variant="bordered" onClick={() => run(async () => {
            const path = await invoke<string>("export_artwork", { id: artworkId(props.game), title: props.game.title });
            setStatus("Exported to " + path);
          })} />
        </fieldset>
        <Show when={artwork(props.game, "hero") || artwork(props.game, "grid")}>
          <div class="mt-4 border-t border-secondary-20 pt-4">
            <CheckboxClassic label="Hide title and logo over the hero" checked={hideHeroTitle(props.game)}
              action={hidden => setHideHeroTitle(props.game, hidden)} />
          </div>
        </Show>
      </section>
      <section class="min-w-0 space-y-4 p-4">
        <form class="space-y-3" onSubmit={e => { e.preventDefault(); search(); }}>
          <div class="flex items-center justify-between gap-3">
            <h3 class="font-semibold">SteamGridDB</h3>
            <Button size="sm" variant="quiet" label={configured() ? "Manage key" : "Set up in Settings"}
              onClick={() => navigate("/settings?section=steamgriddb")} />
          </div>
          <Show when={configured()} fallback={<p class="text-muted">{keyStatus()}</p>}>
            <div class="flex gap-2">
              <TextInput class="min-w-0 flex-1" ariaLabel="Game name" value={query()} onInput={setQuery} />
              <Button type="submit" label="Search games" disabled={loading() || busy() || !query().trim()} />
            </div>
          </Show>
        </form>
        <Show when={loading()}><p role="status" class="text-muted">{match() ? "Loading artwork…" : "Searching SteamGridDB…"}</p></Show>
        <Show when={match()}>
          {selected => <div class="flex items-center justify-between gap-2 rounded-md bg-accent/10 px-3 py-2">
            <span class="truncate font-medium">{selected().name}</span>
            <Button size="sm" variant="quiet" disabled={loading() || busy()} label="Change game" onClick={() => {
              localStorage.removeItem(matchKey);
              setQuery(title);
              search();
            }} />
          </div>}
        </Show>
        <Show when={matches().length && !match()}>
          <div class="space-y-2 border-t border-secondary-20 pt-3">
            <h4 class="text-xs font-medium text-muted">Select a game</h4>
            <Dropdown inline disabled={busy()} list={matches()} itemLabel={game => game.name}
              onListChange={game => browse(game, true)} />
          </div>
        </Show>
        <Show when={choices().length}>
          <div class="space-y-2 border-t border-secondary-20 pt-3">
            <h4 class="truncate font-medium">Choose a {slot()} for {match()?.name}</h4>
            <div class="thin-scrollbar grid max-h-[38vh] gap-2 overflow-y-auto pr-1"
              classList={{ "grid-cols-2": slot() === "hero" || slot() === "logo", "grid-cols-3": slot() === "grid" || slot() === "icon" }}>
              <For each={choices()}>{image =>
                <Button variant="glass" disabled={busy()} onClick={() => apply(image.url)} title={"Use as " + slot()}
                  label={<>
                    <img loading="lazy" class="mb-2 h-32 w-full object-contain" alt="" src={image.thumb} />
                    <span class="text-xs text-muted">
                      {image.width > 0 && image.height > 0
                        ? `${image.width} × ${image.height}`
                        : /\.ico(?:[?#]|$)/i.test(image.url) ? ".ico" : "Size unavailable"}
                    </span>
                  </>} />
              }</For>
            </div>
          </div>
        </Show>
      </section>
    </div>
    <p role="status" class="sticky bottom-0 break-words border-t border-secondary-20 bg-popup-background px-5 py-3 text-muted empty:hidden">
      {busy() ? "Working…" : status()}
    </p>
  </dialog>;
}
