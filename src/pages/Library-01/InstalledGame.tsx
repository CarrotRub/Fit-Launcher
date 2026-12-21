import Button from "../../components/UI/Button/Button";
import { useNavigate } from "@solidjs/router";
import { createResource, createSignal, For, onCleanup, Show } from "solid-js";
import { ArrowLeft, ChevronDown, Cog, Play, Plus, Settings2 } from "lucide-solid";
import Dropdown from "../../components/UI/Dropdown/Dropdown";
import { confirm, message } from "@tauri-apps/plugin-dialog";
import { commands, DownloadedGame } from "../../bindings";
import { LibraryApi } from "../../api/library/api";
import { artworkColor, enhanceLogo } from "./artworkColor";
import "./InstalledGame.css";
import { artwork, artworkId, hideHeroTitle } from "../../api/library/artwork";
import { extractMainTitle, formatDate, formatDiskSize, formatPlayTime } from "../../helpers/format";
import { showError } from "../../helpers/error";
import { selectGameExecutable } from "../../Pop-Ups/Add-Local-Game-PopUp/Add-Local-Game-PopUp";
import { ArtworkButton } from "./Artwork";

const library = new LibraryApi();

const glassSurface = "border-[#ffffff30]! bg-[#07090e70]! backdrop-blur-[16px]";
const glass = `${glassSurface} hover:bg-(--ink)! hover:border-(--tint)!`;
const heading = "mb-4 flex items-center gap-2.5 font-titles text-[20px] leading-[1.3] font-semibold text-white";
const caption = "font-titles text-[11px] leading-[1.5] font-semibold uppercase tracking-[.12em]";
const statLabel = `${caption} text-[#ffffffa8] [@container(max-width:520px)]:text-[10px]`;
const statValue = "mt-[3px] text-[16px] font-bold [@container(max-width:520px)]:text-[13px]";
const disclosure = "mt-3 flex! cursor-pointer items-center gap-1.5! text-[14px]! font-semibold! text-(--tint)!";

export default function InstalledGame(props: { game: DownloadedGame; update: (game: DownloadedGame) => void }) {
  const navigate = useNavigate();
  const game = props.game;
  const info = game.executable_info;
  const path = info.executable_path;
  const [launching, setLaunching] = createSignal(false);
  const [steamBusy, setSteamBusy] = createSignal(false);
  const [shortcut, { refetch: refreshShortcut }] = createResource(async () => {
    if (!path) return null;
    try {
      const result = await commands.steamShortcutId(path);
      return result.status === "ok" ? result.data : null;
    } catch { return null; }
  });
  const checkSteam = () => { if (!steamBusy()) void refreshShortcut(); };
  window.addEventListener("focus", checkSteam);
  onCleanup(() => window.removeEventListener("focus", checkSteam));
  const [available, { refetch }] = createResource(async () => {
    if (!path) return false;
    try { return (await commands.availableGameExecutables([path])).includes(path); }
    catch { return false; }
  });
  const locate = () => selectGameExecutable(game, executable_info => props.update({ ...game, executable_info }));

  async function manageSteam(action: string) {
    if (steamBusy() || !path || shortcut.loading) return;
    const expected = shortcut() ?? null;
    if (action !== "Add to Steam" && expected === null) return;
    setSteamBusy(true);
    try {
      if (action === "Remove shortcut" && expected !== null) {
        const accepted = await confirm(
          `Remove the ${title} shortcut from Steam? Your game and artwork files will stay on disk.`,
          { title: "Remove Steam shortcut", kind: "warning", okLabel: "Remove shortcut", cancelLabel: "Cancel" }
        );
        if (!accepted) return;
        const result = await commands.removeSteamShortcut(path, expected);
        if (result.status === "error") throw result.error;
      } else {
        const result = await commands.addSteamShortcut(title, path, artworkId(game), expected);
        if (result.status === "error") throw result.error;
        const feedback = expected === null
          ? `Open Steam to see ${title} in your library as a non-Steam game.`
          : result.data ? "Steam artwork updated." : "Steam artwork is already up to date.";
        await message(feedback, { title: action });
      }
    } catch (error) {
      await showError(error, "Could not update Steam integration");
    } finally {
      setSteamBusy(false);
      void refreshShortcut();
    }
  }

  async function launch() {
    if (!available()) return locate();
    setLaunching(true);
    try {
      await library.runExecutable(path);
    } catch (error) {
      void refetch();
      await showError(error, "Could not launch the game");
    } finally {
      setLaunching(false);
    }
  }

  const hero = () => artwork(game, "hero") || artwork(game, "grid");
  const [color, setColor] = createSignal<string>();
  const details = game.details?.split(/\r?\n/).map(line => {
    const separator = line.indexOf(":");
    return { label: line.slice(0, separator).trim(), value: line.slice(separator + 1).trim() };
  }).filter(item => item.label && item.value && !/^(original|repack) size/i.test(item.label)) ?? [];
  const genres = details.find(item => /^genres/i.test(item.label))?.value.split(/,\s*/).slice(0, 4);
  const attributes = details.filter(item => !/^genres/i.test(item.label));
  const title = extractMainTitle(game.title).trim() || game.title;
  const [expanded, setExpanded] = createSignal(false);
  const [clipped, setClipped] = createSignal(false);
  function observeStory(element: HTMLDivElement) {
    const observer = new ResizeObserver(() => {
      if (!expanded()) setClipped(element.scrollHeight > element.clientHeight + 1);
    });
    observer.observe(element);
    onCleanup(() => observer.disconnect());
  }

  return <main class="installed-game thin-scrollbar @container h-full overflow-y-auto font-mulish-variable text-white" style={{ "--art": hero() ? color() : undefined }}>
    <header class="relative isolate">
      <div class="game-backdrop pointer-events-none absolute inset-x-0 top-0 -bottom-12 -z-10 overflow-hidden">
        <Show when={hero()} keyed>
          {src => <img crossorigin="anonymous" class="size-full object-cover" classList={{ "blur-[14px] scale-[1.12]": hero() === artwork(game, "grid") }} src={src} alt=""
            onLoad={event => setColor(artworkColor(event.currentTarget))} />}
        </Show>
      </div>
      <div class="flex min-h-[clamp(265px,48vh,590px)] flex-col justify-between px-(--gutter) pt-6 pb-[18px]">
        <nav class="flex items-center justify-between gap-3">
          <Button variant="glass" class={glass} icon={<ArrowLeft class="size-4" />} label="Library" onClick={() => navigate("/library")} />
          <ArtworkButton class={glass} game={game} label="Customize artwork" />
        </nav>
        <div>
          <h1 class="max-w-[22ch] font-titles text-[clamp(32px,5cqw,74px)] leading-[1.04] font-bold tracking-[-.035em] text-balance drop-shadow-[0_3px_12px_#0009]"
            title={game.title} classList={{ "sr-only": !!hero() && hideHeroTitle(game) }}>
            <Show when={artwork(game, "logo")} fallback={title}>
              {src => <img class="h-[clamp(100px,19vh,220px)] w-[clamp(230px,32cqw,480px)] object-contain object-left-bottom"
                crossorigin="anonymous" src={src()} onLoad={event => enhanceLogo(event.currentTarget)} alt={game.title} />}
            </Show>
          </h1>
          <Show when={genres?.length}>
            <div class={`${caption} mt-5 flex flex-wrap gap-x-3 gap-y-1.5 text-(--tint)`}>
              <For each={genres}>{genre => <span class="not-first:before:mr-3 not-first:before:opacity-55 not-first:before:content-['•']">{genre}</span>}</For>
            </div>
          </Show>
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-x-[clamp(20px,4vw,64px)] gap-y-[22px] px-(--gutter) pt-2.5 pb-7 [text-shadow:0_1px_5px_#0008]">
        <Button disabled={available.loading || launching()} onClick={launch} size="lg" variant="bordered" class="w-max whitespace-nowrap shrink-0 px-12"
          icon={available() ? <Play class="size-5 fill-current" /> : <Cog class="size-5 group-hover:rotate-180 transition-transform duration-250 group-hover:stroke-accent " />}
          label={available.loading ? "Checking…" : launching() ? "Launching…" : available() ? "Play" : "Find executable"} />
        <dl class="flex gap-[clamp(22px,4vw,72px)] [@container(max-width:850px)]:order-3 [@container(max-width:850px)]:w-full [@container(max-width:850px)]:justify-between [@container(max-width:520px)]:gap-2">
          <div><dt class={statLabel}>Playtime</dt><dd class={statValue}>{formatPlayTime(info.executable_play_time)}</dd></div>
          <div><dt class={statLabel}>Last played</dt><dd class={statValue}>{formatDate(info.executable_last_opened_date)}</dd></div>
          <div><dt class={statLabel}>Size on disk</dt><dd class={statValue}>{info.executable_disk_size ? formatDiskSize(info.executable_disk_size) : "Unknown"}</dd></div>
        </dl>
        <Show when={available() || shortcut() != null}>
          <div class="ml-auto flex flex-wrap gap-2 [@container(max-width:520px)]:ml-0">
            <Show when={shortcut() != null} fallback={
              <Button variant="glass" class={glass} disabled={steamBusy() || shortcut.loading} onClick={() => manageSteam("Add to Steam")}
                icon={<Plus class="size-4" />} label={steamBusy() ? "Adding…" : "Add to Steam"} />
            }>
              <div class="w-60 max-w-full">
                <Dropdown variant="glass" buttonClass={`${glass} w-full`} placeholder="Manage Steam integration"
                  panelClass={`${glassSurface} hover:border-(--tint)! [&_button:hover]:bg-(--ink)!`}
                  disabled={steamBusy() || shortcut.loading} list={["Update artwork", "Remove shortcut"]} onListChange={manageSteam} />
              </div>
            </Show>
            <Button variant="glass" class={glass} onClick={locate} icon={<Settings2 class="size-4" />} label="Change executable" />
          </div>
        </Show>
      </div>
    </header>
    <div class="flex items-start gap-[clamp(24px,3cqw,60px)] px-(--gutter) pt-[34px] pb-14 leading-[1.75] text-[#ffffffc9] [@container(max-width:850px)]:flex-wrap">
      <Show when={artwork(game, "grid")}>
        {src => <img class="aspect-[2/3] w-[clamp(115px,13cqw,210px)] rounded-[9px] object-cover shadow-[0_10px_35px_#0006] outline outline-[#ffffff25] [@container(max-width:520px)]:hidden" src={src()} alt="" />}
      </Show>
      <Show when={game.description || game.gameplay_features}>
        <section class="min-w-0 flex-1 text-[15px] wrap-anywhere">
          <h2 class={heading}>About the game</h2>
          <div ref={observeStory} class="whitespace-pre-line" classList={{ "line-clamp-6": !expanded() }}>
            {game.description || game.gameplay_features}
          </div>
          <Show when={clipped() || expanded()}>
            <Button class={disclosure} variant="quiet" size="sm" ariaExpanded={expanded()} onClick={() => setExpanded(!expanded())}
              label={expanded() ? "Show less" : "Read more"} icon={<ChevronDown class="size-4" classList={{ "rotate-180": expanded() }} />} />
          </Show>
        </section>
      </Show>
      <aside class="min-w-[260px] flex-[0_0_29%] border-l border-(--edge) pl-[3cqw] text-[14px] [&_p]:mt-2
        [@container(max-width:850px)]:flex-[1_0_100%] [@container(max-width:850px)]:border-0 [@container(max-width:850px)]:p-0">
        <h2 class={heading}>
          <Show when={artwork(game, "icon")}>{src => <img src={src()} alt="" class="size-6 object-contain" />}</Show>
          Game details
        </h2>
        <dl class="[&>div]:mt-2 [&>div]:flex [&>div]:justify-between [&>div]:gap-4 [&_dt]:text-[#ffffff99] [&_dd]:text-right [&_dd]:wrap-anywhere">
          <For each={attributes}>{item => <div><dt>{item.label}</dt><dd>{item.value}</dd></div>}</For>
          <Show when={info.executable_installed_date}>
            <div><dt>Installed</dt><dd>{formatDate(info.executable_installed_date)}</dd></div>
          </Show>
        </dl>
        <Show when={path} fallback={<p>Choose the file that starts this game.</p>}>
          <details class="group">
            <summary class={`${disclosure} justify-between border-t border-(--edge) pt-3`}>Executable path <ChevronDown class="size-4 group-open:rotate-180" /></summary>
            <p class="select-text break-all">{path}</p>
          </details>
          <Show when={!available.loading && !available()}><p class="text-amber-300">The executable could not be found.</p></Show>
        </Show>
      </aside>
    </div>
  </main>;
}
