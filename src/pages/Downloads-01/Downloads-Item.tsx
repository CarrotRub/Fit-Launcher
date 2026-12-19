import { Component, createMemo, createSignal, Show, onMount, onCleanup, Accessor, createEffect } from "solid-js";
import { HardDrive, ArrowDown, ArrowUp, ChevronUp, ChevronDown, Folder, Pause, Play, Settings, Trash2, RefreshCw, AlertTriangle } from "lucide-solid";
import { InstallationApi } from "../../api/installation/api";
import { installerService } from "../../api/installer/api";
import { listen } from "@tauri-apps/api/event";

import { formatBytes, formatSpeed } from "../../helpers/format";
import Button from "../../components/UI/Button/Button";
import DownloadFiles from "./Download-Files";
import { AggregatedStatus, File, Job } from "../../bindings";
import { DM } from "../../api/manager/api";
import { createStore, reconcile } from "solid-js/store";
import { useToast } from "solid-notifications";

const installationApi = new InstallationApi();

const DownloadItem: Component<{ item: Accessor<Job>; refreshDownloads?: () => Promise<void> }> = (props) => {
    const [filesExpanded, setFilesExpanded] = createSignal(false);
    const [jobStatus, setJobStatus] = createSignal<AggregatedStatus | null>(props.item().status ?? null);
    const [fileStore, setFileStore] = createStore<Record<string, File>>({});
    const [installState, setInstallState] = createSignal<"idle" | "installing" | "failed" | "success">("idle");
    const [installError, setInstallError] = createSignal<string | null>(null);
    const { notify } = useToast();

    onMount(() => {
        const saved = localStorage.getItem(`job-${props.item().id}`);
        if (saved && !jobStatus()) setJobStatus(JSON.parse(saved));

        // Check initial state from installer service
        if (installerService.isInstallFailed(props.item().id)) {
            setInstallState("failed");
        } else if (installerService.isInstalling(props.item().id)) {
            setInstallState("installing");
        }

        const unsubUpdate = DM.onUpdated((job) => {
            if (job.id === props.item().id) {
                setJobStatus(job.status);
                localStorage.setItem(`job-${job.id}`, JSON.stringify(job.status));
            }
        });

        const unsubComplete = DM.onCompleted((job) => {
            if (job.id === props.item().id) {
                setJobStatus((prev) => prev && { ...prev, state: "complete" });
                localStorage.setItem(`job-${job.id}`, JSON.stringify(jobStatus()));
            }
        });

        const unsubRemove = DM.onRemoved((job) => {
            if (job === props.item().id) {
                setJobStatus(null);
                localStorage.removeItem(`job-${job}`);
                setFileStore({});
            }
        });

        // Listen for installer state changes
        let unsubInstaller: (() => void) | undefined;
        listen<{ jobId: string; state: string; error?: string }>("installer::state::changed", (event) => {
            if (event.payload.jobId === props.item().id) {
                const state = event.payload.state;
                if (state === "installing") {
                    setInstallState("installing");
                    setInstallError(null);
                } else if (state === "failed") {
                    setInstallState("failed");
                    setInstallError(event.payload.error || null);
                } else if (state === "success") {
                    setInstallState("success");
                    setInstallError(null);
                } else if (state === "cleared") {
                    setInstallState("idle");
                    setInstallError(null);
                }
            }
        }).then((unsub) => {
            unsubInstaller = unsub;
        });

        onCleanup(() => {
            unsubUpdate();
            unsubComplete();
            unsubRemove();
            unsubInstaller?.();
        });
    });


    const actionMap = {
        active: { label: "Pause", icon: <Pause class="size-4" /> },
        complete: { label: "Install", icon: <Settings class="size-4" /> },
        paused: { label: "Resume", icon: <Play class="size-4" /> },
        waiting: { label: "Resume", icon: <Play class="size-4" /> },
        error: { label: "Resume", icon: <Play class="size-4" /> },
        removed: { label: "Resume", icon: <Play class="size-4" /> },
        installing: { label: "Installing", icon: <Settings class="size-4 animate-spin" /> },
        install_failed: { label: "Retry", icon: <RefreshCw class="size-4" /> },
    };
    const currentAction = createMemo(() => {
        const state = props.item().state;
        const status = jobStatus();
        const instState = installState();

        // Check installer state first
        if (instState === "installing") {
            return actionMap.installing;
        }
        if (instState === "failed") {
            return actionMap.install_failed;
        }

        if (state === "active" && status?.upload_speed && status.upload_speed > 0 && status.completed_length == status.total_length) {
            return { label: "Pausing…", icon: <Pause class="size-4 animate-pulse" /> };
        }

        if (state === "complete") {
            return actionMap.complete;
        }

        return actionMap[state] || actionMap.waiting;
    });

    const toggleAction = async () => {
        const state = props.item().state;
        const id = props.item().id;
        const status = jobStatus();
        const instState = installState();

        try {
            // Handle installer states first
            if (instState === "installing") {
                notify(
                    "Installation is in progress. Please wait.",
                    { type: "info", role: "alert", duration: 3000 }
                );
                return;
            }

            if (instState === "failed") {
                // Retry installation
                await installerService.retryInstall(props.item());
                return;
            }

            switch (state) {
                case "active":
                    await DM.pause(id);
                    break;

                case "complete":
                    if (status?.upload_speed && status.upload_speed > 0 && status.completed_length == status.total_length) {
                        notify(
                            "Upload is still in progress. Pause the torrent before installing.",
                            { type: "warning", role: "alert", duration: false }
                        );
                        return;
                    }
                    await installIfReady();
                    break;

                case "paused":
                case "waiting":
                case "error":
                default:
                    await DM.resume(id);
            }
        } catch (err) {
            console.error("toggleAction failed:", err);
        } finally {
            if (props.refreshDownloads) {
                await props.refreshDownloads();
            }
        }
    };


    createEffect(() => {
        const status = jobStatus();
        if (!status) {
            setFileStore(reconcile({}));
            return;
        }

        const newFiles: Record<string, File> = {};

        for (const fs of Object.values(status.per_file)) {
            for (const f of fs?.files ?? []) {
                newFiles[f.path] = f;
            }
        }

        setFileStore(reconcile(newFiles));
    });



    async function removeDownload() {
        try {
            await DM.remove(props.item().id);
            await DM.saveNow();
        } catch (err) {
            console.error("removeDownload failed:", err);
        } finally {
            if (props.refreshDownloads) await props.refreshDownloads();
        }
    }

    async function installIfReady() {

        try {
            if (props.item().source === "Torrent") {
                await installationApi.startInstallation(props.item());
            } else {
                await installationApi.startExtractionDdl(props.item());
            }
        } catch (err) {
            console.error("installIfReady failed:", err);
        }
    }

    const ddlTotalSize = () =>
        props.item().source === "Ddl"
            ? props.item().ddl!.files.reduce((acc, f) => acc + f.size, 0)
            : jobStatus()?.total_length ?? 0;

    const completedLength = () => jobStatus()?.completed_length ?? 0;

    const progressPercentage = () => {
        if (props.item().state === "complete") return "100.0";
        if (props.item().source === "Torrent") return (jobStatus()?.progress_percentage ?? 0).toFixed(1);
        const total = ddlTotalSize();
        const completed = completedLength();

        if (total === 0) return 0;
        return Math.min((completed / total) * 100, 100).toFixed(1);
    };

    return (
        <div class="@container bg-popup-background/80 rounded-xl border border-text/10 hover:border-text/20 transition-colors overflow-hidden group">
            <div class="grid grid-cols-1 items-center gap-4 p-4 @min-[680px]:grid-cols-[30%_minmax(0,1fr)]">
                <div class="flex items-center min-w-0">
                    <img
                        src={props.item().game.img}
                        alt={props.item().game.title}
                        class="size-14 @min-[940px]:size-16 rounded-lg object-cover shrink-0 mr-3 @min-[940px]:mr-4 border border-secondary-20/30 group-hover:border-accent/30 transition-colors"
                    />
                    <div class="flex-1 min-w-0">
                        <h3 class="font-medium line-clamp-2 text-text">
                            {props.item().game.title}
                        </h3>
                        <div class="flex items-center gap-2 mt-1.5 text-xs text-text/70">
                            <span>{props.item().source === "Torrent" ? "Torrent" : "Direct"}</span>
                            <HardDrive class="w-4 h-4 opacity-70" />

                            <span>
                                {
                                    props.item().source === "Ddl"
                                        ? formatBytes(ddlTotalSize())
                                        : formatBytes(jobStatus()?.total_length)}
                            </span>
                        </div>
                    </div>
                </div>

                <div class="min-w-0">
                    <div class="flex flex-wrap items-center gap-3 @min-[940px]:gap-5">
                        {/* Speeds */}
                        <div class="flex flex-col gap-1 tabular-nums @min-[940px]:flex-row @min-[940px]:gap-5">
                            <div class="flex items-center gap-2 min-w-24">
                                <div class="text-muted">
                                    <ArrowDown class="size-4" />
                                </div>
                                <div class="text-sm">
                                    <p class="sr-only @min-[940px]:not-sr-only text-xs text-text/70">Download</p>
                                    <p class="font-medium text-text whitespace-nowrap">
                                        {formatSpeed(jobStatus()?.download_speed)}
                                    </p>
                                </div>
                            </div>

                            <div class="flex items-center gap-2 min-w-24">
                                <div class="text-muted">
                                    <ArrowUp class="size-4" />
                                </div>
                                <div class="text-sm">
                                    <p class="sr-only @min-[940px]:not-sr-only text-xs text-text/70">Upload</p>
                                    <p class="font-medium text-text whitespace-nowrap">
                                        {formatSpeed(jobStatus()?.upload_speed)}
                                    </p>
                                </div>
                            </div>
                        </div>

                        {/* Progress bar */}
                        <div class="flex-1 min-w-28">
                            <div class="flex justify-between text-xs text-text/70 mb-2 gap-2 tabular-nums">
                                <span class="capitalize">
                                    {installState() === "failed" ? (
                                        <span
                                            class="flex items-center gap-1 text-red-400 font-medium cursor-help"
                                            title={installError() || "Installation failed"}
                                        >
                                            <AlertTriangle class="w-3 h-3" />
                                            <span>Failed</span>
                                            <Show when={installError()}>
                                                <span class="text-xs opacity-70">(hover for details)</span>
                                            </Show>
                                        </span>
                                    ) : installState() === "installing" ? (
                                        <span class="text-accent">Installing...</span>
                                    ) : props.item().state === "complete" ? (
                                        "Completed"
                                    ) : props.item().state === "active" ? "Downloading" : props.item().state}
                                </span>
                                <span class="font-medium text-text">{progressPercentage()}%</span>
                            </div>
                            <div class="w-full h-1.5 bg-text/10 rounded-full overflow-hidden">
                                <div
                                    class={`h-full transition-all duration-500 ease-out ${installState() === "failed"
                                        ? "bg-gradient-to-r from-red-500 to-red-400"
                                        : installState() === "installing"
                                            ? "bg-accent animate-pulse"
                                            : "bg-accent"
                                        }`}
                                    style={{ width: `${progressPercentage()}%` }}
                                />
                            </div>
                        </div>

                        {/* Buttons */}
                        <div class="flex items-center gap-2 ml-auto">
                            <Button
                                size="sm" variant="bordered"
                                onClick={toggleAction}
                                label={currentAction().label}
                                icon={currentAction().icon}
                                class={installState() === "failed" ? "min-w-26 !border-red-400/50 !text-red-400 hover:!bg-red-500/10" : "min-w-26"}
                            />


                            <Button
                                variant="glass"
                                size="sm"
                                ariaLabel={filesExpanded() ? "Hide files" : "Show files"}
                                onClick={() => setFilesExpanded(!filesExpanded())}
                                icon={
                                    filesExpanded() ? (
                                        <ChevronUp class="w-4 h-4" />
                                    ) : (
                                        <ChevronDown class="w-4 h-4" />
                                    )
                                }
                                class="hover:bg-secondary-20/30"
                            />

                            <Button
                                size="sm" variant="quiet"
                                ariaLabel={`Delete ${props.item().game.title}`}
                                onClick={removeDownload}
                                icon={<Trash2 class="size-4" />}
                                class="hover:!text-error"
                            />
                        </div>
                    </div>
                </div>
            </div>

            <Show when={filesExpanded()}>
                <div class="border-t border-text/10">
                    <h4 class="flex items-center gap-2 px-4 py-3 text-sm font-medium">
                        <Folder class="size-4" />
                        Files ({Object.keys(fileStore).length})
                    </h4>
                    <div class="max-h-[min(50vh,500px)] overflow-y-auto thin-scrollbar">
                        <DownloadFiles gameFiles={fileStore} />
                    </div>
                </div>
            </Show>
        </div>
    );
};

export default DownloadItem;