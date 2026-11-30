import { createResource, createSignal, For, Show } from "solid-js";
import { showError } from "../../../helpers/error";
import { Play, Settings, Info, Trash2, BookmarkPlus } from "lucide-solid";
import { DownloadedGame, Game, ExecutableInfo, commands } from "../../../bindings";
import { LibraryApi } from "../../../api/library/api";
import createBasicChoicePopup from "../../../Pop-Ups/Basic-Choice-PopUp/Basic-Choice-PopUp";
import { Accessor } from "solid-js";
import Button from "../../../components/UI/Button/Button";
import createPathInputPopup from "../../../Pop-Ups/Basic-PathInput-PopUp/Basic-PathInput-PopUp";
import createAddToCollectionPopup from "../../../Pop-Ups/Basic-AddToCollection-PopUp/Basic-AddToCollection-PopUp";
import { formatDate, formatDiskSize, formatPlayTime } from "../../../helpers/format";
import { useNavigate } from "@solidjs/router";

const api = new LibraryApi();

//TODO: Delete item icon

export type LayoutType = "column" | "row";

export default function GameDownloadedItem(props: {
  downloadedGamesList: Accessor<DownloadedGame[]>;
  onGameInfoUpdate?: (title: string, info: ExecutableInfo) => void;
  onGameDelete?: (title: string) => void;
  onGameAddToCollection?: (collectionKey: string, game: Game) => void;
  createCollection: () => void | Promise<void>;
  layoutType?: Accessor<LayoutType>;
  tileSize: Accessor<number>;
}) {
  const [clicked, setClicked] = createSignal(false);
  const [expandedGame, setExpandedGame] = createSignal<string | null>(null);
  const navigate = useNavigate();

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

  async function handleGameClick(gameTitle: string, gameHref: string) {
    if (clicked()) return;
    setClicked(true);
    try {
      const uuid = await commands.hashUrl(gameHref);
      navigate(`/game/${uuid}`, {
        state: { gameHref, gameTitle, filePath: "" },
      });
    } catch (error) {
      await showError(error, "Could not open game");
    } finally {
      setClicked(false);
    }
  }

  const addExecutablePath = async (game: DownloadedGame) => {
    const folder = game.installation_info.output_folder;
    createPathInputPopup({
      infoTitle: "Select game executable",
      infoMessage: "Choose the .exe file for this game",
      initialPath: folder,
      filters: [{ name: "Executable", extensions: ["exe", "bat"] }],
      multipleFiles: false,
      isDirectory: false,
      placeholder: "Executable Path",
      infoFooter: "",
      action: async (path: string) => {
        try {
          const info = await api.getExecutableInfo(path, folder);
          if (!info) throw new Error("Choose an executable file that exists.");

          const updatedInfo = {
            ...info,
            executable_play_time: game.executable_info.executable_play_time,
          };
          const saved = await api.updateGameExecutableInfo(game.title, updatedInfo);
          if (saved.status === "error") throw saved.error;
          props.onGameInfoUpdate?.(game.title, updatedInfo);
        } catch (err) {
          await showError(err, "Could not save the executable");
        }
      }
    });
  };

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

  const resolvedLayout = () => props.layoutType?.() ?? "column";
  const iconButton = "grid size-8 shrink-0 place-items-center rounded-md text-muted hover:bg-secondary-20 hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

  function GameActions(action: { game: DownloadedGame; compact?: boolean }) {
    const primaryLabel = () => canPlay(action.game) ? "Play" : "Locate executable";
    const runPrimary = () => canPlay(action.game)
      ? handleStartGame(action.game.executable_info.executable_path)
      : addExecutablePath(action.game);
    return (
      <div class="flex shrink-0 items-center justify-between gap-2">
        <Show when={!action.compact} fallback={
          <button
            type="button"
            class={`${iconButton} bg-accent/15 text-accent`}
            aria-label={primaryLabel()}
            title={primaryLabel()}
            onClick={runPrimary}
          >
            <Show when={canPlay(action.game)} fallback={<Settings class="size-4" aria-hidden="true" />}>
              <Play class="size-4" aria-hidden="true" />
            </Show>
          </button>
        }>
          <Button
            class="whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            size="sm"
            variant={canPlay(action.game) ? undefined : "bordered"}
            label={primaryLabel()}
            icon={canPlay(action.game) ? <Play class="size-4" /> : <Settings class="size-4" />}
            onClick={runPrimary}
          />
        </Show>
        <div class="flex items-center">
          <button type="button" class={iconButton} title="Add to collection" aria-label="Add to collection" onClick={() => addGameToCollection(action.game)}>
            <BookmarkPlus class="size-4" aria-hidden="true" />
          </button>
          <Show when={!action.compact}>
            <button
              type="button"
              class={iconButton}
              title="Executable details"
              aria-label="Executable details"
              aria-expanded={expandedGame() === action.game.title}
              onClick={() => toggleExpand(action.game.title)}
            >
              <Info class="size-4" aria-hidden="true" />
            </button>
          </Show>
          <button type="button" class={iconButton} title="Remove from Library" aria-label="Remove from Library" onClick={() => removeGame(action.game)}>
            <Trash2 class="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <Show when={resolvedLayout() === "column"} fallback={
      <div class="flex flex-wrap content-start gap-3">
        <For each={props.downloadedGamesList()}>
          {(game) => (
            <article
              class="flex shrink-0 flex-col overflow-hidden rounded-lg border border-secondary-20 bg-popup-background"
              style={{ width: `min(100%, ${props.tileSize()}px)` }}
            >
              <button
                type="button"
                class="block aspect-[3/4] w-full overflow-hidden focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                aria-label={`View ${game.title}`}
                onClick={() => handleGameClick(game.title, game.href)}
              >
                <img src={game.img} alt="" loading="lazy" class="h-full w-full object-cover" />
              </button>
              <div class="min-w-0 px-3 pt-3">
                <h3 class="truncate text-sm font-medium" title={game.title}>{game.title}</h3>
                <p class="mt-1 truncate text-xs text-muted" title={executableStatus(game)}>{executableStatus(game)}</p>
              </div>
              <div class="mt-3 border-t border-secondary-20 px-2 py-2">
                <GameActions game={game} compact />
              </div>
            </article>
          )}
        </For>
      </div>
    }>
      <div class="space-y-3">
        <For each={props.downloadedGamesList()}>
          {(game) => (
            <article class="rounded-lg border border-secondary-20 bg-popup-background">
              <div class="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-3 p-3">
                <img src={game.img} alt="" loading="lazy" class="h-16 w-12 shrink-0 rounded object-cover" />
                <div class="min-w-0 flex-1 basis-40">
                  <button
                    type="button"
                    class="block max-w-full truncate rounded-sm text-left text-sm font-semibold hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    title={game.title}
                    onClick={() => handleGameClick(game.title, game.href)}
                  >
                    {game.title}
                  </button>
                  <p class="mt-1 text-xs text-muted">{executableStatus(game)}</p>
                  <p class="mt-1 text-xs text-muted">
                    {formatDiskSize(game.executable_info.executable_disk_size)}
                    <span aria-hidden="true"> · </span>
                    {formatPlayTime(game.executable_info.executable_play_time)} played
                  </p>
                </div>
                <div class="ml-auto">
                  <GameActions game={game} />
                </div>
              </div>

              <Show when={expandedGame() === game.title}>
                <dl class="grid gap-4 border-t border-secondary-20 px-4 py-3 text-sm sm:grid-cols-[auto_auto_minmax(0,1fr)]">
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
