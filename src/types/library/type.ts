import { Accessor } from "solid-js";
import { DownloadedGame, Game } from "../../bindings";

export interface CollectionListProps {
  collectionGamesList: Accessor<Game[]>;
  collectionName: string;
  installedGame: (game: Game) => DownloadedGame | undefined;
  onOpenInstalled: (game: DownloadedGame) => void;
  onGameRemove: (collectionName: string, title: string) => void;
}
