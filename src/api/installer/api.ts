import { message } from "@tauri-apps/plugin-dialog";
import { DownloadSettingsApi, GlobalSettingsApi } from "../settings/api";
import { commands, ExclusionCleanupPolicy, Job, Result } from "../../bindings";
import { listen, emit } from "@tauri-apps/api/event";
import { LibraryApi } from "../library/api";
import { handleInstallerError } from "../../helpers/installer-error";

/**
 * Event-driven installer service using WinEvents hooks.
 * Flow: setup::hook::started -> setup::hook::stopped (success: true/false)
 */
class InstallerService {
  private started = false;
  private installedGames = new Set<string>();
  private activeInstalls = new Map<string, Job>();
  private pendingJobs = new Map<string, Job>();
  private failedInstalls = new Set<string>();
  private installingJobs = new Set<string>();
  private lastErrors = new Map<string, string>();

  async unexcludeFolder(installPath: string) {
    const settings = await DownloadSettingsApi.getDownloadSettings();
    if (
      settings.status === "ok" &&
      settings.data.general.folder_exclusion_cleanup
    ) {
      const exclusionPolicy: ExclusionCleanupPolicy = {
        RemoveAfterInstall: installPath,
      };
      const res = await commands.folderExclusionCleanup(exclusionPolicy);

      if (res.status === "ok") {
        console.log("Exclusion Folder Policy completed successfully");
        return;
      } else {
        console.error("Error in the Exclusion Folder Policy:", res.error);
      }
    }
  }

  start() {
    if (this.started) return;
    this.started = true;

    listen("setup::hook::started", (event) => {
      const payload = event.payload as { id: string; download_id?: string };
      const job = payload.download_id && this.pendingJobs.get(payload.download_id);
      if (!job) return;

      this.activeInstalls.set(payload.id, job);
      this.installingJobs.add(job.id);
      this.pendingJobs.delete(job.id);
      void emit("installer::state::changed", {
        jobId: job.id,
        state: "installing",
      });
    });

    listen("download::job_completed", async (event) => {
      const job = event.payload as Job;
      if (
        !job.id ||
        this.installedGames.has(job.id) ||
        !job.status ||
        job.status.total_length <= 0 ||
        job.status.completed_length <= 0
      )
        return;

      this.installedGames.add(job.id);
      await this.handle(job);
    });

    // Listen for error messages from the controller
    listen<string>("setup::progress::error", (event) => {
      for (const [hookId, job] of this.activeInstalls.entries()) {
        this.lastErrors.set(job.id, event.payload);
      }
    });

    listen("setup::hook::stopped", async (event) => {
      const payload = event.payload as {
        id: string;
        download_id?: string;
        success: boolean;
        install_path?: string;
        download_path?: string;
      };

      const job = this.activeInstalls.get(payload.id)
        ?? (payload.download_id ? this.pendingJobs.get(payload.download_id) : undefined);
      if (!job) return;

      this.activeInstalls.delete(payload.id);
      this.pendingJobs.delete(job.id);

      console.log(
        `[Installer] Hook stopped: ${job.game.title}, success=${payload.success}`
      );
      this.installingJobs.delete(job.id);

      if (payload.success) {
        try {
          console.log(
            "[Installer] Processing successful installation:",
            job.game.title
          );

          const settings = await GlobalSettingsApi.getInstallationSettings();
          const lib_api = new LibraryApi();
          const dwlnd_game = lib_api.gameToDownloadedGame(job.game);

          dwlnd_game.installation_info = {
            download_folder: payload.download_path ?? job.job_path,
            file_list: [],
            output_folder: payload.install_path ?? "",
          };

          if (payload.install_path) {
            try {
              const exePath = await commands.findGameExecutable(
                payload.install_path
              );
              if (exePath) {
                const execInfo = await commands.executableInfoDiscovery(
                  exePath,
                  payload.install_path
                );
                if (execInfo) {
                  dwlnd_game.executable_info = execInfo;
                }
              }
            } catch (err) {
              console.error("[Installer] Error finding game executable:", err);
            }
          }

          const saved = await lib_api.addDownloadedGame(dwlnd_game, job.game);
          if (saved.status === "error") {
            await message(`The game installed, but could not be saved to the Library: ${saved.error}`, {
              kind: "warning",
              title: "Fit Launcher",
            });
          }

          if (settings.auto_clean) {
            await commands.dmRemove(job.id);
          }
          await commands.dmCleanJob(job.id, payload.id);

          console.log("[Installer] Complete:", job.game.title);
          emit("installer::state::changed", {
            jobId: job.id,
            state: "success",
          });
          await this.unexcludeFolder(job.metadata.target_path);
        } catch (err) {
          console.error("[Installer] Error in success handler:", err);
        }
      } else {
        this.failedInstalls.add(job.id);
        const errorMsg = this.lastErrors.get(job.id);
        emit("installer::state::changed", {
          error: errorMsg,
          jobId: job.id,
          state: "failed",
        });
        this.lastErrors.delete(job.id);
      }

    });
  }

  async startTrackedInstall<T, E>(
    job: Job,
    start: () => Promise<Result<T, E>>,
  ): Promise<Result<T, E>> {
    this.pendingJobs.set(job.id, job);
    try {
      const result = await start();
      if (result.status === "error") this.pendingJobs.delete(job.id);
      return result;
    } catch (err) {
      this.pendingJobs.delete(job.id);
      throw err;
    }
  }

  async handle(job: Job, manual = false) {
    const settings = await GlobalSettingsApi.getInstallationSettings();
    if (!manual && !settings.auto_install) return;

    try {
      if (job.source === "Torrent") {
        const result = await this.startTrackedInstall(job, () => commands.dmRunAutomateSetupInstall(job));
        if (result.status === "error") await handleInstallerError(result.error);
      } else {
        const result = await this.startTrackedInstall(
          job,
          () => commands.dmExtractAndInstall(job, settings.auto_clean),
        );
        if (result.status === "error") await handleInstallerError(result.error);
      }
    } catch (err) {
      console.error("[Installer] Could not start installation:", err);
    }
  }

  isInstallFailed(jobId: string): boolean {
    return this.failedInstalls.has(jobId);
  }

  isInstalling(jobId: string): boolean {
    return this.installingJobs.has(jobId);
  }

  clearFailedState(jobId: string): void {
    this.failedInstalls.delete(jobId);
    emit("installer::state::changed", { jobId, state: "cleared" });
  }

  async retryInstall(job: Job): Promise<void> {
    this.clearFailedState(job.id);
    this.installedGames.delete(job.id);
    await this.handle(job, true);
  }
}

export const installerService = new InstallerService();
