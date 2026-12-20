import Button from "../../../components/UI/Button/Button";
import TextInput from "../../../components/UI/TextInput/TextInput";
import { createSignal, onMount, Show } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-shell";
import { ExternalLink, KeyRound, Trash2 } from "lucide-solid";

export default function ArtworkSettings() {
  const [configured, setConfigured] = createSignal(false);
  const [busy, setBusy] = createSignal(true);
  const [notice, setNotice] = createSignal("");
  const [error, setError] = createSignal("");
  const [testing, setTesting] = createSignal(false);
  const [key, setKey] = createSignal("");
  const hasInput = () => Boolean(key().trim());
  const keyPage = "https://www.steamgriddb.com/profile/preferences/api";

  async function update(action: "load" | "save" | "remove" | "test") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (action === "load") {
        setConfigured(await invoke<boolean>("steamgrid_configured"));
        return;
      }
      if (action === "test") {
        setTesting(true);
        const apiKey = key().trim() || null;
        await invoke("steamgrid_test_key", { apiKey });
        setNotice(apiKey ? "Key verified. Save it to use it in the Library." : "Saved key verified.");
        return;
      }
      if (action === "save") {
        await invoke("steamgrid_save_key", { apiKey: key() });
      } else {
        await invoke("steamgrid_remove_key");
      }
      setConfigured(action === "save");
      setNotice(action === "save" ? "API key saved." : "API key removed.");
    } catch (err) {
      setError(String(err));
    } finally {
      if (action !== "test") {
        setKey("");
      }
      setTesting(false);
      setBusy(false);
    }
  }

  onMount(() => void update("load"));

  return <section class="max-w-2xl space-y-5 text-text">
    <header>
      <h2 class="text-xl font-semibold">SteamGridDB</h2>
      <p class="mt-1 text-sm text-muted">Search for grids, heroes, logos and icons from the Library artwork editor.</p>
    </header>
    <form class="space-y-4 rounded-xl border border-secondary-20 bg-background p-5"
      onSubmit={event => { event.preventDefault(); if (!busy()) void update("save"); }}>
      <div class="flex items-center justify-between gap-3">
        <label for="steamgrid-key" class="flex items-center gap-2 font-medium"><KeyRound class="size-4" /> API key</label>
        <Show when={configured()}><span class="text-sm text-accent">Key saved</span></Show>
      </div>
      <TextInput id="steamgrid-key" type="password" value={key()} disabled={busy()}
        onInput={value => {
          setKey(value);
          setNotice("");
          setError("");
        }}
        placeholder={configured() ? "Enter a replacement key" : "Paste your SteamGridDB API key"} />
      <div class="space-y-1">
        <p class="text-sm text-muted">Saved in your system credential manager. Local artwork works without a key.</p>
        <a href={keyPage} target="_blank" rel="noopener noreferrer"
          class="inline-flex items-center gap-1 text-xs text-accent hover:underline"
          onClick={event => {
            event.preventDefault();
            void open(keyPage).catch(() => setError("Could not open the browser. Visit " + keyPage));
          }}>
          <ExternalLink class="size-3" /> Get an API key from SteamGridDB
        </a>
      </div>
      <div class="flex flex-wrap items-center gap-3 text-sm">
        <Button type="submit" disabled={busy() || !hasInput()} label={configured() ? "Replace key" : "Save key"} />
        <Button variant="bordered" disabled={busy() || (!configured() && !hasInput())} onClick={() => update("test")}
          label={testing() ? "Testing…" : configured() && !hasInput() ? "Test saved key" : "Test API key"} />
        <Show when={configured()}>
          <Button variant="quiet" disabled={busy()} icon={<Trash2 class="size-4" />} label="Remove key" onClick={() => update("remove")} />
        </Show>
      </div>
      <Show when={error()}><p role="alert" class="text-sm text-red-400">{error()}</p></Show>
      <Show when={notice()}><p role="status" class="text-sm text-muted">{notice()}</p></Show>
    </form>
  </section>;
}
