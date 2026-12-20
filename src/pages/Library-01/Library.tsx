import RangeSlider from "../../components/UI/RangeSlider/RangeSlider";
import { useSearchParams } from "@solidjs/router";
import InstalledGame from "./InstalledGame";
import { createSignal, onMount, For, Show } from "solid-js";
import { showError } from "../../helpers/error";
import { artworkId, prepareArtwork } from "../../api/library/artwork";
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
const orderKey = "library-game-order";

function restoreOrder(games: DownloadedGame[]) {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(orderKey) ?? "[]");
    if (!Array.isArray(saved) || !saved.length) return games;
    const ranks = new Map(saved.map((id, index) => [id, index]));
    const rank = (game: DownloadedGame) => ranks.get(artworkId(game)) ?? saved.length;
    return [...games].sort((a, b) => rank(a) - rank(b));
  } catch {
    return games;
  }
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
  const [params, setParams] = useSearchParams<{ game?: string }>();
  const selectedGame = () => downloadedGamesList().find(game => artworkId(game) === params.game);
  const openGame = (game: DownloadedGame) => setParams({ game: artworkId(game) });
  const updateGame = (updated: DownloadedGame) => {
    setDownloadedGamesList(games => games.map(game => game.title === updated.title ? updated : game));
  };
  const [isLoading, setIsLoading] = createSignal(true);
  const [loadFailed, setLoadFailed] = createSignal(false);
  const isDownloadedView = () => selectedCollection() === downloadedCollection;
  const selectedGames = () => collectionList()[selectedCollection()] ?? [];
  const isCustomCollection = () => !isDownloadedView() && selectedCollection() !== queueCollection;
  const [layoutType, setLayoutType] = createSignal<LayoutType>(
    localStorage.getItem("library-layout") === "row" ? "row" : "column",
  );

  const [tileSize, setTileSize] = createSignal(readTileSize());

  function moveGame(from: number, to: number) {
    const games = [...downloadedGamesList()];
    if (from === to || !games[from] || !games[to]) return;
    const [game] = games.splice(from, 1);
    games.splice(to, 0, game);
    setDownloadedGamesList(games);
    try {
      localStorage.setItem(orderKey, JSON.stringify(games.map(artworkId)));
    } catch (error) {
      void showError(error, "Could not save library order");
    }
  }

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
      const [collections, downloads, gamesToDownload] = await Promise.all([
        libraryAPI.getCollectionsList(),
        libraryAPI.getDownloadedGames(),
        libraryAPI.getGamesToDownload(),
      ]);

      const downloadedGames = restoreOrder(downloads);
      const normalizedCollections: Record<string, Game[]> = {};

      for (const col of collections) {
        normalizedCollections[col.name] = col.games_list;
      }

      // Convert downloadedGames (DownloadedGame[]) → Game[]
      const downloadedAsGames = downloadedGames.map(g => libraryAPI.downloadedGameToGame(g));

      normalizedCollections["games_to_download"] = gamesToDownload;
      normalizedCollections["downloaded_games"] = downloadedAsGames;

      for (const games of Object.values(normalizedCollections)) games.forEach(prepareArtwork);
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

  function handleAddLocalGame() {
    createAddLocalGamePopup(game => {
      setDownloadedGamesList(previous => [...previous, game]);
      setCollectionList(previous => ({
        ...previous,
        downloaded_games: [...(previous.downloaded_games ?? []), libraryAPI.downloadedGameToGame(game)],
      }));
    });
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

  const overview = () => (
    <div class="library flex h-full min-h-0 flex-col bg-background text-text md:flex-row">
      <aside class="flex max-h-44 shrink-0 flex-col border-b border-secondary-20 bg-popup-background px-3 pb-3 md:max-h-none md:w-56 md:border-r md:border-b-0 md:px-4 md:pb-5">
        <div class="flex min-h-16 items-center gap-2 px-2">
          <LibraryBig class="size-5 text-accent" aria-hidden="true" />
          <h1 class="font-titles text-lg font-semibold">Library</h1>
        </div>
        <div class="mb-2 flex items-center justify-between gap-2 px-2">
          <h2 class="text-sm font-medium text-muted">Collections</h2>
          <Button size="sm" variant="quiet" ariaLabel="New collection" title="New collection"
            icon={<Plus class="size-4" />} onClick={handleCreateNewCollection} />
        </div>
        <nav aria-label="Library collections" class="min-h-0 overflow-auto thin-scrollbar">
          <ul class="space-y-1 pb-1">
            <For each={getSortedCollections()}>
              {(key) => (
                <li>
                  <Button variant={selectedCollection() === key ? "glass" : "quiet"}
                    ariaPressed={selectedCollection() === key} title={collectionLabel(key)}
                    onClick={() => showCollection(key)} class="w-full [&>span]:w-full"
                    label={<span class="flex items-center justify-between gap-2">
                      <span class="truncate">{collectionLabel(key)}</span>
                      <Show when={!isLoading() && !loadFailed()}>
                        <span class="shrink-0 text-xs tabular-nums text-muted">{collectionList()[key]?.length ?? 0}</span>
                      </Show>
                    </span>} />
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
                <div class="flex items-center gap-2 text-sm text-muted">
                  Tile size
                  <RangeSlider class="max-w-40 min-w-36" min={minTileSize} max={maxTileSize} step={10}
                    value={tileSize()} onInput={changeTileSize} ariaLabel="Tile size" ariaValueText={`${tileSize()} pixels`} />
                </div>
              </Show>
              <Show when={downloadedGamesList().length > 0}>
                <div role="group" aria-label="Game layout" class="flex items-center gap-0.5 rounded-lg border border-secondary-20 p-0.5">
                  <Button size="sm" variant={layoutType() === "column" ? "glass" : "quiet"} ariaPressed={layoutType() === "column"}
                    onClick={() => selectLayout("column")} icon={<List class="size-4" />} label="List" />
                  <Button size="sm" variant={layoutType() === "row" ? "glass" : "quiet"} ariaPressed={layoutType() === "row"}
                    onClick={() => selectLayout("row")} icon={<LayoutGrid class="size-4" />} label="Grid" />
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

        <div ref={element => rememberScroll(element, () => `library:${selectedCollection()}`)} class="min-h-0 flex-1 overflow-auto px-5 py-5 thin-scrollbar lg:px-6">
          <Show when={!isLoading()} fallback={<p role="status" class="py-8 text-sm text-muted">Loading Library…</p>}>
            <Show when={!loadFailed()} fallback={<p role="status" class="py-8 text-sm text-muted">The Library could not be loaded. Reopen it to try again.</p>}>
              <Show when={isDownloadedView()} fallback={
                <CollectionList
                  collectionGamesList={selectedGames}
                  installedGame={game => downloadedGamesList().find(entry => artworkId(entry) === artworkId(game))}
                  onOpenInstalled={openGame}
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
                    onMove={moveGame}
                    onGameInfoUpdate={updateGame}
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

  return (
    <Show when={selectedGame()} keyed fallback={overview()}>
      {game => <InstalledGame game={game} update={updateGame} />}
    </Show>
  );
}

export default Library;
