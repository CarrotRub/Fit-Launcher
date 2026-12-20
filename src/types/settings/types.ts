import { Accessor, Setter } from "solid-js";
import {
  Bittorrent,
  CacheSettings,
  Connection,
  FitLauncherConfigAria2,
  FitLauncherConfigV2,
  FitLauncherDnsConfig,
  GamehubSettings,
  General,
  InstallationSettings,
  TransferLimits,
} from "../../bindings";

export type SettingsHandlers = {
  handleSwitchCheckChange?: (key: string) => void | Promise<void>;
  handleTextCheckChange?: (...args: any[]) => void | Promise<void>;
};

export type SettingsSectionProps<T> = SettingsHandlers & {
  settings: Accessor<T>;
  isDirty?: (path: string) => boolean;
  savePulse?: (path: string) => boolean;
};

export type GlobalSettings = {
  dns: FitLauncherDnsConfig;
  installation_settings: InstallationSettings;
  display: GamehubSettings;
};

export type DownloadSettings = Pick<
  FitLauncherConfigV2,
  "general" | "cache" | "limits" | "network" | "bittorrent" | "rpc"
> & {
  general: General;
  cache: CacheSettings;
  limits: TransferLimits;
  network: Connection;
  bittorrent: Bittorrent;
  rpc: FitLauncherConfigAria2;
};

export type GlobalSettingsPart =
  | "global-display"
  | "global-dns"
  | "global-install"
  | "global-cache"
  | "global-appinfo"
  | "global-artwork"
  | "global-debrid";

export type DownloadSettingsPart =
  | "general"
  | "limits"
  | "network"
  | "bittorrent"
  | "rpc";

export type SettingsPart = GlobalSettingsPart | DownloadSettingsPart;

export type SettingsGroup = "global" | "torrent";
export type SettingsContextType = {
  activeCategory: Accessor<SettingsPart>;
  setActiveCategory: Setter<SettingsPart>;
  activeGroup: Accessor<SettingsGroup>;
  setActiveGroup: Setter<SettingsGroup>;
};

export type SettingsTypes =
  | GlobalSettings[keyof GlobalSettings]
  | DownloadSettings[keyof DownloadSettings];
