import {
  commands,
  ExtractError,
  Job,
  Result,
  InstallationError,
} from "../../bindings";
import { installerService } from "../installer/api";
import { GlobalSettingsApi } from "../settings/api";
import { handleInstallerError } from "../../helpers/installer-error";

export class InstallationApi {
  async startInstallation(job: Job): Promise<Result<string, InstallationError>> {
    const result = await installerService.startTrackedInstall(
      job,
      () => commands.dmRunAutomateSetupInstall(job),
    );
    if (result.status === "error") await handleInstallerError(result.error);
    return result;
  }

  async startExtractionDdl(job: Job): Promise<Result<string, ExtractError>> {
    const settings = await GlobalSettingsApi.getInstallationSettings();
    const result = await installerService.startTrackedInstall(
      job,
      () => commands.dmExtractAndInstall(job, settings.auto_clean),
    );
    if (result.status === "error") await handleInstallerError(result.error);
    return result;
  }
}
