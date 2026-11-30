import { createSignal } from "solid-js";

const preferenceKey = "hide-character-artwork";
const [hideCharacterArtwork, updateCharacterArtwork] = createSignal(
  localStorage.getItem(preferenceKey) === "true",
);

export { hideCharacterArtwork };

export function toggleCharacterArtwork() {
  const hidden = !hideCharacterArtwork();
  localStorage.setItem(preferenceKey, String(hidden));
  updateCharacterArtwork(hidden);
}
