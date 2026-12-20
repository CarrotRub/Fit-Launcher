import Button from "../../components/UI/Button/Button";
import TextInput from "../../components/UI/TextInput/TextInput";
import Dropdown from "../../components/UI/Dropdown/Dropdown";
import PathInput from "../../components/UI/PathInput/PathInput";
import { createEffect, createSignal, For, onCleanup, Show } from "solid-js";
import { render } from "solid-js/web";
import { dirname } from "@tauri-apps/api/path";
import { HardDrive, Search, X } from "lucide-solid";
import { resolveError } from "../../helpers/error";
import { LibraryApi } from "../../api/library/api";
import { commands, DownloadedGame, ExecutableInfo, Game, SearchResult } from "../../bindings";
import { artwork } from "../../api/library/artwork";

const library = new LibraryApi();

export default function createAddLocalGamePopup(saved: (game: DownloadedGame) => void) {
  showSetup(undefined, saved);
}

export function selectGameExecutable(game: DownloadedGame, saved: (info: ExecutableInfo) => void) {
  showSetup(game, updated => saved(updated.executable_info));
}

function showSetup(existing: DownloadedGame | undefined, saved: (game: DownloadedGame) => void | Promise<void>) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const dispose = render(() => {
    let dialog!: HTMLDialogElement;
    const [catalog, setCatalog] = createSignal(false);
    const [path, setPath] = createSignal(existing?.executable_info.executable_path ?? "");
    const [title, setTitle] = createSignal("");
    const [query, setQuery] = createSignal("");
    const [selected, setSelected] = createSignal<SearchResult>();
    const [results, setResults] = createSignal<SearchResult[]>([]);
    const [searchStatus, setSearchStatus] = createSignal("");
    const [error, setError] = createSignal("");
    const [busy, setBusy] = createSignal(false);
    const folder = existing?.installation_info.output_folder;
    const canSave = () => catalog() ? !!selected() : !!path().trim() && (!!existing || !!title().trim());

    createEffect(() => {
      const term = query().trim();
      setResults([]);
      setSearchStatus("");
      if (!catalog() || !term || selected()) return;
      let active = true;
      setSearchStatus("Searching…");
      const timer = setTimeout(async () => {
        try {
          const result = await commands.querySearchIndex(term);
          if (!active) return;
          if (result.status === "error") throw result.error;
          setResults(result.data);
          setSearchStatus(result.data.length ? "" : "No results. Try a shorter name or add a local file.");
        } catch {
          if (active) setSearchStatus("Catalog unavailable. You can still add a local file.");
        }
      }, 250);
      onCleanup(() => { active = false; clearTimeout(timer); });
    });

    async function findExecutable() {
      if (!folder) return;
      setBusy(true);
      setError("");
      try {
        const file = await commands.findGameExecutable(folder);
        if (file) setPath(file);
        else setError("No game executable found. Browse to select one.");
      } catch (err) {
        setError(resolveError(err));
      } finally {
        setBusy(false);
      }
    }

    async function save() {
      if (!canSave() || busy()) return;
      setBusy(true);
      setError("");
      try {
        let source: Game | undefined;
        let game: DownloadedGame;
        if (catalog()) {
          const link = selected()!.href;
          let result = await commands.getSingularGameLocal(link);
          if (result.status === "error") {
            if (!navigator.onLine) throw new Error("Game details are unavailable offline. Choose a local file instead.");
            const fetched = await commands.getSingularGameInfo(link);
            if (fetched.status === "error") throw fetched.error;
            result = await commands.getSingularGameLocal(link);
          }
          if (result.status === "error") throw result.error;
          source = result.data;
          game = library.gameToDownloadedGame(source);
        } else {
          const file = path().trim().replace(/^"|"$/g, "");
          if (!/\.(exe|bat)$/i.test(file)) throw new Error("Select an .exe or .bat file.");
          const directory = await dirname(file);
          const root = folder && file.toLowerCase().startsWith(folder.replace(/[\\/]+$/, "").toLowerCase() + "\\")
            ? folder : directory;
          const info = await library.getExecutableInfo(file, root);
          if (!info) throw new Error("File not found. Check the path or browse for the executable.");
          if (existing) {
            info.executable_play_time = existing.executable_info.executable_play_time;
            info.executable_last_opened_date = existing.executable_info.executable_last_opened_date;
            const result = await library.updateGameExecutableInfo(existing.title, info);
            if (result.status === "error") throw result.error;
            await saved({ ...existing, executable_info: info });
            dialog.close();
            return;
          }
          game = library.gameToDownloadedGame({
            title: title().trim(), href: "local://" + crypto.randomUUID(), img: "", secondary_images: [],
            description: "", details: "", features: "", gameplay_features: "", included_dlcs: "", magnetlink: "", tag: "",
          });
          game.executable_info = info;
          game.installation_info.output_folder = directory;
        }
        const result = await library.addDownloadedGame(game, source);
        if (result.status === "error") throw result.error;
        await saved(game);
        dialog.close();
      } catch (err) {
        setError(resolveError(err));
      } finally {
        setBusy(false);
      }
    }

    queueMicrotask(() => dialog.showModal());
    return <dialog ref={dialog} aria-labelledby="setup-title" onCancel={e => { if (busy()) e.preventDefault(); }}
      onClose={() => { dispose(); container.remove(); }}
      class="thin-scrollbar m-auto max-h-[90vh] w-[min(540px,94vw)] overflow-y-auto rounded-xl border border-secondary-20 bg-popup-background text-sm text-text shadow-2xl backdrop:bg-black/70">
      <form onSubmit={e => { e.preventDefault(); void save(); }}>
        <header class="flex items-center gap-3 border-b border-secondary-20 p-5">
          <Show when={existing && (artwork(existing, "icon") || artwork(existing, "grid"))}
            fallback={<HardDrive class="size-9 shrink-0 rounded-lg bg-accent/10 p-2 text-accent" />}>
            {src => <img src={src()} class="size-10 rounded-md object-cover" alt="" />}
          </Show>
          <div class="min-w-0 flex-1">
            <h2 id="setup-title" class="text-lg font-semibold">{existing ? "Select game executable" : "Add a game"}</h2>
            <p class="truncate text-muted" title={existing?.title}>{existing?.title ?? "Add a local game or find one in the FitGirl catalog."}</p>
          </div>
          <Button variant="quiet" disabled={busy()} ariaLabel="Close" icon={<X class="size-5" />} onClick={() => dialog.close()} />
        </header>
        <fieldset disabled={busy()} class="min-w-0 space-y-4 p-5">
          <Show when={!existing}>
            <div class="grid grid-cols-2 gap-1 rounded-lg bg-background p-1">
              <For each={[false, true]}>{mode =>
                <Button ariaPressed={catalog() === mode} variant={catalog() === mode ? "glass" : "quiet"}
                  label={mode ? "FitGirl catalog" : "Local file"} icon={mode ? <Search class="size-4" /> : <HardDrive class="size-4" />}
                  onClick={() => { setCatalog(mode); setError(""); }} />}
              </For>
            </div>
          </Show>
          <Show when={!catalog()} fallback={
            <div class="space-y-3">
              <TextInput ariaLabel="Search catalog" placeholder="Search by game title" value={query()}
                onInput={value => { setQuery(value); setSelected(undefined); setError(""); }} />
              <Show when={searchStatus()}><p role="status" class="text-muted">{searchStatus()}</p></Show>
              <Show when={selected()}>{game => <div class="rounded-md bg-accent/10 p-3">
                <p class="font-medium">{game().title}</p>
                <p class="mt-1 text-xs text-muted">You can choose an executable from the game page after adding it.</p>
              </div>}</Show>
              <Show when={results().length}>
                <Dropdown inline list={results()} itemLabel={game => game.title}
                  onListChange={game => { setSelected(game); setQuery(game.title); }} />
              </Show>
            </div>
          }>
            <div class="space-y-2">
              <span class="font-medium">Executable path</span>
              <PathInput ariaLabel="Executable path" value={path()} initialPath={folder}
                placeholder="Paste a path or browse for a file" isDirectory={false} multipleFiles={false}
                filters={[{ name: "Game executable", extensions: ["exe", "bat"] }]}
                onPathChange={value => { setPath(value); setError(""); }}
                onError={err => setError(resolveError(err))}
                onFileSelected={file => {
                  if (!existing && !title().trim()) setTitle(file.split(/[\\/]/).pop()!.replace(/\.(exe|bat)$/i, ""));
                }} />
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <Show when={folder}><Button size="sm" label="Find automatically" variant="bordered" onClick={findExecutable} /></Show>
              <span class="text-xs text-muted">.exe or .bat</span>
            </div>
            <Show when={!existing} fallback={<p class="text-xs text-muted">Select the file that starts the game. Your recorded playtime will be kept.</p>}>
              <label class="block space-y-2">
                <span class="font-medium">Game title</span>
                <TextInput ariaLabel="Game title" placeholder="Name in your library" value={title()} onInput={setTitle} />
              </label>
            </Show>
          </Show>
          <Show when={error()}><p role="alert" class="break-words text-red-400">{error()}</p></Show>
        </fieldset>
        <footer class="flex justify-end gap-2 border-t border-secondary-20 px-5 py-4">
          <Button variant="quiet" disabled={busy()} onClick={() => dialog.close()} label="Cancel" />
          <Button type="submit" disabled={busy() || !canSave()}
            label={busy() ? "Working…" : existing ? "Save executable" : "Add to Library"} />
        </footer>
      </form>
    </dialog>;
  }, container);
}
