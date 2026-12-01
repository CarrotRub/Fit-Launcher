import { createSignal, onMount, For, Show } from "solid-js";
import { showError } from "../../helpers/error";
import CollectionList from './CollectionList/CollectionList';
import GameDownloadedItem, { LayoutType } from "./GameDownloadedItem/GameDownloadedItem";
import { Plus, LibraryBig, FolderPlus, List, LayoutGrid, Trash2 } from "lucide-solid";
import Button from "../../components/UI/Button/Button";
import { LibraryApi } from "../../api/library/api";
import { DownloadedGame, Game } from "../../bindings";
import createAddLocalGamePopup from "../../Pop-Ups/Add-Local-Game-PopUp/Add-Local-Game-PopUp";
import createBasicTextInputPopup from "../../Pop-Ups/Basic-TextInput-PopUp/Basic-TextInput-PopUp";

import createBasicChoicePopup from "../../Pop-Ups/Basic-Choice-PopUp/Basic-Choice-PopUp";
import { rememberScroll } from "../../services/scrollMemory";

const libraryAPI = new LibraryApi();
const downloadedCollection = "downloaded_games";
const queueCollection = "games_to_download";
const [selectedCollection, selectCollection] = createSignal(downloadedCollection);

function collectionLabel(key: string) {
  if (key === downloadedCollection) return "Downloaded games";
  if (key === queueCollection) return "Games to download";

  return key.split("_").map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
}
const tileSizeKey = "library-tile-size";
const minTileSize = 140;
const maxTileSize = 280;
const defaultTileSize = 180;

function readTileSize() {
  const size = Number(localStorage.getItem(tileSizeKey));
  return Number.isInteger(size) && size >= minTileSize && size <= maxTileSize
    ? size
    : defaultTileSize;
}

function Library() {
  const [collectionList, setCollectionList] = createSignal<Record<string, Game[]>>({});
  const [downloadedGamesList, setDownloadedGamesList] = createSignal<DownloadedGame[]>([]);
  const [isLoading, setIsLoading] = createSignal(true);
  const [loadFailed, setLoadFailed] = createSignal(false);
  const isDownloadedView = () => selectedCollection() === downloadedCollection;
  const selectedGames = () => collectionList()[selectedCollection()] ?? [];
  const isCustomCollection = () => !isDownloadedView() && selectedCollection() !== queueCollection;
  const [layoutType, setLayoutType] = createSignal<LayoutType>(
    localStorage.getItem("library-layout") === "row" ? "row" : "column",
  );

  const [tileSize, setTileSize] = createSignal(readTileSize());

  function showCollection(key: string) {
    if (selectedCollection() === key) return;
    selectCollection(key);
  }

  function changeTileSize(size: number) {
    setTileSize(size);
    localStorage.setItem(tileSizeKey, String(size));
  }

  function selectLayout(layout: LayoutType) {
    setLayoutType(layout);
    localStorage.setItem("library-layout", layout);
  }

  onMount(async () => {
    try {
      const [collections, downloadedGames, gamesToDownload] = await Promise.all([
        libraryAPI.getCollectionsList(),
        libraryAPI.getDownloadedGames(),
        libraryAPI.getGamesToDownload(),
      ]);

      const normalizedCollections: Record<string, Game[]> = {};

      for (const col of collections) {
        normalizedCollections[col.name] = col.games_list;
      }

      // Convert downloadedGames (DownloadedGame[]) → Game[]
      const downloadedAsGames = downloadedGames.map(g => libraryAPI.downloadedGameToGame(g));

      normalizedCollections["games_to_download"] = gamesToDownload;
      normalizedCollections["downloaded_games"] = downloadedAsGames;

      setCollectionList(normalizedCollections);
      setDownloadedGamesList(downloadedGames);
      if (!Object.hasOwn(normalizedCollections, selectedCollection())) selectCollection(downloadedCollection);
    } catch (err) {
      setLoadFailed(true);
      await showError(err);
    } finally {
      setIsLoading(false);
    }
  });


  async function createNewCollection(collectionName: string) {
    const cleanKey = collectionName.trim().toLowerCase().replace(/\s+/g, "_");
    if (cleanKey.length < 30 && cleanKey.length > 2) {
      try {
        const res = await libraryAPI.createCollection(cleanKey, null);

        if (res.status === "ok") {
          setCollectionList(prev => ({
            ...prev,
            [cleanKey]: [],
          }));
          showCollection(cleanKey);
        } else {
          throw res.error;
        }
      } catch (err) {
        await showError(err, "Error creating collection");
      }
    } else {
      await showError("Name too long or too short", "Collection Creation");
    }
  }


  function handleCreateNewCollection() {
    createBasicTextInputPopup({
      infoTitle: "New collection",
      infoMessage: "Give your collection a name.",
      value: "",
      placeholder: "Collection name",
      action: createNewCollection,
    })
  }

  async function handleAddLocalGame() {
    createAddLocalGamePopup({
      infoTitle: "Add a game",
      infoMessage: "Search for a FitGirl Repacks game to add to your Library.",
      action: async (game: DownloadedGame) => {
        // Add to downloaded games list (DownloadedGame[])
        setDownloadedGamesList(prev =>
          prev.some(g => g.title === game.title) ? prev : [...prev, game]
        );
        // Add to collection as Game[]
        const gameAsGame = libraryAPI.downloadedGameToGame(game);
        setCollectionList(prev => {
          const existing = prev.downloaded_games ?? [];
          if (existing.some(g => g.title === game.title)) return prev;

          return {
            ...prev,
            downloaded_games: [...existing, gameAsGame],
          };
        });
      },
    })
  }

  function getSortedCollections() {
    return [downloadedCollection, queueCollection, ...Object.keys(collectionList())
      .filter(key => key !== downloadedCollection && key !== queueCollection)
      .sort((first, second) => collectionLabel(first).localeCompare(collectionLabel(second)))];
  }

  function removeCollection(key: string) {
    createBasicChoicePopup({
      infoTitle: "Remove collection?",
      infoMessage: "The collection will be removed. Your downloaded games will stay in the Library.",
      confirmLabel: "Remove collection",
      action: async () => {
        try {
          const result = await libraryAPI.removeCollection(key);
          if (result.status === "error") throw result.error;

          setCollectionList(previous => {
            const collections = { ...previous };
            delete collections[key];
            return collections;
          });
          if (selectedCollection() === key) showCollection(downloadedCollection);
        } catch (error) {
          await showError(error, "Could not remove collection");
        }
      },
    });
  }

  function removeCollectionGame(key: string, title: string) {
    setCollectionList(previous => ({
      ...previous,
      [key]: (previous[key] ?? []).filter(game => game.title !== title),
    }));
  }

  const focusStyle = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

  return (
    <div class="library flex h-full min-h-0 flex-col bg-background text-text md:flex-row">
      <aside class="flex max-h-44 shrink-0 flex-col border-b border-secondary-20 bg-popup-background px-3 pb-3 md:max-h-none md:w-56 md:border-r md:border-b-0 md:px-4 md:pb-5">
        <div class="flex min-h-16 items-center gap-2 px-2">
          <LibraryBig class="size-5 text-accent" aria-hidden="true" />
          <h1 class="font-titles text-lg font-semibold">Library</h1>
        </div>
        <div class="mb-2 flex items-center justify-between gap-2 px-2">
          <h2 class="text-sm font-medium text-muted">Collections</h2>
          <button
            type="button"
            class={`grid size-8 place-items-center rounded-md text-muted hover:bg-secondary-20 hover:text-text ${focusStyle}`}
            aria-label="New collection"
            title="New collection"
            onClick={handleCreateNewCollection}
          >
            <Plus class="size-4" aria-hidden="true" />
          </button>
        </div>
        <nav aria-label="Library collections" class="min-h-0 overflow-auto [scrollbar-color:var(--color-secondary-30)_transparent]">
          <ul class="space-y-1 pb-1">
            <For each={getSortedCollections()}>
              {(key) => (
                <li>
                  <button
                    type="button"
                    aria-pressed={selectedCollection() === key}
                    title={collectionLabel(key)}
                    onClick={() => showCollection(key)}
                    class={`flex min-h-10 w-full items-center gap-2 rounded-md px-3 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${selectedCollection() === key
                      ? "bg-accent/15 font-medium text-text"
                      : "text-muted hover:bg-secondary-20/60 hover:text-text"}`}
                  >
                    <span class="min-w-0 flex-1 truncate">{collectionLabel(key)}</span>
                    <Show when={!isLoading() && !loadFailed()}>
                      <span class="shrink-0 text-xs tabular-nums text-muted">{collectionList()[key]?.length ?? 0}</span>
                    </Show>
                  </button>
                </li>
              )}
            </For>
          </ul>
        </nav>
      </aside>

      <section class="flex min-h-0 min-w-0 flex-1 flex-col">
        <header class="flex shrink-0 flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-secondary-20 bg-popup-background px-5 py-4 lg:px-6">
          <div class="min-w-0">
            <h2 class="break-words font-titles text-xl font-semibold">{collectionLabel(selectedCollection())}</h2>
            <Show when={!isLoading() && !loadFailed()}>
              <p class="mt-0.5 text-sm text-muted" aria-live="polite">
                {selectedGames().length} {selectedGames().length === 1 ? "game" : "games"}
              </p>
            </Show>
          </div>
          <Show when={isDownloadedView()}>
            <div class="flex flex-wrap items-center gap-3">
              <Show when={layoutType() === "row"}>
                <div role="group" aria-label="Game layout" class="flex items-center gap-0.5 rounded-lg border border-secondary-20 p-2">
                  <label class="flex h-9 items-center gap-2 whitespace-nowrap text-sm text-muted">
                    Tile size
                    <input
                      type="range"
                      class={`
    h-1.5 w-24 cursor-pointer appearance-none rounded-full
    bg-accent/20
    [&::-webkit-slider-thumb]:appearance-none
    [&::-webkit-slider-thumb]:size-3.5
    [&::-webkit-slider-thumb]:rounded-full
    [&::-webkit-slider-thumb]:bg-accent
    [&::-webkit-slider-thumb]:transition-shadow
    [&::-webkit-slider-thumb]:hover:ring-4
    [&::-webkit-slider-thumb]:hover:ring-accent/20
    [&::-moz-range-thumb]:size-3.5
    [&::-moz-range-thumb]:rounded-full
    [&::-moz-range-thumb]:border-0
    [&::-moz-range-thumb]:bg-accent
    ${focusStyle}
  `}
                      style={{
                        background: `linear-gradient(
      to right,
      var(--color-accent) 0%,
      var(--color-accent) ${((tileSize() - minTileSize) /
                            (maxTileSize - minTileSize)) * 100
                          }%,
      color-mix(in srgb, var(--color-accent) 20%, transparent) ${((tileSize() - minTileSize) /
                            (maxTileSize - minTileSize)) * 100
                          }%,
      color-mix(in srgb, var(--color-accent) 20%, transparent) 100%
    )`,
                      }}
                      min={minTileSize}
                      max={maxTileSize}
                      step={10}
                      value={tileSize()}
                      aria-label="Tile size"
                      aria-valuetext={`${tileSize()} pixels`}
                      onInput={(event) =>
                        changeTileSize(event.currentTarget.valueAsNumber)
                      }
                    />
                  </label>
                </div>
              </Show>
              <Show when={downloadedGamesList().length > 0}>
                <div role="group" aria-label="Game layout" class="flex items-center gap-0.5 rounded-lg border border-secondary-20 p-0.5">
                  <button
                    type="button"
                    class={`flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm ${focusStyle} ${layoutType() === "column" ? "bg-secondary-20 text-text" : "text-muted hover:text-text"}`}
                    aria-pressed={layoutType() === "column"}
                    onClick={() => selectLayout("column")}
                  >
                    <List class="size-4" aria-hidden="true" /> List
                  </button>
                  <button
                    type="button"
                    class={`flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm ${focusStyle} ${layoutType() === "row" ? "bg-secondary-20 text-text" : "text-muted hover:text-text"}`}
                    aria-pressed={layoutType() === "row"}
                    onClick={() => selectLayout("row")}
                  >
                    <LayoutGrid class="size-4" aria-hidden="true" /> Grid
                  </button>
                </div>

              </Show>
              <Button class={focusStyle} label="Add game" icon={<FolderPlus class="size-4" />} onClick={handleAddLocalGame} size="sm" />
            </div>
          </Show>
          <Show when={isCustomCollection()}>
            <Button
              class={focusStyle}
              label="Remove collection"
              icon={<Trash2 class="size-4" />}
              onClick={() => removeCollection(selectedCollection())}
              variant="bordered"
              size="sm"
            />
          </Show>
        </header>

        <div ref={element => rememberScroll(element, () => `library:${selectedCollection()}`)} class="min-h-0 flex-1 overflow-auto px-5 py-5 [scrollbar-color:var(--color-secondary-30)_transparent] lg:px-6">
          <Show when={!isLoading()} fallback={<p role="status" class="py-8 text-sm text-muted">Loading Library…</p>}>
            <Show when={!loadFailed()} fallback={<p role="status" class="py-8 text-sm text-muted">The Library could not be loaded. Reopen it to try again.</p>}>
              <Show when={isDownloadedView()} fallback={
                <CollectionList
                  collectionGamesList={selectedGames}
                  collectionName={selectedCollection()}
                  onGameRemove={removeCollectionGame}
                />
              }>
                <Show when={downloadedGamesList().length > 0} fallback={
                  <div class="py-12 text-center">
                    <h3 class="font-medium">No downloaded games yet</h3>
                    <p class="mt-1 text-sm text-muted">Add a game to see it here.</p>
                  </div>
                }>
                  <GameDownloadedItem
                    downloadedGamesList={downloadedGamesList}
                    onGameInfoUpdate={(title, info) => {
                      setDownloadedGamesList(previous =>
                        previous.map(game => game.title === title ? { ...game, executable_info: info } : game)
                      );
                    }}
                    onGameDelete={(title) => {
                      setDownloadedGamesList(previous => previous.filter(game => game.title !== title));
                      removeCollectionGame(downloadedCollection, title);
                    }}
                    onGameAddToCollection={(key, game) => {
                      setCollectionList(previous => {
                        const games = previous[key] ?? [];
                        if (games.some(entry => entry.title === game.title)) return previous;
                        return { ...previous, [key]: [...games, game] };
                      });
                    }}
                    createCollection={handleCreateNewCollection}
                    layoutType={layoutType}
                    tileSize={tileSize}
                  />
                </Show>
              </Show>
            </Show>
          </Show>
        </div>
      </section>
    </div>
  );
}

export default Library;
