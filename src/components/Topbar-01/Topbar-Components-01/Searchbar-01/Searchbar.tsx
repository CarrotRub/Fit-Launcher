import { createSignal, createEffect, Show, onMount, For, onCleanup } from "solid-js";
import { useNavigate } from "@solidjs/router";
import { ChevronRight, Search, X, Sparkles, Loader2 } from "lucide-solid";
import { commands, type SearchResult } from "../../../../bindings";
import { listen } from "@tauri-apps/api/event";

import { observeSearchCover } from "../../../../services/searchCovers";

interface SearchbarProps {
  isTopBar?: boolean;
  setSearchValue?: (value: string) => void;
  class?: string;
}

export default function Searchbar(props: SearchbarProps) {
  const isTopBar = props.isTopBar ?? true;
  const setSearchValue = props.setSearchValue;
  const navigate = isTopBar ? useNavigate() : undefined;

  const [clicked, setClicked] = createSignal(false);
  const [searchTerm, setSearchTerm] = createSignal("");
  const [searchResults, setSearchResults] = createSignal<SearchResult[]>([]);
  const [indexLoading, setIndexLoading] = createSignal(false);
  const [indexError, setIndexError] = createSignal<string | null>(null);
  const [showDragonBallSVG, setShowDragonBallSVG] = createSignal(false);
  const [isFocused, setIsFocused] = createSignal(false);
  const [highlightedIndex, setHighlightedIndex] = createSignal(-1);
  let debounceTimer: number | undefined;
  let queryVersion = 0;
  let disposed = false;
  let readyUnlisten: (() => void) | undefined;
  let errorUnlisten: (() => void) | undefined;

  onMount(async () => {
    // Check if URL has a search parameter
    const urlParameter = getUrlParameter("url");
    if (urlParameter !== "") {
      setSearchTerm(urlParameter);
      filterResults(urlParameter);
    }

    let receivedSearchStatus = false;
    const unlistenReady = await listen("search-index-ready", () => {
      receivedSearchStatus = true;
      setIndexError(null);
      if (searchTerm().trim()) void filterResults(searchTerm());
    });
    if (disposed) {
      unlistenReady();
      return;
    }
    readyUnlisten = unlistenReady;

    const unlistenError = await listen<string>("search-index-error", (event) => {
      receivedSearchStatus = true;
      if (searchResults().length === 0) {
        setIndexError(event.payload || "Search index error");
      }
    });
    if (disposed) {
      unlistenError();
      return;
    }
    errorUnlisten = unlistenError;

    try {
      const { searchError } = await commands.catalogStartupProgress();
      if (!disposed && !receivedSearchStatus && searchError && searchResults().length === 0) {
        setIndexError(searchError);
      }
    } catch (err) {
      console.error("Could not read catalog startup status:", err);
    }
  });

  onCleanup(() => {
    disposed = true;
    queryVersion++;
    readyUnlisten?.();
    errorUnlisten?.();
    clearTimeout(debounceTimer);
  });

  function getUrlParameter(name: string): string {
    const regex = new RegExp("[\\?&]" + name + "=([^&#]*)");
    const results = regex.exec(window.location.search);
    return results ? decodeURIComponent(results[1].replace(/\+/g, " ")) : "";
  }

  function clearSearch() {
    queryVersion++;
    setIndexLoading(false);
    setSearchTerm("");
    setSearchResults([]);
    setClicked(false);
    if (debounceTimer !== undefined) {
      clearTimeout(debounceTimer);
    }
  }

  createEffect(() => {
    setShowDragonBallSVG(searchTerm().toLowerCase().includes("dragon ball"));
  });

  async function filterResults(query: string) {
    if (!query.trim()) {
      setSearchResults([]);
      return;
    }

    const version = ++queryVersion;
    setIndexLoading(true);
    try {
      const result = await commands.querySearchIndex(query);
      if (version !== queryVersion) return;
      if (result.status === "ok") {
        setSearchResults(result.data);
        setIndexError(null);
      } else {
        console.error("Search query failed:", result.error);
        setSearchResults([]);
        setIndexError((previous) => previous ?? "The search index could not be read.");
      }
    } catch (err) {
      if (version !== queryVersion) return;
      console.error("Search error:", err);
      setSearchResults([]);
      setIndexError((previous) => previous ?? "The search index could not be read.");
    } finally {
      if (version === queryVersion) setIndexLoading(false);
    }
  }

  function handleInputChange(event: Event) {
    const target = event.target as HTMLInputElement;
    const value = target.value;
    queryVersion++;
    setSearchTerm(value);

    // Clear previous debounce timer
    if (debounceTimer !== undefined) {
      clearTimeout(debounceTimer);
    }

    if (!value.trim()) {
      clearSearch();
      return;
    }

    // Debounce the search
    debounceTimer = window.setTimeout(() => {
      filterResults(value);
    }, 150);
  }

  async function handleGoToGamePage(entry: SearchResult) {
    if (!clicked()) {
      setClicked(true);

      if (isTopBar && navigate) {
        const uuid = await commands.hashUrl(entry.href);
        navigate(`/game/${uuid}`, {
          state: { gameHref: entry.href, gameTitle: entry.title, filePath: "" }
        });
        clearSearch();
      } else if (!isTopBar && setSearchValue) {
        setSearchTerm(entry.title);
        setSearchResults([]);
        setSearchValue(entry.href);
        setClicked(false);
      }
    }
  }

  createEffect(() => {
    searchTerm();
    setHighlightedIndex(-1);
  });


  return (
    <div class="relative w-full max-w-sm mx-auto">
      {/* Search Bar */}
      <div class={`
        relative flex items-center
        border rounded-xl overflow-hidden
        transition-all duration-300
        ${isFocused() ?
          'border-accent ring-1 ring-accent/20' :
          'border-secondary-20 hover:border-accent/50'}
      `}>
        <div class="pointer-events-none absolute left-3 text-muted">
          <Show when={!indexLoading()} fallback={
            <Loader2 size={16} class="animate-spin" />
          }>
            <Search size={16} class={`
              transition-all duration-300
              ${isFocused() ? 'text-accent scale-110' : ''}
            `} />
          </Show>
        </div>

        <input
          type="text"
          placeholder="Search games"
          aria-label="Search games"
          value={searchTerm()}
          onInput={handleInputChange}
          onFocus={() => setIsFocused(true)}
          onBlur={() => setIsFocused(false)}
          tabIndex={1}
          autocomplete="off"
          onKeyDown={(e) => {
            const results = searchResults();
            const index = highlightedIndex();

            if (e.key === "Tab") {
              e.preventDefault();
              const targetIndex = index >= 0 ? index : 0;
              if (results[targetIndex]) {
                handleGoToGamePage(results[targetIndex]);
              }
            }

            if (e.key === "ArrowDown") {
              e.preventDefault();
              setHighlightedIndex((prev) => Math.min(prev + 1, results.length - 1));
            }

            if (e.key === "ArrowUp") {
              e.preventDefault();
              setHighlightedIndex((prev) => Math.max(prev - 1, 0));
            }

            if (e.key === "Enter") {
              e.preventDefault();
              const targetIndex = index >= 0 ? index : 0;
              if (results[targetIndex]) {
                handleGoToGamePage(results[targetIndex]);
              }
            }
          }}
          class="w-full h-[34px] pl-9 pr-9 bg-background text-sm text-text placeholder:text-text/55 focus:outline-none"
        />


        <Show when={searchTerm().length > 0}>
          <button
            tabIndex={-1}
            onClick={clearSearch}
            aria-label="Clear search"
            class={`
              absolute right-1.5 p-1.5 rounded-md
              text-muted hover:text-accent
              transition-all duration-200
            `}
          >
            <X size={16} />
          </button>
        </Show>

        <Show when={showDragonBallSVG()}>
          <div class="absolute right-10 animate-pulse">
            <Sparkles size={18} class="text-accent" />
          </div>
        </Show>
      </div>

      {/* Error Message */}
      <Show when={indexError() !== null && !indexLoading()}>
        <div role="status" class="absolute z-80 mt-2 w-full bg-popup-background border border-red-500/30 rounded-xl p-3 text-sm text-red-400">
          Search index unavailable: {indexError()}
        </div>
      </Show>

      {/* Search Results */}
      <Show when={searchResults().length > 0 && !indexLoading()}>
        <div class={`
          absolute z-80 mt-2 w-full
          max-h-[min(22rem,60vh)] overflow-y-auto overscroll-contain
          bg-popup-background border border-secondary-20 rounded-xl
          shadow-xl thin-scrollbar
          transition-all duration-300
          ${isFocused() ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-1 pointer-events-none'}
        `}>
          <ul class="space-y-0.5 p-1">
            <For each={searchResults()}>
              {(result, index) => {
                let itemRef: HTMLButtonElement | undefined;
                const [cover, setCover] = createSignal<string | null>();
                const [decoded, setDecoded] = createSignal(false);
                const initials = result.title.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join("").toUpperCase();
                const title = () => {
                  const query = searchTerm().trim();
                  const start = result.title.toLowerCase().indexOf(query.toLowerCase());
                  if (!query || start < 0) return result.title;
                  const end = start + query.length;
                  return (
                    <>
                      {result.title.slice(0, start)}
                      <strong class="font-semibold text-text">{result.title.slice(start, end)}</strong>
                      {result.title.slice(end)}
                    </>
                  );
                };

                createEffect(() => {
                  if (itemRef && isFocused() && cover() === undefined) {
                    onCleanup(observeSearchCover(itemRef, result, setCover));
                  }
                });

                createEffect(() => {
                  if (index() === highlightedIndex() && itemRef) {
                    itemRef.scrollIntoView({ block: "nearest" });
                  }
                });

                return (
                  <li>
                    <button
                      ref={itemRef}
                      title={result.title}
                      onMouseDown={event => event.preventDefault()}
                      onClick={() => handleGoToGamePage(result)}
                      class={`
                        group flex w-full items-center gap-3 rounded-lg p-2 text-left
                        text-sm leading-5 transition-colors duration-150
                        ${index() === highlightedIndex()
                          ? 'bg-accent/20 text-text'
                          : 'text-text/80 hover:bg-text/5 hover:text-text'}
                      `}
                    >
                      <span aria-hidden="true" class="relative grid h-11 w-9 shrink-0 place-items-center overflow-hidden rounded-md bg-accent/15 text-xs font-semibold text-text/80">
                        <Show when={cover() === null}>{initials}</Show>
                        <Show when={cover() !== null && !decoded()}>
                          <span class="absolute inset-0 bg-text/10 motion-safe:animate-pulse" />
                        </Show>
                        <Show when={cover()}>
                          {src => (
                            <img
                              class="absolute inset-0 size-full object-cover"
                              src={src()}
                              loading="lazy"
                              alt=""
                              onLoad={() => setDecoded(true)}
                              onError={() => setCover(null)}
                            />
                          )}
                        </Show>
                      </span>
                      <span class="line-clamp-2 min-w-0 flex-1 wrap-anywhere">{title()}</span>
                      <ChevronRight
                        aria-hidden="true"
                        class={`size-4 shrink-0 transition-colors group-hover:text-text ${index() === highlightedIndex() ? "text-text" : "text-muted"}`}
                      />
                    </button>
                  </li>
                );
              }}
            </For>
          </ul>
        </div>
      </Show>
    </div>
  );
}
