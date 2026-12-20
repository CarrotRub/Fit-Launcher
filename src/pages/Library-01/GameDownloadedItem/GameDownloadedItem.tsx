import { A } from "@solidjs/router";
import { createResource, createSignal, For, onCleanup, Show } from "solid-js";
import { ArtworkButton } from "../Artwork";
import { artwork, artworkId } from "../../../api/library/artwork";
import { showError } from "../../../helpers/error";
import { GripVertical, Play, Settings, Info, Trash2, BookmarkPlus } from "lucide-solid";
import { DownloadedGame, Game, commands } from "../../../bindings";
import { LibraryApi } from "../../../api/library/api";
import createBasicChoicePopup from "../../../Pop-Ups/Basic-Choice-PopUp/Basic-Choice-PopUp";
import { Accessor } from "solid-js";
import Button from "../../../components/UI/Button/Button";
import { selectGameExecutable } from "../../../Pop-Ups/Add-Local-Game-PopUp/Add-Local-Game-PopUp";
import createAddToCollectionPopup from "../../../Pop-Ups/Basic-AddToCollection-PopUp/Basic-AddToCollection-PopUp";
import { formatDate, formatDiskSize, formatPlayTime } from "../../../helpers/format";

const api = new LibraryApi();

export type LayoutType = "column" | "row";

export default function GameDownloadedItem(props: {
  downloadedGamesList: Accessor<DownloadedGame[]>;
  onMove: (from: number, to: number) => void;
  onGameInfoUpdate: (game: DownloadedGame) => void;
  onGameDelete?: (title: string) => void;
  onGameAddToCollection?: (collectionKey: string, game: Game) => void;
  createCollection: () => void | Promise<void>;
  layoutType?: Accessor<LayoutType>;
  tileSize: Accessor<number>;
}) {
  const [announcement, announce] = createSignal("");
  let cancelDrag: (() => void) | undefined;
  onCleanup(() => cancelDrag?.());

  function move(from: number, to: number, handle: HTMLButtonElement) {
    const games = props.downloadedGamesList();
    if (from === to || !games[to]) return;
    props.onMove(from, to);
    announce(`${games[from].title} moved to position ${to + 1} of ${games.length}`);
    handle.focus({ preventScroll: true });
    handle.closest("article")?.scrollIntoView({ block: "nearest" });
  }

  function startDrag(event: PointerEvent & { currentTarget: HTMLButtonElement }, from: number) {
    if (!event.isPrimary || event.button !== 0 || cancelDrag) return;
    const handle: HTMLButtonElement = event.currentTarget;
    const row = handle.closest("article")!;
    const list = row.parentElement!;
    const scroller = list.parentElement!;
    const rows = Array.from(list.querySelectorAll("article"));
    const bounds = rows.map(item => item.getBoundingClientRect());
    const gap = bounds[1].top - bounds[0].bottom;
    const shift = bounds[from].height + gap;
    const initialScroll = scroller.scrollTop;
    let pointerY = event.clientY;
    let target = from;
    let frame = 0;

    function position() {
      const distance = pointerY - event.clientY + scroller.scrollTop - initialScroll;
      const offset = Math.max(bounds[0].top - bounds[from].top,
        Math.min(distance, bounds[rows.length - 1].bottom - bounds[from].bottom));
      const center = bounds[from].top + bounds[from].height / 2 + offset;
      row.style.translate = `0 ${offset}px`;
      let next = from;
      while (next < rows.length - 1 && center > bounds[next + 1].top) next++;
      while (next > 0 && center < bounds[next - 1].bottom) next--;
      if (target === next) return;
      target = next;
      rows.forEach((item, index) => {
        if (index === from) return;
        const delta = index > from && index <= target ? -shift : index < from && index >= target ? shift : 0;
        item.style.translate = delta ? `0 ${delta}px` : "";
      });
    }

    function scroll() {
      const { top, bottom } = scroller.getBoundingClientRect();
      const edge = Math.min(0, pointerY - top - 48) + Math.max(0, pointerY - bottom + 48);
      const speed = Math.max(-18, Math.min(18, edge));
      if (speed) {
        scroller.scrollTop += speed;
        position();
      }
      frame = requestAnimationFrame(scroll);
    }

    const events = new AbortController();
    const options = { signal: events.signal };
    function finish(commit = false) {
      events.abort();
      cancelDrag = undefined;
      cancelAnimationFrame(frame);
      row.classList.remove("z-10", "shadow-xl", "ring-2", "ring-accent");
      rows.forEach(item => item.style.translate = "");
      if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
      if (commit) move(from, target, handle);
    }

    handle.setPointerCapture(event.pointerId);
    row.classList.add("z-10", "shadow-xl", "ring-2", "ring-accent");
    cancelDrag = () => finish();
    handle.addEventListener("pointermove", e => {
      if (e.pointerId !== event.pointerId) return;
      pointerY = e.clientY;
      position();
    }, options);
    handle.addEventListener("pointerup", e => {
      if (e.pointerId === event.pointerId) finish(true);
    }, options);
    handle.addEventListener("pointercancel", cancelDrag, options);
    handle.addEventListener("lostpointercapture", cancelDrag, options);
    window.addEventListener("blur", cancelDrag, options);
    window.addEventListener("keydown", e => { if (e.key === "Escape") finish(); }, options);
    frame = requestAnimationFrame(scroll);
  }

  const [expandedGame, setExpandedGame] = createSignal<string | null>(null);

  const [availableExecutables, { refetch: refreshExecutables }] = createResource(
    () => [...new Set(props.downloadedGamesList()
      .map(game => game.executable_info.executable_path)
      .filter(Boolean))],
    async (paths) => {
      try {
        return new Set(paths.length ? await commands.availableGameExecutables(paths) : []);
      } catch (err) {
        console.error("Could not check Library executables:", err);
        return null;
      }
    },
  );

  const canPlay = (game: DownloadedGame) =>
    availableExecutables()?.has(game.executable_info.executable_path) ?? false;

  const executableStatus = (game: DownloadedGame) => {
    if (!game.executable_info.executable_path) return "Setup Required";
    if (availableExecutables.loading) return "Checking executable…";
    if (availableExecutables() === null) return "Could Not Check Executable";
    return canPlay(game) ? "Ready to Play" : "Executable Missing";
  };

  const addExecutablePath = (game: DownloadedGame) =>
    selectGameExecutable(game, info => props.onGameInfoUpdate({ ...game, executable_info: info }));

  const handleStartGame = (path: string) => {
    createBasicChoicePopup({
      infoTitle: "Launch Game",
      infoMessage: "Do you want to launch the game now?",
      action: async () => {
        try {
          await api.runExecutable(path);
        } catch (err) {
          void refreshExecutables();
          await showError(err, "Could not launch the game");
        }
      },
    });
  };

  const toggleExpand = (title: string) => {
    setExpandedGame(expandedGame() === title ? null : title);
  };

  function removeGame(game: DownloadedGame) {
    createBasicChoicePopup({
      infoTitle: "Remove game from Library?",
      infoMessage: "The game will be removed from your Library. Its files will stay on disk.",
      action: async () => {
        try {
          const result = await api.removeDownloadedGame(game.title);
          if (result.status === "error") throw result.error;
          props.onGameDelete?.(game.title);
        } catch (error) {
          await showError(error, "Could not remove the game");
        }
      },
    });
  }

  function addGameToCollection(game: DownloadedGame) {
    createAddToCollectionPopup({
      infoTitle: "Where do you want to add this game ?",
      infoMessage: `Here you can choose in which collection to add your game !`,
      gameObjectInfo: api.downloadedGameToGame(game),
      action: async (addedTo: string[]) => {
        const gameAsGame = api.downloadedGameToGame(game);
        for (const collectionKey of addedTo) {
          props.onGameAddToCollection?.(collectionKey, gameAsGame);
        }
      },
      createCollection: props.createCollection
    })

  }

  const gameLink = (game: DownloadedGame) => "/library?game=" + encodeURIComponent(artworkId(game));
  const resolvedLayout = () => props.layoutType?.() ?? "column";
  function GameActions(action: { game: DownloadedGame; compact?: boolean }) {
    const primaryLabel = () => canPlay(action.game) ? "Play" : "Locate executable";
    const runPrimary = () => canPlay(action.game)
      ? handleStartGame(action.game.executable_info.executable_path)
      : addExecutablePath(action.game);
    return (
      <div class="flex flex-wrap items-center justify-between gap-1">
        <Button size="sm" variant={canPlay(action.game) ? "solid" : "bordered"}
          label={action.compact ? undefined : primaryLabel()} ariaLabel={primaryLabel()} title={primaryLabel()}
          icon={canPlay(action.game) ? <Play class="size-4" /> : <Settings class="size-4" />} onClick={runPrimary} />
        <div class="flex items-center">
          <ArtworkButton game={action.game} />
          <Button size="sm" variant="quiet" title="Add to collection" ariaLabel="Add to collection"
            icon={<BookmarkPlus class="size-4" />} onClick={() => addGameToCollection(action.game)} />
          <Show when={!action.compact}>
            <Button size="sm" variant="quiet" title="Executable details" ariaLabel="Executable details"
              ariaExpanded={expandedGame() === action.game.title} icon={<Info class="size-4" />}
              onClick={() => toggleExpand(action.game.title)} />
          </Show>
          <Button size="sm" variant="quiet" title="Remove from Library" ariaLabel="Remove from Library"
            icon={<Trash2 class="size-4" />} onClick={() => removeGame(action.game)} />
        </div>
      </div>
    );
  }

  return (
    <Show when={resolvedLayout() === "column"} fallback={
      <div class="grid content-start gap-4"
        style={{ "grid-template-columns": `repeat(auto-fill, minmax(min(100%, ${props.tileSize()}px), 1fr))` }}>
        <For each={props.downloadedGamesList()}>
          {game => (
            <article class="group relative isolate aspect-2/3 overflow-hidden rounded-lg border border-secondary-20 bg-popup-background shadow-md transition hover:shadow-xl hover:border-accent/70 focus-within:border-accent motion-safe:hover:-translate-y-1">
              <A
                href={gameLink(game)}
                class="absolute inset-0 size-full rounded-[inherit] text-white focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                aria-label={game.title}
                title={game.title}
              >
                <Show when={artwork(game, "grid") || artwork(game, "hero")}
                  fallback={<div class="absolute inset-0 bg-linear-to-br from-accent/35 via-popup-background to-black" />}>
                  {src => <img src={src()} alt="" loading="lazy"
                    class="size-full object-cover motion-safe:transition-transform motion-safe:duration-500 motion-safe:group-hover:scale-105" />}
                </Show>
                <div class="absolute inset-0 bg-linear-to-t from-black/95 via-black/10 to-transparent" />
                <Show when={artwork(game, "icon")}>
                  {src => <img src={src()} alt="" class="absolute left-2 top-2 size-7 rounded-md bg-black/55 object-contain p-1" />}
                </Show>
                <div class="absolute inset-x-0 bottom-0 flex flex-col items-center gap-1 px-3 pb-3 motion-safe:transition-transform group-hover:-translate-y-11 group-focus-within:-translate-y-11 [@media(hover:none)]:-translate-y-11">
                  <Show when={artwork(game, "logo")} fallback={
                    <span class="line-clamp-2 text-sm font-bold leading-tight drop-shadow-md">{game.title}</span>
                  }>
                    {src => <img src={src()} alt="" class="aspect-3/1 w-full object-contain drop-shadow-lg" />}
                  </Show>
                  <Show when={!canPlay(game)}>
                    <span class="text-xs text-white/80">{executableStatus(game)}</span>
                  </Show>
                </div>
              </A>
              <div class="absolute inset-x-0 bottom-0 translate-y-full bg-popup-background/95 px-1 py-1.5 opacity-0 backdrop-blur-md transition group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:translate-y-0 group-focus-within:opacity-100 [@media(hover:none)]:translate-y-0 [@media(hover:none)]:opacity-100">
                <GameActions game={game} compact />
              </div>
            </article>
          )}
        </For>
      </div>
    }>
      <span class="sr-only" role="status">{announcement()}</span>
      <div class="@container space-y-3">
        <For each={props.downloadedGamesList()}>
          {(game, index) => (
            <article class="group relative isolate overflow-hidden rounded-xl bg-popup-background
              after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:border after:border-secondary-30">
              <Show when={artwork(game, "hero")}>
                {src => <div class="pointer-events-none absolute inset-0 -z-10 overflow-hidden [clip-path:inset(0_round_var(--corner-panel))]">
                  <img src={src()} alt="" loading="lazy" class="size-full scale-[1.03] blur-xs object-cover motion-safe:transition-transform motion-safe:duration-700 motion-safe:group-hover:scale-105" />
                  <div class="absolute inset-0 bg-linear-to-r from-popup-background via-popup-background/70 to-popup-background/30 backdrop-blur-[1px]" />
                </div>}
              </Show>
              <div class="flex min-w-0 flex-wrap items-center gap-x-[clamp(8px,1.3cqw,18px)] gap-y-3 p-[clamp(7px,0.9cqw,12px)]">
                <Show when={props.downloadedGamesList().length > 1}>
                  <Button size="sm" variant="quiet" class="touch-none cursor-grab! active:cursor-grabbing!"
                    title="Drag to reorder or use the up and down arrow keys" ariaLabel={`Reorder ${game.title}`}
                    icon={<GripVertical class="size-5" />}
                    onPointerDown={event => startDrag(event, index())}
                    onKeyDown={event => {
                      if (cancelDrag || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
                      event.preventDefault();
                      move(index(), index() + (event.key === "ArrowUp" ? -1 : 1), event.currentTarget);
                    }} />
                </Show>
                <A href={gameLink(game)} class="flex min-w-0 flex-1 basis-60 items-center gap-[clamp(10px,1.3cqw,18px)] rounded-md text-left outline-accent"
                  aria-label={game.title} title={game.title}>
                  <Show when={artwork(game, "grid")}>
                    {src => <img src={src()} alt="" loading="lazy" class="aspect-[13/19] w-[clamp(68px,8.4cqw,108px)] shrink-0 rounded-md object-cover shadow-lg" />}
                  </Show>
                  <span class="min-w-0 flex-1">
                    <span class="block truncate text-[clamp(14px,1.25cqw,17px)] font-semibold hover:text-accent">
                      <Show when={artwork(game, "logo")} fallback={game.title}>
                        {src => <img alt={game.title} src={src()} class="h-[clamp(38px,5.2cqw,64px)] max-w-full object-contain object-left" />}
                      </Show>
                    </span>
                    <span class="mt-1 flex items-center gap-2 text-[clamp(12px,1.1cqw,13px)]">
                      <Show when={artwork(game, "icon")}>{src => <img src={src()} class="size-5 object-contain" alt="" />}</Show>
                      {executableStatus(game)}
                    </span>
                    <span class="mt-1 block text-[clamp(12px,1.1cqw,13px)] text-muted">
                      {formatDiskSize(game.executable_info.executable_disk_size)}
                      <span aria-hidden="true"> · </span>
                      {formatPlayTime(game.executable_info.executable_play_time)} played
                    </span>
                  </span>
                </A>
                <div class="ml-auto max-w-full rounded-lg bg-popup-background/90 p-2 @max-[630px]:w-full">
                  <GameActions game={game} />
                </div>
              </div>

              <Show when={expandedGame() === game.title}>
                <dl class="grid gap-4 bg-popup-background/90 border-t border-secondary-20 px-4 py-3 text-sm @min-[560px]:grid-cols-[auto_auto_minmax(0,1fr)]">
                  <div>
                    <dt class="text-xs text-muted">Installed</dt>
                    <dd class="mt-1">{formatDate(game.executable_info.executable_installed_date)}</dd>
                  </div>
                  <div>
                    <dt class="text-xs text-muted">Last played</dt>
                    <dd class="mt-1">{formatDate(game.executable_info.executable_last_opened_date)}</dd>
                  </div>
                  <div>
                    <dt class="text-xs text-muted">Executable path</dt>
                    <dd class="mt-1 break-all">{game.executable_info.executable_path || "Not configured"}</dd>
                  </div>
                </dl>
              </Show>
            </article>
          )}
        </For>
      </div>
    </Show>
  );
}
