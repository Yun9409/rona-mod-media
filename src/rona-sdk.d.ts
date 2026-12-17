export type RonaThemeMode = 'light' | 'dark';
export type RonaMediaKind = 'video' | 'audio';
export type RonaSubtitleTranslationEngine =
  | 'translategemma'
  | 'uncensored_gguf'
  | 'remote_api'
  | 'aicore';

export interface RonaHostInfo {
  appName: 'RONA';
  sdkVersion: string;
  bridgeVersion: string;
  platform: 'android' | 'web';
  theme: RonaThemeMode;
  themeMode: 'system' | 'light' | 'dark';
  language: string;
  extensionId: string;
  capabilities: string[];
  launchPayload?: unknown;
}

export interface RonaMediaTrackEntry {
  index: number;
  relPath: string;
  fileName: string;
  mediaKind: RonaMediaKind;
  mimeType: string;
  sizeBytes: number;
  durationSec: number;
  width: number;
  height: number;
  hasKoSrt: boolean;
  koSrtPath?: string;
  embeddedSubCount?: number;
  resumePositionMs?: number;
}

export interface RonaMediaVaultItem {
  id: string;
  title: string;
  folderPath: string;
  vaultOrigin: 'rona_vault' | 'kora_vault';
  mediaKind: RonaMediaKind;
  primaryRelPath: string;
  trackCount: number;
  videoCount: number;
  audioCount: number;
  totalSizeBytes: number;
  durationSec: number;
  width: number;
  height: number;
  thumbDataUrl?: string;
  hasKoSrt: boolean;
  resumeTrackIndex?: number;
  resumePositionMs?: number;
  addedAt: number;
  lastPlayedAt?: number;
  tracks: RonaMediaTrackEntry[];
}

export interface RonaMediaImportZipResult {
  item: RonaMediaVaultItem;
  extractedCount: number;
  recoveredCharset: string;
  recommendDeleteSourceZip: boolean;
  recommendMessage: string;
  sourceZipName?: string;
  sourceZipPath?: string;
  sourceZipToken?: string;
  sourceZipSizeBytes?: number;
}

export interface RonaMediaPlaylistItemRef {
  itemId: string;
  trackIndex: number;
  title: string;
  relPath: string;
  mediaKind: RonaMediaKind;
  durationSec?: number;
}

export interface RonaMediaPlaylist {
  id: string;
  name: string;
  description?: string;
  backgroundAudioDefault?: boolean;
  items: RonaMediaPlaylistItemRef[];
  createdAt: number;
  updatedAt: number;
}

export interface RonaMediaSettings {
  koSubtitleEnabled: boolean;
  sourceLanguage: 'auto' | 'ja' | 'en' | 'zh' | 'ko';
  lookAheadSec: number;
  translationEngine: RonaSubtitleTranslationEngine;
  translationContextSize: number;
  translateGemmaModelPath?: string;
  uncensoredGgufModelPath?: string;
  remoteApiBaseUrl?: string;
  remoteApiKey?: string;
  remoteApiModel?: string;
  doubleTapSeekSec: number;
  longPressSpeed: number;
  seekSensitivity: number;
  verticalSensitivity: number;
  subtitleFontSizeSp: number;
  subtitleBottomMarginDp: number;
  backgroundPlayForAudio: boolean;
  backgroundPlayForVideo: boolean;
  autoRestoreMainLlmOnExit: boolean;
}

export interface RonaMediaSubtitleEngineStatus {
  asrReady: boolean;
  asrModelDir: string;
  asrModelName: string;
  asrDownloading?: boolean;
  translateGemmaReady: boolean;
  translateGemmaCandidates: Array<{ name: string; path: string; sizeBytes: number }>;
  ggufCandidates: Array<{ name: string; path: string; sizeBytes: number }>;
  aiCoreAvailable: boolean;
  activeSwapModel?: string;
  savedMainSlotSnapshot?: boolean;
}

export interface RonaMediaPlaybackState {
  active: boolean;
  backgroundServiceRunning: boolean;
  itemId?: string;
  trackIndex?: number;
  title?: string;
  playing?: boolean;
  positionMs?: number;
  durationMs?: number;
  rate?: number;
  koSubtitleActive?: boolean;
}

export interface RonaSdk {
  readonly version: string;
  readonly bridgeVersion: string;
  readonly extensionId: string;
  info: {
    get: () => Promise<RonaHostInfo>;
  };
  models: {
    openModelHub: (ctx?: { tab?: string; mode?: string; hfFilter?: string }) => Promise<void>;
  };
  fs: {
    requestStoragePermission: () => Promise<{ granted: boolean; openedSettings?: boolean }>;
    hasStoragePermission: () => Promise<boolean>;
  };
  media: {
    listVault: () => Promise<{
      items: RonaMediaVaultItem[];
      vaultPath: string;
      legacyVaultPath?: string;
    }>;
    importZip: (opts?: {
      charset?: string;
      signal?: AbortSignal;
    }) => Promise<RonaMediaImportZipResult | null>;
    pickFiles: (opts?: {
      multiple?: boolean;
      title?: string;
    }) => Promise<{ item: RonaMediaVaultItem; importedCount: number } | null>;
    deleteItem: (id: string) => Promise<{ ok: boolean }>;
    deleteSourceZip: (opts: {
      sourceZipToken?: string;
      sourceZipPath?: string;
    }) => Promise<{ ok: boolean; deleted: boolean; message: string }>;
    getStreamUrl: (opts: {
      itemId: string;
      trackIndex?: number;
      relPath?: string;
    }) => Promise<{
      url: string;
      webViewUrl: string;
      mimeType: string;
      sizeBytes: number;
      rangeSupported: boolean;
    }>;
    openPlayer: (opts: {
      itemId?: string;
      trackIndex?: number;
      playlistId?: string;
      startPositionMs?: number;
      backgroundPlay?: boolean;
      koSubtitle?: boolean;
    }) => Promise<{ ok: boolean }>;
    openExternalPlayer: (opts: {
      itemId: string;
      trackIndex?: number;
      relPath?: string;
    }) => Promise<{ ok: boolean; uri?: string }>;
    getPlaybackState: () => Promise<RonaMediaPlaybackState>;
    controlPlayback: (opts: {
      action: 'play' | 'pause' | 'toggle' | 'seek_delta' | 'next' | 'prev' | 'stop';
      deltaMs?: number;
    }) => Promise<RonaMediaPlaybackState>;
    getPlaylists: () => Promise<RonaMediaPlaylist[]>;
    savePlaylists: (playlists: RonaMediaPlaylist[]) => Promise<RonaMediaPlaylist[]>;
    getSettings: () => Promise<RonaMediaSettings>;
    saveSettings: (patch: Partial<RonaMediaSettings>) => Promise<RonaMediaSettings>;
    getSubtitleStatus: () => Promise<RonaMediaSubtitleEngineStatus>;
    downloadAsrModel: (opts?: {
      signal?: AbortSignal;
      onProgress?: (progress: {
        phase: string;
        percent: number;
        downloadedMB?: number;
        totalMB?: number;
      }) => void;
    }) => Promise<RonaMediaSubtitleEngineStatus>;
    clearSubtitleCache: (opts: {
      itemId: string;
      trackIndex?: number;
    }) => Promise<{ ok: boolean; deletedCount: number }>;
  };
  ui: {
    toast: (
      message: string,
      opts?: { tone?: 'info' | 'success' | 'warning' | 'error'; durationMs?: number }
    ) => Promise<void>;
    onThemeChange: (handler: (theme: RonaThemeMode) => void) => () => void;
    useBuiltinFallback: () => Promise<void>;
  };
}

declare global {
  interface Window {
    rona: RonaSdk;
  }
}
