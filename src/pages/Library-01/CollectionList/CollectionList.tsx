import { For, Show } from "solid-js";
import { useNavigate } from "@solidjs/router";
import { X } from "lucide-solid";
import { showError } from "../../../helpers/error";
import { commands, Game } from "../../../bindings";
import { CollectionListProps } from "../../../types/library/type";
import { LibraryApi } from "../../../api/library/api";

const api = new LibraryApi();

export default function CollectionList(props: CollectionListProps) {
  const navigate = useNavigate();

  async function openGame(game: Game) {
    try {
      const id = await commands.hashUrl(game.href);
      navigate(`/game/${id}`, {
        state: { gameHref: game.href, gameTitle: game.title, filePath: "" },
      });
    } catch (error) {
      await showError(error, "Could not open game");
    }
  }

  async function removeGame(game: Game) {
    const key = props.collectionName;
    try {
      const result = key === "games_to_download"
        ? await api.removeGameToDownload(game.title)
        : await api.removeGameFromCollection(game.title, key);
      if (result.status === "error") throw result.error;
      props.onGameRemove(key, game.title);
    } catch (error) {
      await showError(error, "Could not remove game");
    }
  }

  return (
    <Show when={props.collectionGamesList().length > 0} fallback={
      <p class="py-12 text-center text-sm text-muted">This collection has no games yet.</p>
    }>
      <ul class="divide-y divide-secondary-20 overflow-hidden rounded-lg border border-secondary-20 bg-popup-background">
        <For each={props.collectionGamesList()}>
          {(game) => (
            <li class="flex min-w-0 items-center gap-3 px-3 py-2">
              <button
                type="button"
                class="flex min-w-0 flex-1 items-center gap-3 rounded-md p-1 text-left hover:bg-secondary-20/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                title={game.title}
                onClick={() => openGame(game)}
              >
                <img src={game.img} alt="" loading="lazy" class="size-10 shrink-0 rounded object-cover" />
                <span class="truncate text-sm font-medium">{game.title}</span>
              </button>
              <button
                type="button"
                aria-label={`Remove ${game.title} from this collection`}
                title="Remove from collection"
                onClick={() => removeGame(game)}
                class="grid size-9 shrink-0 place-items-center rounded-md text-muted hover:bg-secondary-20 hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <X class="size-4" aria-hidden="true" />
              </button>
            </li>
          )}
        </For>
      </ul>
    </Show>
  );
}
