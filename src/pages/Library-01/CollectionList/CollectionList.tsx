import Button from "../../../components/UI/Button/Button";
import { For, Show } from "solid-js";
import { useNavigate } from "@solidjs/router";
import { X } from "lucide-solid";
import { ArtworkButton } from "../Artwork";
import { artwork } from "../../../api/library/artwork";
import { showError } from "../../../helpers/error";
import { commands, Game } from "../../../bindings";
import { CollectionListProps } from "../../../types/library/type";
import { LibraryApi } from "../../../api/library/api";

const api = new LibraryApi();

export default function CollectionList(props: CollectionListProps) {
  const navigate = useNavigate();

  async function openGame(game: Game) {
    try {
      const installed = props.installedGame(game);
      if (installed) return props.onOpenInstalled(installed);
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
              <Button variant="quiet" class="min-w-0 flex-1 justify-start! text-left" title={game.title}
                disabled={game.href.startsWith("local://") && !props.installedGame(game)}
                onClick={() => openGame(game)}
                icon={<Show when={artwork(game, "icon") || artwork(game, "grid")}>
                  {src => <img src={src()} alt="" loading="lazy" class="size-10 rounded object-cover" />}
                </Show>}
                label={<span class="block truncate">{game.title}</span>} />
              <ArtworkButton game={game} />
              <Button size="sm" variant="quiet" ariaLabel={`Remove ${game.title} from this collection`}
                title="Remove from collection" icon={<X class="size-4" />} onClick={() => removeGame(game)} />
            </li>
          )}
        </For>
      </ul>
    </Show>
  );
}
