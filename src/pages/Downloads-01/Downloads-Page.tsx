import { Component, createMemo, createSignal, For, Show } from "solid-js";
import { CloudDownload, Trash2, ArrowDown, ArrowUp, Activity, AlertTriangle, WifiOff, RefreshCw, X } from "lucide-solid";
import Button from "../../components/UI/Button/Button";
import { useNavigate } from "@solidjs/router";
import InstallQueueStatus from "../../components/InstallQueue/QueueStatus";
import DownloadList from "./Downloads-List";
import { formatSpeed } from "../../helpers/format";
import { DM } from "../../api/manager/api";
import { DownloadSource } from "../../bindings";
import { DownloadsStore } from "../../stores/download";
import { ManagerStatusStore } from "../../stores/managerStatus";
import { rememberScroll } from "../../services/scrollMemory";

type FilterType = DownloadSource | "All" | "Active";
const [activeFilter, setActiveFilter] = createSignal<FilterType>("All");

const DownloadPage: Component = () => {
    const navigate = useNavigate();
    const { jobs } = DownloadsStore;



    const groups = createMemo(() => {
        const all = jobs();
        return {
            All: all,
            Torrent: all.filter(job => job.source === "Torrent"),
            Ddl: all.filter(job => job.source === "Ddl"),
            Active: all.filter(job => job.state === "active" || job.state === "installing"),
        };
    });
    // Include all sources, even when the visible list is filtered.
    const transfers = createMemo(() => {
        let downloadSpeed = 0;
        let uploadSpeed = 0;
        let active = 0;
        for (const job of jobs()) {
            if (job.state !== "active") continue;
            active++;
            downloadSpeed += Number(job.status?.download_speed) || 0;
            uploadSpeed += Number(job.status?.upload_speed) || 0;
        }
        return { downloadSpeed, uploadSpeed, active };
    });
    const filteredItems = () => groups()[activeFilter()];
    const filters = [
        ["All", "All"], ["Torrent", "Torrents"], ["Ddl", "Direct"], ["Active", "Active"],
    ] as const;

    async function deleteAllDownloads() {
        for (const job of jobs()) {
            await DM.remove(job.id);
        }
    }



    const { status: aria2Status, recentErrors, dismissError } = ManagerStatusStore;

    return (
        <div ref={element => rememberScroll(element, () => "downloads")} class="h-full [overflow-anchor:none] overflow-y-auto thin-scrollbar text-text p-4 lg:px-6 lg:pt-5 w-full">
            <div class="max-w-[1800px] mx-auto">
                <Show when={aria2Status().state === "reconnecting" || aria2Status().state === "disconnected"}>
                    <div
                        class={`flex items-center gap-3 px-4 py-3 rounded-xl border mb-4 ${aria2Status().state === "disconnected"
                            ? "bg-red-500/10 border-red-400/40 text-red-300"
                            : "bg-amber-500/10 border-amber-400/40 text-amber-300"
                            }`}
                    >
                        {aria2Status().state === "disconnected" ? (
                            <WifiOff class="w-5 h-5 shrink-0" />
                        ) : (
                            <RefreshCw class="w-5 h-5 shrink-0 animate-spin" />
                        )}
                        <div class="flex flex-col">
                            <span class="font-bold">
                                {aria2Status().state === "disconnected"
                                    ? "Download engine disconnected"
                                    : "Reconnecting to download engine..."}
                            </span>
                            <Show when={aria2Status().message}>
                                <span class="text-xs opacity-80">{aria2Status().message}</span>
                            </Show>
                        </div>
                    </div>
                </Show>

                <For each={recentErrors()}>
                    {(err) => (
                        <div class="flex items-start gap-3 px-4 py-3 rounded-xl border border-red-400/40 bg-red-500/10 text-red-200 mb-2">
                            <AlertTriangle class="w-5 h-5 shrink-0 mt-0.5" />
                            <div class="flex flex-col flex-1 min-w-0">
                                <span class="font-bold text-sm uppercase tracking-wider opacity-80">
                                    {err.kind.replace(/_/g, " ")}
                                </span>
                                <span class="text-sm break-words">{err.message}</span>
                            </div>
                            <button
                                onClick={() => dismissError(err)}
                                class="p-1 rounded hover:bg-red-500/20 transition-colors shrink-0"
                                aria-label="Dismiss"
                            >
                                <X class="w-4 h-4" />
                            </button>
                        </div>
                    )}
                </For>
            </div>

            <div class="max-w-[1800px] mx-auto mb-4">
                <header class="mb-2">
                    <dl class="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm tabular-nums">
                        <div class="flex items-center gap-1.5">
                            <dt class="flex items-center gap-1 text-text/70">
                                <ArrowDown class="size-4 text-primary" aria-hidden="true" /> Download
                            </dt>
                            <dd class="min-w-[10ch] font-medium">{transfers().downloadSpeed ? formatSpeed(transfers().downloadSpeed) : "0 B/s"}</dd>
                        </div>
                        <div class="flex items-center gap-1.5">
                            <dt class="flex items-center gap-1 text-text/70">
                                <ArrowUp class="size-4 text-primary" aria-hidden="true" /> Upload
                            </dt>
                            <dd class="min-w-[10ch] font-medium">{transfers().uploadSpeed ? formatSpeed(transfers().uploadSpeed) : "0 B/s"}</dd>
                        </div>
                        <div class="flex items-center gap-1.5">
                            <dt class="flex items-center gap-1 text-text/70">
                                <Activity class="size-4 text-primary" aria-hidden="true" /> Active transfers
                            </dt>
                            <dd class="font-medium">{transfers().active}</dd>
                        </div>
                    </dl>
                </header>

                <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-text/10">
                    <div role="group" aria-label="Filter downloads" class="flex flex-wrap gap-x-5">
                        <For each={filters}>
                            {([key, label]) => (
                                <button
                                    aria-pressed={activeFilter() === key}
                                    onClick={() => setActiveFilter(key)}
                                    class="group flex items-center gap-2 py-2.5 text-sm text-text/70 hover:text-text aria-pressed:text-text aria-pressed:font-medium border-b-2 border-transparent aria-pressed:border-accent focus-visible:outline-accent"
                                >
                                    {label}
                                    <span class="min-w-5 rounded-md bg-text/5 px-1.5 text-xs leading-5 tabular-nums text-text/70 group-aria-pressed:bg-accent/20 group-aria-pressed:text-text">{groups()[key].length}</span>
                                </button>
                            )}
                        </For>
                    </div>
                    <Show when={jobs().length > 0}>
                        <Button variant="quiet" size="sm" label="Delete all downloads" icon={<Trash2 size={15} />}
                            class="my-1 text-text/70 hover:!text-error" onClick={deleteAllDownloads} disabled={!filteredItems().length} />
                    </Show>
                </div>

                {/* Installation Queue Status */}
                <div class="mt-4">
                    <InstallQueueStatus />
                </div>
            </div>

            <div class="max-w-[1800px] mx-auto">
                <DownloadList
                    items={filteredItems}
                    refreshDownloads={async () => {
                        //** 
                        // * nothing :3
                        // */
                    }}
                />
                <Show when={!filteredItems().length}>
                    <div class="flex flex-col items-center py-16 text-center">
                        <CloudDownload class="size-10 text-muted mb-4" strokeWidth={1.5} />
                        <Show when={jobs().length} fallback={
                            <>
                                <h2 class="text-lg font-medium mb-2">No downloads yet</h2>
                                <p class="text-sm text-text/70 mb-5">Your downloads will appear here.</p>
                                <Button label="Browse games" onClick={() => navigate("/discovery-page")} />
                            </>
                        }>
                            <h2 class="text-lg font-medium mb-4">No matching downloads</h2>
                            <Button variant="glass" label="Show all downloads" onClick={() => setActiveFilter("All")} />
                        </Show>
                    </div>
                </Show>
            </div>
        </div>
    );
};

export default DownloadPage;
