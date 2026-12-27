import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  File,
  FileArchive,
  FileText,
  Film,
  Folder,
  FolderOpen,
  Headphones,
  Image as ImageIcon,
  Languages,
  Link2,
  ListMusic,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  SkipBack,
  SkipForward,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  RonaMediaAttachmentEntry,
  RonaMediaImportZipResult,
  RonaMediaPlaybackState,
  RonaMediaPlaylist,
  RonaMediaPlaylistItemRef,
  RonaMediaSceneHit,
  RonaMediaSettings,
  RonaMediaStandaloneSubtitleEntry,
  RonaMediaSubtitleBatchStatus,
  RonaMediaSubtitleEngineStatus,
  RonaMediaTextFileResult,
  RonaMediaTrackEntry,
  RonaMediaVaultItem,
  RonaSubtitleTranslationEngine,
} from './rona-sdk';
import moduleManifest from '../manifest.json';

type ModuleTab = 'library' | 'playlists' | 'settings';
type MediaFilter = 'all' | 'video' | 'audio' | 'docs' | 'kosrt';

const TRANSLATABLE_SUB_EXTS = ['.srt', '.vtt', '.ass', '.ssa', '.lrc', '.sbv', '.ttml', '.dfxp'];

const TEXT_VIEWER_CHARSETS = [
  { value: 'auto', label: '자동 감지' },
  { value: 'UTF-8', label: 'UTF-8' },
  { value: 'CP949', label: 'CP949 · 한국어' },
  { value: 'Shift-JIS', label: 'Shift-JIS · 일본어' },
  { value: 'GBK', label: 'GBK · 중국어 간체' },
  { value: 'Big5', label: 'Big5 · 중국어 번체' },
  { value: 'UTF-16', label: 'UTF-16' },
];

const ZIP_CHARSETS = [
  { value: 'auto', label: '인코딩 자동' },
  { value: 'EUC-KR', label: 'CP949 · 한국어' },
  { value: 'MS932', label: 'Shift-JIS · 일본어' },
  { value: 'GBK', label: 'GBK · 중국어 간체' },
  { value: 'Big5', label: 'Big5 · 중국어 번체' },
  { value: 'UTF-8', label: 'UTF-8' },
];

const DEFAULT_SETTINGS: RonaMediaSettings = {
  koSubtitleEnabled: false,
  sourceLanguage: 'auto',
  lookAheadSec: 12,
  translationEngine: 'translategemma',
  translationContextSize: 768,
  translateGemmaModelPath: '',
  uncensoredGgufModelPath: '',
  remoteApiBaseUrl: '',
  remoteApiKey: '',
  remoteApiModel: '',
  doubleTapSeekSec: 10,
  longPressSpeed: 2.0,
  seekSensitivity: 1.0,
  verticalSensitivity: 1.0,
  subtitleFontSizeSp: 18,
  subtitleBottomMarginDp: 48,
  backgroundPlayForAudio: true,
  backgroundPlayForVideo: false,
  autoRestoreMainLlmOnExit: false,
};

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(idx >= 2 ? 1 : 0)} ${units[idx]}`;
}

function formatDuration(sec?: number): string {
  if (!sec || sec <= 0) return '00:00';
  const total = Math.floor(sec);
  const s = total % 60;
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function formatMsClock(ms?: number): string {
  if (!ms || ms <= 0) return '00:00';
  return formatDuration(ms / 1000);
}

interface MediaFolderTreeNode {
  key: string;
  name: string;
  diskPrefix: string;
  directTracks: RonaMediaTrackEntry[];
  directAttachments: RonaMediaAttachmentEntry[];
  directStandaloneSubtitles: RonaMediaStandaloneSubtitleEntry[];
  children: MediaFolderTreeNode[];
  totalTrackCount: number;
  totalAttachmentCount: number;
  totalStandaloneSubtitleCount: number;
  totalEntryCount: number;
  koTrackCount: number;
  translatableTrackCount: number;
}

const FOLDER_COLLAPSE_STORAGE_KEY = 'media_folder_collapse_v1';

function extractDirFromRelPath(relPath: string): string {
  const norm = (relPath || '').replace(/\\/g, '/');
  const idx = norm.lastIndexOf('/');
  return idx > 0 ? norm.slice(0, idx) : '';
}

function computeFallbackWrapper(relPaths: string[]): string {
  if (!relPaths.length) return '';
  let candidate = '';
  for (const rel of relPaths) {
    const norm = (rel || '').replace(/\\/g, '/');
    const slash = norm.indexOf('/');
    if (slash <= 0) return '';
    const top = norm.slice(0, slash);
    if (!candidate) candidate = top;
    else if (candidate !== top) return '';
  }
  return candidate;
}

function stripLeadingWrapper(dirPath: string, wrapper: string): string {
  if (!dirPath) return '';
  if (!wrapper) return dirPath;
  if (dirPath === wrapper) return '';
  if (dirPath.startsWith(`${wrapper}/`)) return dirPath.slice(wrapper.length + 1);
  return dirPath;
}

function hasSupportedSubtitleExt(pathStr?: string): boolean {
  const lower = (pathStr || '').trim().toLowerCase();
  return TRANSLATABLE_SUB_EXTS.some((ext) => lower.endsWith(ext));
}

function isTrackKoreanSubtitle(tr: RonaMediaTrackEntry): boolean {
  return Boolean(tr.hasKoSrt || tr.subtitleIsKorean);
}

function isTrackTranslatableSubtitle(tr: RonaMediaTrackEntry): boolean {
  if (isTrackKoreanSubtitle(tr)) return false;
  if (tr.hasTranslatableSubtitle) return true;
  return Boolean(tr.hasExternalSubtitle && hasSupportedSubtitleExt(tr.matchedSubtitlePath));
}

function getTrackSubtitleRelPath(
  item: RonaMediaVaultItem,
  tr: RonaMediaTrackEntry
): string | null {
  const isKoSubRel = (p?: string) =>
    Boolean(p && /\.(ko|kr|kor|korean|ko-kr|ko_kr)(?:\.[a-z0-9]+)?\.[^./\\]+$/i.test(p));
  if (tr.hasKoSrt) {
    const koFromList = tr.subtitles?.find((s) => isKoSubRel(s));
    if (koFromList) return koFromList;
    if (tr.matchedSubtitlePath && isKoSubRel(tr.matchedSubtitlePath)) {
      return tr.matchedSubtitlePath;
    }
    if (tr.koSrtPath && item.folderPath) {
      const normRoot = item.folderPath.replace(/\\/g, '/').replace(/\/+$/, '');
      const normKo = tr.koSrtPath.replace(/\\/g, '/');
      if (normKo.startsWith(`${normRoot}/`)) {
        return normKo.slice(normRoot.length + 1);
      }
    }
    if (tr.relPath) {
      const dot = tr.relPath.lastIndexOf('.');
      const slash = tr.relPath.lastIndexOf('/');
      const stem = dot > slash ? tr.relPath.slice(0, dot) : tr.relPath;
      return `${stem}.ko.srt`;
    }
  }
  if (tr.matchedSubtitlePath) return tr.matchedSubtitlePath;
  if (tr.subtitles && tr.subtitles.length > 0) return tr.subtitles[0];
  return null;
}

function buildMediaFolderTree(
  item: RonaMediaVaultItem,
  filter: MediaFilter = 'all'
): {
  hasSubfolders: boolean;
  rootTracks: RonaMediaTrackEntry[];
  rootAttachments: RonaMediaAttachmentEntry[];
  rootStandaloneSubtitles: RonaMediaStandaloneSubtitleEntry[];
  children: MediaFolderTreeNode[];
  allFolderKeys: string[];
} {
  const allTracks = item.tracks || [];
  const allAttachments = item.attachments || [];
  const allStandaloneSubs = item.standaloneSubtitles || [];
  const tracks = allTracks.filter((tr) => {
    if (filter === 'video') return tr.mediaKind === 'video';
    if (filter === 'audio') return tr.mediaKind === 'audio';
    if (filter === 'docs') return false;
    if (filter === 'kosrt') return Boolean(tr.hasKoSrt || tr.subtitleIsKorean || tr.hasExternalSubtitle);
    return true;
  });
  const attachments = filter === 'all' || filter === 'docs' ? allAttachments : [];
  const standaloneSubs =
    filter === 'all' || filter === 'docs' || filter === 'kosrt' ? allStandaloneSubs : [];
  const fallbackWrapper =
    item.commonWrapperFolder ??
    computeFallbackWrapper([
      ...allTracks.map((t) => t.relPath),
      ...allAttachments.map((a) => a.relPath),
      ...allStandaloneSubs.map((s) => s.relPath),
    ]);
  const rootTracks: RonaMediaTrackEntry[] = [];
  const rootAttachments: RonaMediaAttachmentEntry[] = [];
  const rootStandaloneSubtitles: RonaMediaStandaloneSubtitleEntry[] = [];
  const nodeMap = new Map<string, MediaFolderTreeNode>();
  const topChildren: MediaFolderTreeNode[] = [];
  const allFolderKeys: string[] = [];

  const getOrCreateFolder = (
    displayParts: string[],
    diskWrapper: string
  ): MediaFolderTreeNode => {
    let parentNode: MediaFolderTreeNode | null = null;
    let currentKey = '';
    for (let i = 0; i < displayParts.length; i++) {
      const seg = displayParts[i];
      currentKey = currentKey ? `${currentKey}/${seg}` : seg;
      let node = nodeMap.get(currentKey);
      if (!node) {
        const diskPrefix = diskWrapper ? `${diskWrapper}/${currentKey}` : currentKey;
        node = {
          key: currentKey,
          name: seg,
          diskPrefix,
          directTracks: [],
          directAttachments: [],
          directStandaloneSubtitles: [],
          children: [],
          totalTrackCount: 0,
          totalAttachmentCount: 0,
          totalStandaloneSubtitleCount: 0,
          totalEntryCount: 0,
          koTrackCount: 0,
          translatableTrackCount: 0,
        };
        nodeMap.set(currentKey, node);
        allFolderKeys.push(currentKey);
        if (parentNode) {
          parentNode.children.push(node);
        } else {
          topChildren.push(node);
        }
      }
      parentNode = node;
    }
    return parentNode!;
  };

  for (const tr of tracks) {
    const diskDir =
      typeof tr.diskFolderPath === 'string' ? tr.diskFolderPath : extractDirFromRelPath(tr.relPath);
    const displayDir =
      typeof tr.folderPath === 'string'
        ? tr.folderPath
        : stripLeadingWrapper(diskDir, fallbackWrapper);
    const parts = displayDir
      .split('/')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) {
      rootTracks.push(tr);
    } else {
      const inferredWrapper =
        diskDir.endsWith(displayDir) && diskDir.length > displayDir.length
          ? diskDir.slice(0, diskDir.length - displayDir.length).replace(/\/+$/, '')
          : fallbackWrapper;
      const folderNode = getOrCreateFolder(parts, inferredWrapper);
      folderNode.directTracks.push(tr);
    }
  }

  for (const att of attachments) {
    const diskDir =
      typeof att.diskFolderPath === 'string'
        ? att.diskFolderPath
        : extractDirFromRelPath(att.relPath);
    const displayDir =
      typeof att.folderPath === 'string'
        ? att.folderPath
        : stripLeadingWrapper(diskDir, fallbackWrapper);
    const parts = displayDir
      .split('/')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) {
      rootAttachments.push(att);
    } else {
      const inferredWrapper =
        diskDir.endsWith(displayDir) && diskDir.length > displayDir.length
          ? diskDir.slice(0, diskDir.length - displayDir.length).replace(/\/+$/, '')
          : fallbackWrapper;
      const folderNode = getOrCreateFolder(parts, inferredWrapper);
      folderNode.directAttachments.push(att);
    }
  }

  for (const sub of standaloneSubs) {
    const diskDir =
      typeof sub.diskFolderPath === 'string'
        ? sub.diskFolderPath
        : extractDirFromRelPath(sub.relPath);
    const displayDir =
      typeof sub.folderPath === 'string'
        ? sub.folderPath
        : stripLeadingWrapper(diskDir, fallbackWrapper);
    const parts = displayDir
      .split('/')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) {
      rootStandaloneSubtitles.push(sub);
    } else {
      const inferredWrapper =
        diskDir.endsWith(displayDir) && diskDir.length > displayDir.length
          ? diskDir.slice(0, diskDir.length - displayDir.length).replace(/\/+$/, '')
          : fallbackWrapper;
      const folderNode = getOrCreateFolder(parts, inferredWrapper);
      folderNode.directStandaloneSubtitles.push(sub);
    }
  }

  const computeStats = (
    node: MediaFolderTreeNode
  ): { tracks: number; attachments: number; standaloneSubs: number; ko: number; translatable: number } => {
    node.children.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    let trTotal = node.directTracks.length;
    let attTotal = node.directAttachments.length;
    let subTotal = node.directStandaloneSubtitles.length;
    let ko = node.directTracks.filter(isTrackKoreanSubtitle).length;
    let translatable = node.directTracks.filter(isTrackTranslatableSubtitle).length;
    for (const child of node.children) {
      const st = computeStats(child);
      trTotal += st.tracks;
      attTotal += st.attachments;
      subTotal += st.standaloneSubs;
      ko += st.ko;
      translatable += st.translatable;
    }
    node.totalTrackCount = trTotal;
    node.totalAttachmentCount = attTotal;
    node.totalStandaloneSubtitleCount = subTotal;
    node.totalEntryCount = trTotal + attTotal + subTotal;
    node.koTrackCount = ko;
    node.translatableTrackCount = translatable;
    return { tracks: trTotal, attachments: attTotal, standaloneSubs: subTotal, ko, translatable };
  };

  topChildren.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  for (const child of topChildren) {
    computeStats(child);
  }

  return {
    hasSubfolders: topChildren.length > 0,
    rootTracks,
    rootAttachments,
    rootStandaloneSubtitles,
    children: topChildren,
    allFolderKeys,
  };
}

const MEDIA_GRID_PAGE_SIZE = 24;

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<ModuleTab>('library');
  const [platform, setPlatform] = useState<'android' | 'web'>('android');

  // Vault State
  const [items, setItems] = useState<RonaMediaVaultItem[]>([]);
  const [vaultPath, setVaultPath] = useState('rona_vault/media');
  const [legacyVaultPath, setLegacyVaultPath] = useState<string | undefined>(undefined);
  const [zipCharset, setZipCharset] = useState('auto');
  const [searchQuery, setSearchQuery] = useState('');
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>('all');
  const [visibleMediaCount, setVisibleMediaCount] = useState(MEDIA_GRID_PAGE_SIZE);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const [expandedItemId, setExpandedItemId] = useState<string | null>(null);
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  const [batchSubStatus, setBatchSubStatus] = useState<RonaMediaSubtitleBatchStatus | null>(null);
  const [batchRetranslateMode, setBatchRetranslateMode] = useState(false);
  const lastBatchCompletedRef = useRef<number>(0);

  // Playlists & Settings & Subtitle Engine State
  const [playlists, setPlaylists] = useState<RonaMediaPlaylist[]>([]);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string>('');
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [settings, setSettings] = useState<RonaMediaSettings>(DEFAULT_SETTINGS);
  const [subStatus, setSubStatus] = useState<RonaMediaSubtitleEngineStatus | null>(null);
  const [playbackState, setPlaybackState] = useState<RonaMediaPlaybackState>({
    active: false,
    backgroundServiceRunning: false,
  });

  // Async & Dialog State
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ tone: 'info' | 'error' | 'success'; text: string } | null>(null);
  const [asrProgress, setAsrProgress] = useState<{
    phase: string;
    percent: number;
    downloadedMB?: number;
    totalMB?: number;
  } | null>(null);
  const asrAbortRef = useRef<AbortController | null>(null);

  // Native <dialog> Modals (Modern Web Guidance compliant)
  const [pendingZipCleanup, setPendingZipCleanup] = useState<RonaMediaImportZipResult | null>(null);
  const zipCleanupDialogRef = useRef<HTMLDialogElement | null>(null);

  const [playlistPickerTarget, setPlaylistPickerTarget] = useState<{
    item: RonaMediaVaultItem;
    track: RonaMediaTrackEntry;
  } | null>(null);
  const playlistPickerDialogRef = useRef<HTMLDialogElement | null>(null);

  const [streamInfoModal, setStreamInfoModal] = useState<{
    title: string;
    url: string;
    webViewUrl: string;
    mimeType: string;
    sizeBytes: number;
  } | null>(null);
  const streamInfoDialogRef = useRef<HTMLDialogElement | null>(null);

  const [sceneSearchTarget, setSceneSearchTarget] = useState<RonaMediaVaultItem | null>(null);
  const [sceneQuery, setSceneQuery] = useState('');
  const [sceneBusy, setSceneBusy] = useState(false);
  const [sceneHits, setSceneHits] = useState<RonaMediaSceneHit[]>([]);
  const [sceneHint, setSceneHint] = useState('');
  const sceneSearchDialogRef = useRef<HTMLDialogElement | null>(null);

  // In-App Image Viewer State (same-folder gallery + pinch zoom)
  const [imageViewer, setImageViewer] = useState<{
    itemId: string;
    images: RonaMediaAttachmentEntry[];
    index: number;
    url: string;
    fallbackUrl: string;
    loading: boolean;
    error: string;
  } | null>(null);
  const [imageZoom, setImageZoom] = useState(1);
  const [imagePan, setImagePan] = useState({ x: 0, y: 0 });
  const imageStreamCacheRef = useRef<Map<string, { url: string; webViewUrl: string }>>(new Map());
  const imageTouchRef = useRef<{
    mode: 'none' | 'pan' | 'pinch';
    startDist: number;
    startZoom: number;
    startX: number;
    startY: number;
    startPanX: number;
    startPanY: number;
    lastTapAt: number;
  }>({
    mode: 'none',
    startDist: 0,
    startZoom: 1,
    startX: 0,
    startY: 0,
    startPanX: 0,
    startPanY: 0,
    lastTapAt: 0,
  });
  const imageViewerDialogRef = useRef<HTMLDialogElement | null>(null);

  // In-App Text Reader Modal State
  const [textReader, setTextReader] = useState<{
    itemId: string;
    relPath: string;
    fileName: string;
    charsetPref: string;
    loading: boolean;
    error: string;
    result: RonaMediaTextFileResult | null;
  } | null>(null);
  const [textFontSize, setTextFontSize] = useState<'sm' | 'md' | 'lg'>('md');
  const textReaderDialogRef = useRef<HTMLDialogElement | null>(null);

  // In-App PDF Page Viewer Modal State
  const [pdfViewer, setPdfViewer] = useState<{
    itemId: string;
    relPath: string;
    fileName: string;
    pageCount: number;
    pageIndex: number;
    pageDataUrl: string;
    loading: boolean;
    error: string;
  } | null>(null);
  const [pdfZoom, setPdfZoom] = useState(1);
  const pdfPageCacheRef = useRef<Map<string, string>>(new Map());
  const pdfTouchRef = useRef<{ startX: number; startDist: number; startZoom: number }>({
    startX: 0,
    startDist: 0,
    startZoom: 1,
  });
  const pdfViewerDialogRef = useRef<HTMLDialogElement | null>(null);

  // Nested ZIP extracting indicator
  const [extractingZipKey, setExtractingZipKey] = useState<string | null>(null);

  const tabHistoryRef = useRef<ModuleTab[]>(['library']);
  const switchTab = useCallback((next: ModuleTab) => {
    setActiveTab((prev) => {
      if (prev !== next) {
        const stack = tabHistoryRef.current;
        if (next === 'library') {
          tabHistoryRef.current = ['library'];
        } else if (stack[stack.length - 1] !== next) {
          tabHistoryRef.current = [...stack.slice(-6), next];
        }
      }
      return next;
    });
  }, []);

  const mediaBackStateRef = useRef({
    hasImageViewer: false,
    hasTextReader: false,
    hasPdfViewer: false,
    hasSceneSearch: false,
    hasStreamInfo: false,
    hasPlaylistPicker: false,
    hasZipCleanup: false,
    hasExpandedItem: false,
    activeTab: 'library' as ModuleTab,
  });
  mediaBackStateRef.current = {
    hasImageViewer: Boolean(imageViewer),
    hasTextReader: Boolean(textReader),
    hasPdfViewer: Boolean(pdfViewer),
    hasSceneSearch: Boolean(sceneSearchTarget),
    hasStreamInfo: Boolean(streamInfoModal),
    hasPlaylistPicker: Boolean(playlistPickerTarget),
    hasZipCleanup: Boolean(pendingZipCleanup),
    hasExpandedItem: Boolean(expandedItemId),
    activeTab,
  };

  useEffect(() => {
    const reg = window.rona?.navigation?.registerBackHandler;
    if (!reg) return;
    return reg(() => {
      const s = mediaBackStateRef.current;
      if (s.hasImageViewer) {
        setImageViewer(null);
        return true;
      }
      if (s.hasTextReader) {
        setTextReader(null);
        return true;
      }
      if (s.hasPdfViewer) {
        setPdfViewer(null);
        return true;
      }
      if (s.hasSceneSearch) {
        setSceneSearchTarget(null);
        return true;
      }
      if (s.hasStreamInfo) {
        setStreamInfoModal(null);
        return true;
      }
      if (s.hasPlaylistPicker) {
        setPlaylistPickerTarget(null);
        return true;
      }
      if (s.hasZipCleanup) {
        setPendingZipCleanup(null);
        return true;
      }
      if (s.activeTab === 'library' && s.hasExpandedItem) {
        setExpandedItemId(null);
        return true;
      }
      if (s.activeTab !== 'library') {
        const stack = tabHistoryRef.current;
        if (stack.length > 1) {
          const nextStack = stack.slice(0, -1);
          tabHistoryRef.current = nextStack;
          setActiveTab(nextStack[nextStack.length - 1] || 'library');
        } else {
          tabHistoryRef.current = ['library'];
          setActiveTab('library');
        }
        return true;
      }
      return false;
    });
  }, []);

  const toast = useCallback(
    (msg: string, tone: 'info' | 'success' | 'warning' | 'error' = 'info') => {
      setBanner({
        tone: tone === 'error' ? 'error' : tone === 'success' ? 'success' : 'info',
        text: msg,
      });
      void window.rona?.ui?.toast?.(msg, { tone }).catch(() => undefined);
    },
    []
  );

  const reloadAll = useCallback(async () => {
    if (!window.rona?.media) return;
    try {
      const [info, vaultRes, plRes, cfgRes, stRes, pbRes] = await Promise.all([
        window.rona.info.get().catch(() => null),
        window.rona.media.listVault(),
        window.rona.media.getPlaylists(),
        window.rona.media.getSettings(),
        window.rona.media.getSubtitleStatus(),
        window.rona.media.getPlaybackState(),
      ]);
      if (info?.platform) setPlatform(info.platform);
      setItems(vaultRes.items || []);
      if (vaultRes.vaultPath) setVaultPath(vaultRes.vaultPath);
      setLegacyVaultPath(vaultRes.legacyVaultPath);
      setPlaylists(plRes || []);
      if (plRes?.length && !selectedPlaylistId) {
        setSelectedPlaylistId(plRes[0].id);
      }
      setSettings({ ...DEFAULT_SETTINGS, ...(cfgRes || {}) });
      setSubStatus(stRes);
      setPlaybackState(pbRes);
    } catch (err) {
      setBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    }
  }, [selectedPlaylistId]);

  useEffect(() => {
    void reloadAll();
    void window.rona?.storage
      ?.get<Record<string, boolean>>(FOLDER_COLLAPSE_STORAGE_KEY)
      .then((saved) => {
        if (saved && typeof saved === 'object') setCollapsedFolders(saved);
      })
      .catch(() => undefined);
    void window.rona?.media
      ?.getSubtitleBatchStatus?.()
      .then((st) => {
        if (st && (st.active || st.totalTracks > 0)) {
          setBatchSubStatus(st);
          lastBatchCompletedRef.current = st.completedTracks || 0;
        }
      })
      .catch(() => undefined);
    const unsubTheme = window.rona?.ui?.onThemeChange?.(() => undefined);
    return () => {
      unsubTheme?.();
    };
  }, [reloadAll]);

  // Poll folder subtitle pre-translation batch status while running
  useEffect(() => {
    if (!batchSubStatus?.active) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const st = await window.rona?.media?.getSubtitleBatchStatus?.();
        if (cancelled || !st) return;
        setBatchSubStatus(st);
        const completed = st.completedTracks || 0;
        if (completed > lastBatchCompletedRef.current || !st.active) {
          lastBatchCompletedRef.current = completed;
          const vaultRes = await window.rona?.media?.listVault?.();
          if (!cancelled && vaultRes?.items) {
            setItems(vaultRes.items);
          }
        }
        if (!st.active) {
          if (st.error) {
            toast(st.error, 'error');
          } else if (st.cancelled) {
            toast(st.phase || '자막 사전 번역을 중단했습니다.', 'info');
          } else if (st.done) {
            toast(st.phase || '폴더 자막 사전 번역이 완료되었습니다.', 'success');
          }
        }
      } catch {
        // Ignore transient poll errors
      }
    };
    let timer: number | null = null;
    const stop = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };
    const start = () => {
      if (document.visibilityState === 'hidden') return;
      void poll();
      if (timer === null) {
        timer = window.setInterval(() => {
          void poll();
        }, 900);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') stop();
      else start();
    };
    start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      stop();
    };
  }, [batchSubStatus?.active, toast]);

  // Poll background playback mini-bar only when visible AND actively playing (zero idle polling)
  const isMediaPlaying = Boolean(playbackState?.playing);
  useEffect(() => {
    let timer: number | null = null;
    const pollPlayback = () => {
      if (document.visibilityState === 'hidden') return;
      void window.rona?.media
        ?.getPlaybackState()
        .then((st) => setPlaybackState(st))
        .catch(() => undefined);
    };
    const stop = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };
    const start = () => {
      if (document.visibilityState === 'hidden') return;
      pollPlayback();
      if (isMediaPlaying && timer === null) {
        timer = window.setInterval(pollPlayback, 2500);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') stop();
      else start();
    };
    start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      stop();
    };
  }, [isMediaPlaying]);

  // Native <dialog> open/close sync
  useEffect(() => {
    const d = zipCleanupDialogRef.current;
    if (!d) return;
    if (pendingZipCleanup) {
      if (!d.open) d.showModal();
    } else if (d.open) {
      d.close();
    }
  }, [pendingZipCleanup]);

  useEffect(() => {
    const d = playlistPickerDialogRef.current;
    if (!d) return;
    if (playlistPickerTarget) {
      if (!d.open) d.showModal();
    } else if (d.open) {
      d.close();
    }
  }, [playlistPickerTarget]);

  useEffect(() => {
    const d = streamInfoDialogRef.current;
    if (!d) return;
    if (streamInfoModal) {
      if (!d.open) d.showModal();
    } else if (d.open) {
      d.close();
    }
  }, [streamInfoModal]);

  useEffect(() => {
    const d = sceneSearchDialogRef.current;
    if (!d) return;
    if (sceneSearchTarget) {
      if (!d.open) d.showModal();
    } else if (d.open) {
      d.close();
    }
  }, [sceneSearchTarget]);

  useEffect(() => {
    const d = imageViewerDialogRef.current;
    if (!d) return;
    if (imageViewer) {
      if (!d.open) d.showModal();
    } else if (d.open) {
      d.close();
    }
  }, [imageViewer]);

  useEffect(() => {
    const d = textReaderDialogRef.current;
    if (!d) return;
    if (textReader) {
      if (!d.open) d.showModal();
    } else if (d.open) {
      d.close();
    }
  }, [textReader]);

  useEffect(() => {
    const d = pdfViewerDialogRef.current;
    if (!d) return;
    if (pdfViewer) {
      if (!d.open) d.showModal();
    } else if (d.open) {
      d.close();
    }
  }, [pdfViewer]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((it) => {
      const attTotal = it.attachmentCount ?? it.attachments?.length ?? 0;
      const standaloneTotal = it.standaloneSubtitleCount ?? it.standaloneSubtitles?.length ?? 0;
      if (mediaFilter === 'video' && it.videoCount <= 0) return false;
      if (mediaFilter === 'audio' && it.audioCount <= 0) return false;
      if (mediaFilter === 'docs' && attTotal <= 0 && standaloneTotal <= 0) return false;
      if (mediaFilter === 'kosrt' && !it.hasKoSrt && !it.hasExternalSubtitle) return false;
      if (!q) return true;
      if (it.title.toLowerCase().includes(q)) return true;
      if (
        it.tracks?.some(
          (t) =>
            t.fileName.toLowerCase().includes(q) ||
            t.relPath.toLowerCase().includes(q)
        )
      ) {
        return true;
      }
      if (
        it.attachments?.some(
          (a) =>
            a.fileName.toLowerCase().includes(q) ||
            a.relPath.toLowerCase().includes(q)
        )
      ) {
        return true;
      }
      return Boolean(
        it.standaloneSubtitles?.some(
          (s) =>
            s.fileName.toLowerCase().includes(q) ||
            s.relPath.toLowerCase().includes(q)
        )
      );
    });
  }, [items, mediaFilter, searchQuery]);

  useEffect(() => {
    setVisibleMediaCount(MEDIA_GRID_PAGE_SIZE);
  }, [mediaFilter, searchQuery]);

  const visibleItems = useMemo(
    () => filteredItems.slice(0, visibleMediaCount),
    [filteredItems, visibleMediaCount]
  );
  const hasMoreMediaItems = visibleItems.length < filteredItems.length;

  useEffect(() => {
    if (activeTab !== 'library' || !hasMoreMediaItems) return;
    const target = loadMoreSentinelRef.current;
    if (!target || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleMediaCount((prev) =>
            Math.min(filteredItems.length, prev + MEDIA_GRID_PAGE_SIZE)
          );
        }
      },
      { rootMargin: '320px 0px' }
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [activeTab, hasMoreMediaItems, filteredItems.length]);

  const activePlaylist = useMemo(
    () => playlists.find((p) => p.id === selectedPlaylistId) || playlists[0] || null,
    [playlists, selectedPlaylistId]
  );

  // ==================== Vault Actions ====================

  const handleImportZip = async () => {
    setBusyLabel('ZIP 압축을 풀고 파일명을 정리하는 중…');
    setBanner(null);
    try {
      const res = await window.rona.media.importZip({ charset: zipCharset });
      if (!res) return;
      const vaultRes = await window.rona.media.listVault();
      setItems(vaultRes.items || []);
      const mediaTotal = res.mediaCount ?? res.item.trackCount ?? res.extractedCount;
      const subTotal = res.subtitleCount ?? res.item.subtitleCount ?? 0;
      const summaryLabel =
        subTotal > 0
          ? `미디어 ${mediaTotal}개 · 자막 ${subTotal}개`
          : `${res.extractedCount}개 파일`;
      if (res.recommendDeleteSourceZip) {
        setPendingZipCleanup(res);
        toast(`"${res.item.title}" ${summaryLabel} 가져오기 완료`, 'success');
      } else {
        toast(`"${res.item.title}" ${summaryLabel} 가져오기 완료`, 'success');
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusyLabel(null);
    }
  };

  const handlePickFiles = async () => {
    setBusyLabel('미디어 파일을 보관함에 추가하는 중…');
    setBanner(null);
    try {
      const res = await window.rona.media.pickFiles({ multiple: true });
      if (!res) return;
      const vaultRes = await window.rona.media.listVault();
      setItems(vaultRes.items || []);
      toast(`"${res.item.title}" ${res.importedCount}개 파일 추가 완료`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusyLabel(null);
    }
  };

  const handleConfirmDeleteSourceZip = async () => {
    if (!pendingZipCleanup) return;
    try {
      const res = await window.rona.media.deleteSourceZip({
        sourceZipToken: pendingZipCleanup.sourceZipToken,
        sourceZipPath: pendingZipCleanup.sourceZipPath,
      });
      toast(res.message, res.deleted ? 'success' : 'warning');
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setPendingZipCleanup(null);
    }
  };

  const handleDeleteVaultItem = async (item: RonaMediaVaultItem) => {
    if (!window.confirm(`"${item.title}" 보관함 항목과 생성된 .ko.srt 자막을 삭제하시겠습니까?`)) {
      return;
    }
    try {
      await window.rona.media.deleteItem(item.id);
      setItems((prev) => prev.filter((x) => x.id !== item.id));
      toast(`"${item.title}" 항목을 삭제했습니다.`, 'info');
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleClearKoSrt = async (item: RonaMediaVaultItem, trackIndex?: number) => {
    try {
      const res = await window.rona.media.clearSubtitleCache({
        itemId: item.id,
        trackIndex,
      });
      const vaultRes = await window.rona.media.listVault();
      setItems(vaultRes.items || []);
      toast(`캐시된 .ko.srt 자막 ${res.deletedCount}개를 초기화했습니다.`, 'info');
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const toggleSubfolderAccordion = useCallback((itemId: string, folderKey: string) => {
    const compositeKey = `${itemId}::${folderKey}`;
    setCollapsedFolders((prev) => {
      const next = { ...prev, [compositeKey]: !prev[compositeKey] };
      void window.rona?.storage?.set(FOLDER_COLLAPSE_STORAGE_KEY, next).catch(() => undefined);
      return next;
    });
  }, []);

  const setAllSubfoldersCollapsed = useCallback(
    (itemId: string, folderKeys: string[], collapsed: boolean) => {
      setCollapsedFolders((prev) => {
        const next = { ...prev };
        for (const k of folderKeys) {
          next[`${itemId}::${k}`] = collapsed;
        }
        void window.rona?.storage?.set(FOLDER_COLLAPSE_STORAGE_KEY, next).catch(() => undefined);
        return next;
      });
    },
    []
  );

  const handleStartFolderBatchTranslate = async (
    item: RonaMediaVaultItem,
    folderPrefix = '',
    forceRetranslate = false
  ) => {
    if (!window.rona?.media?.startSubtitleBatchTranslate) {
      toast('현재 앱 버전에서는 폴더 자막 사전 번역을 지원하지 않습니다.', 'warning');
      return;
    }
    try {
      lastBatchCompletedRef.current = 0;
      const st = await window.rona.media.startSubtitleBatchTranslate({
        itemId: item.id,
        folderPrefix,
        forceRetranslate,
      });
      setBatchSubStatus(st);
      if (st.ok === false) {
        toast(st.message || '이미 자막 사전 번역이 진행 중입니다.', 'warning');
      } else if (!st.active) {
        toast(st.message || st.phase || '번역할 비한국어 자막이 없습니다.', 'info');
      } else {
        const scopeName = folderPrefix ? `${item.title} / ${folderPrefix}` : item.title;
        toast(`"${scopeName}" 자막 사전 번역 시작 · ${st.totalTracks}개 트랙`, 'info');
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleCancelFolderBatchTranslate = async () => {
    try {
      const st = await window.rona?.media?.cancelSubtitleBatchTranslate?.();
      if (st) setBatchSubStatus(st);
      toast('자막 사전 번역을 중단하는 중입니다. 완료된 트랙은 그대로 유지됩니다.', 'info');
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleShowRangeStreamInfo = async (item: RonaMediaVaultItem, trackIndex = 0) => {
    try {
      const info = await window.rona.media.getStreamUrl({
        itemId: item.id,
        trackIndex,
      });
      const track = item.tracks[trackIndex];
      setStreamInfoModal({
        title: track ? `${item.title} — ${track.fileName}` : item.title,
        url: info.url,
        webViewUrl: info.webViewUrl,
        mimeType: info.mimeType,
        sizeBytes: info.sizeBytes,
      });
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const trackHasExistingSrt = (
    tr?: { hasKoSrt?: boolean; hasExternalSubtitle?: boolean; matchedSubtitlePath?: string } | null
  ): boolean => {
    if (!tr) return false;
    if (tr.hasKoSrt) return true;
    return Boolean(tr.hasExternalSubtitle && hasSupportedSubtitleExt(tr.matchedSubtitlePath));
  };

  const itemHasExistingSrt = (item: RonaMediaVaultItem, trackIndex?: number): boolean => {
    if (typeof trackIndex === 'number' && trackIndex >= 0 && trackIndex < item.tracks.length) {
      return trackHasExistingSrt(item.tracks[trackIndex]);
    }
    if (item.hasKoSrt) return true;
    const targetTrack = item.tracks[item.resumeTrackIndex ?? 0] || item.tracks[0];
    return trackHasExistingSrt(targetTrack);
  };

  const handleOpenPlayer = async (opts: {
    itemId?: string;
    trackIndex?: number;
    playlistId?: string;
    startPositionMs?: number;
    backgroundPlay?: boolean;
    koSubtitle?: boolean;
  }) => {
    try {
      let effectiveKoSubtitle = opts.koSubtitle;
      if (effectiveKoSubtitle && opts.itemId) {
        const matchedItem = items.find((it) => it.id === opts.itemId);
        if (matchedItem && itemHasExistingSrt(matchedItem, opts.trackIndex)) {
          effectiveKoSubtitle = false;
        }
      }
      await window.rona.media.openPlayer({
        ...opts,
        koSubtitle: effectiveKoSubtitle,
      });
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleOpenSceneSearch = (item?: RonaMediaVaultItem) => {
    const target = item || items.find((it) => it.videoCount > 0) || items[0] || null;
    if (!target) {
      toast('장면을 찾을 영상이 보관함에 없습니다.', 'info');
      return;
    }
    setSceneSearchTarget(target);
    setSceneQuery('');
    setSceneHits([]);
    setSceneHint('');
  };

  const handleRunSceneSearch = async () => {
    if (!sceneSearchTarget) return;
    const q = sceneQuery.trim();
    if (!q) {
      setSceneHits([]);
      setSceneHint('찾고 싶은 장면이나 대사를 입력해 주세요.');
      return;
    }
    if (!window.rona?.media?.searchScenes) {
      setSceneHint('현재 앱 버전에서는 장면 찾기를 지원하지 않습니다.');
      return;
    }
    setSceneBusy(true);
    setSceneHint('');
    try {
      const res = await window.rona.media.searchScenes({
        itemId: sceneSearchTarget.id,
        trackIndex: 0,
        query: q,
        topK: 12,
      });
      const list = res.hits || [];
      setSceneHits(list);
      if (list.length === 0) {
        setSceneHint(res.message || '일치하는 장면을 찾지 못했습니다.');
      } else {
        setSceneHint(`장면 ${list.length}곳을 찾았습니다. 항목을 누르면 해당 구간으로 이동합니다.`);
      }
    } catch (err) {
      setSceneHits([]);
      setSceneHint(err instanceof Error ? err.message : '장면 찾기 중 문제가 발생했습니다.');
    } finally {
      setSceneBusy(false);
    }
  };

  const handleOpenExternalPlayer = async (itemId: string, trackIndex = 0, relPath?: string) => {
    try {
      await window.rona.media.openExternalPlayer({ itemId, trackIndex, relPath });
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  // ==================== In-App Attachment Viewers & Nested ZIP Extraction ====================

  const loadImageAtViewerIndex = useCallback(
    async (itemId: string, images: RonaMediaAttachmentEntry[], targetIndex: number) => {
      if (!images.length) return;
      const safeIdx = ((targetIndex % images.length) + images.length) % images.length;
      const target = images[safeIdx];
      const cacheKey = `${itemId}::${target.relPath}`;
      setImageZoom(1);
      setImagePan({ x: 0, y: 0 });
      const cached = imageStreamCacheRef.current.get(cacheKey);
      if (cached) {
        setImageViewer({
          itemId,
          images,
          index: safeIdx,
          url: cached.url,
          fallbackUrl: cached.webViewUrl,
          loading: false,
          error: '',
        });
        return;
      }
      setImageViewer({
        itemId,
        images,
        index: safeIdx,
        url: '',
        fallbackUrl: '',
        loading: true,
        error: '',
      });
      try {
        const info = await window.rona.media.getStreamUrl({
          itemId,
          relPath: target.relPath,
        });
        const wvAbs = info.webViewUrl.startsWith('/')
          ? `http://localhost${info.webViewUrl}`
          : info.webViewUrl;
        imageStreamCacheRef.current.set(cacheKey, { url: info.url, webViewUrl: wvAbs });
        setImageViewer((prev) =>
          prev && prev.itemId === itemId && prev.index === safeIdx
            ? { ...prev, url: info.url, fallbackUrl: wvAbs, loading: false, error: '' }
            : prev
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : '이미지를 불러오지 못했습니다.';
        setImageViewer((prev) =>
          prev && prev.itemId === itemId && prev.index === safeIdx
            ? { ...prev, loading: false, error: msg }
            : prev
        );
      }
    },
    []
  );

  const handleOpenImageAttachment = useCallback(
    (item: RonaMediaVaultItem, att: RonaMediaAttachmentEntry) => {
      const targetFolder = att.folderPath ?? extractDirFromRelPath(att.relPath);
      const sameFolderImages = (item.attachments || []).filter(
        (a) => a.kind === 'image' && (a.folderPath ?? extractDirFromRelPath(a.relPath)) === targetFolder
      );
      const gallery = sameFolderImages.length > 0 ? sameFolderImages : [att];
      const idx = Math.max(
        0,
        gallery.findIndex((a) => a.relPath === att.relPath)
      );
      void loadImageAtViewerIndex(item.id, gallery, idx);
    },
    [loadImageAtViewerIndex]
  );

  const loadTextAttachment = useCallback(
    async (itemId: string, relPath: string, fileName: string, charsetPref = 'auto') => {
      if (!window.rona?.media?.readTextFile) {
        toast('현재 앱 버전에서는 앱 내 텍스트 리더를 지원하지 않습니다.', 'warning');
        return;
      }
      setTextReader({
        itemId,
        relPath,
        fileName,
        charsetPref,
        loading: true,
        error: '',
        result: null,
      });
      try {
        const res = await window.rona.media.readTextFile({
          itemId,
          relPath,
          charset: charsetPref,
          maxBytes: 512 * 1024,
        });
        setTextReader((prev) =>
          prev && prev.itemId === itemId && prev.relPath === relPath
            ? { ...prev, loading: false, error: '', result: res }
            : prev
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : '문서를 불러오지 못했습니다.';
        setTextReader((prev) =>
          prev && prev.itemId === itemId && prev.relPath === relPath
            ? { ...prev, loading: false, error: msg }
            : prev
        );
      }
    },
    [toast]
  );

  const renderPdfPageAt = useCallback(
    async (itemId: string, relPath: string, pageIndex: number, pageCount: number) => {
      if (!window.rona?.media?.renderPdfPage) return;
      const safePage = Math.max(0, Math.min(Math.max(0, pageCount - 1), pageIndex));
      const cacheKey = `${itemId}::${relPath}::${safePage}`;
      setPdfZoom(1);
      const cached = pdfPageCacheRef.current.get(cacheKey);
      if (cached) {
        setPdfViewer((prev) =>
          prev && prev.itemId === itemId && prev.relPath === relPath
            ? { ...prev, pageIndex: safePage, pageDataUrl: cached, loading: false, error: '' }
            : prev
        );
        return;
      }
      setPdfViewer((prev) =>
        prev && prev.itemId === itemId && prev.relPath === relPath
          ? { ...prev, pageIndex: safePage, loading: true, error: '' }
          : prev
      );
      try {
        const rendered = await window.rona.media.renderPdfPage({
          itemId,
          relPath,
          pageIndex: safePage,
          maxWidth: 1440,
        });
        if (pdfPageCacheRef.current.size > 8) {
          const oldest = pdfPageCacheRef.current.keys().next().value;
          if (oldest) pdfPageCacheRef.current.delete(oldest);
        }
        pdfPageCacheRef.current.set(cacheKey, rendered.dataUrl);
        setPdfViewer((prev) =>
          prev && prev.itemId === itemId && prev.relPath === relPath
            ? {
                ...prev,
                pageIndex: rendered.pageIndex,
                pageCount: rendered.pageCount,
                pageDataUrl: rendered.dataUrl,
                loading: false,
                error: '',
              }
            : prev
        );
        // Prefetch next page quietly
        if (safePage + 1 < rendered.pageCount) {
          const nextKey = `${itemId}::${relPath}::${safePage + 1}`;
          if (!pdfPageCacheRef.current.has(nextKey)) {
            void window.rona.media
              .renderPdfPage({
                itemId,
                relPath,
                pageIndex: safePage + 1,
                maxWidth: 1440,
              })
              .then((nextRes) => {
                if (pdfPageCacheRef.current.size > 8) {
                  const oldest = pdfPageCacheRef.current.keys().next().value;
                  if (oldest) pdfPageCacheRef.current.delete(oldest);
                }
                pdfPageCacheRef.current.set(nextKey, nextRes.dataUrl);
              })
              .catch(() => undefined);
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'PDF 페이지를 불러오지 못했습니다.';
        setPdfViewer((prev) =>
          prev && prev.itemId === itemId && prev.relPath === relPath
            ? { ...prev, loading: false, error: msg }
            : prev
        );
      }
    },
    []
  );

  const handleOpenPdfAttachment = useCallback(
    async (item: RonaMediaVaultItem, att: RonaMediaAttachmentEntry) => {
      if (!window.rona?.media?.getPdfInfo || !window.rona?.media?.renderPdfPage) {
        void handleOpenExternalPlayer(item.id, 0, att.relPath);
        return;
      }
      setPdfZoom(1);
      setPdfViewer({
        itemId: item.id,
        relPath: att.relPath,
        fileName: att.fileName,
        pageCount: 0,
        pageIndex: 0,
        pageDataUrl: '',
        loading: true,
        error: '',
      });
      try {
        const info = await window.rona.media.getPdfInfo({
          itemId: item.id,
          relPath: att.relPath,
        });
        if (!info.pageCount || info.pageCount <= 0) {
          setPdfViewer((prev) =>
            prev ? { ...prev, loading: false, error: '표시할 페이지가 없습니다.' } : prev
          );
          return;
        }
        setPdfViewer((prev) =>
          prev && prev.itemId === item.id && prev.relPath === att.relPath
            ? { ...prev, pageCount: info.pageCount }
            : prev
        );
        await renderPdfPageAt(item.id, att.relPath, 0, info.pageCount);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'PDF 문서를 열지 못했습니다.';
        setPdfViewer((prev) =>
          prev && prev.itemId === item.id && prev.relPath === att.relPath
            ? { ...prev, loading: false, error: msg }
            : prev
        );
      }
    },
    [renderPdfPageAt]
  );

  const handleExtractNestedZip = useCallback(
    async (item: RonaMediaVaultItem, att: RonaMediaAttachmentEntry) => {
      if (!window.rona?.media?.extractNestedZip) {
        toast('현재 앱 버전에서는 중첩 압축 해제를 지원하지 않습니다.', 'warning');
        return;
      }
      const key = `${item.id}::${att.relPath}`;
      setExtractingZipKey(key);
      setBusyLabel(`"${att.fileName}" 압축을 해제하는 중…`);
      try {
        const res = await window.rona.media.extractNestedZip({
          itemId: item.id,
          relPath: att.relPath,
          charset: zipCharset,
        });
        const vaultRes = await window.rona.media.listVault();
        setItems(vaultRes.items || []);
        setExpandedItemId(item.id);
        toast(
          `"${att.fileName}"에서 ${res.extractedCount}개 파일을 압축 해제했습니다.`,
          'success'
        );
      } catch (err) {
        toast(err instanceof Error ? err.message : String(err), 'error');
      } finally {
        setExtractingZipKey(null);
        setBusyLabel(null);
      }
    },
    [toast, zipCharset]
  );

  const handleOpenAttachment = useCallback(
    (item: RonaMediaVaultItem, att: RonaMediaAttachmentEntry) => {
      if (att.kind === 'image') {
        handleOpenImageAttachment(item, att);
      } else if (att.kind === 'text') {
        void loadTextAttachment(item.id, att.relPath, att.fileName, 'auto');
      } else if (att.kind === 'pdf') {
        void handleOpenPdfAttachment(item, att);
      } else if (att.kind === 'archive') {
        void handleExtractNestedZip(item, att);
      } else {
        void handleOpenExternalPlayer(item.id, 0, att.relPath);
      }
    },
    [
      handleExtractNestedZip,
      handleOpenImageAttachment,
      handleOpenPdfAttachment,
      loadTextAttachment,
    ]
  );

  const handleResumeMiniBarPlayer = async () => {
    try {
      await window.rona.media.openPlayer({});
    } catch (err) {
      if (playbackState.itemId) {
        await handleOpenPlayer({
          itemId: playbackState.itemId,
          trackIndex: playbackState.trackIndex,
        });
      } else {
        toast(err instanceof Error ? err.message : String(err), 'error');
      }
    }
  };

  // ==================== Playlist Actions ====================

  const persistPlaylists = async (next: RonaMediaPlaylist[]) => {
    setPlaylists(next);
    const saved = await window.rona.media.savePlaylists(next);
    setPlaylists(saved);
  };

  const handleCreatePlaylist = async () => {
    const trimmed = newPlaylistName.trim();
    if (!trimmed) return;
    const now = Date.now();
    const created: RonaMediaPlaylist = {
      id: `pl_${now}`,
      name: trimmed,
      backgroundAudioDefault: true,
      items: [],
      createdAt: now,
      updatedAt: now,
    };
    const next = [created, ...playlists];
    await persistPlaylists(next);
    setSelectedPlaylistId(created.id);
    setNewPlaylistName('');
    toast(`"${trimmed}" 재생목록을 생성했습니다.`, 'success');
  };

  const handleAddTrackToPlaylist = async (
    playlistId: string,
    item: RonaMediaVaultItem,
    track: RonaMediaTrackEntry
  ) => {
    const ref: RonaMediaPlaylistItemRef = {
      itemId: item.id,
      trackIndex: track.index,
      title: item.trackCount > 1 ? `${item.title} - ${track.fileName}` : item.title,
      relPath: track.relPath,
      mediaKind: track.mediaKind,
      durationSec: track.durationSec,
    };
    const next = playlists.map((pl) =>
      pl.id === playlistId
        ? { ...pl, items: [...pl.items, ref], updatedAt: Date.now() }
        : pl
    );
    await persistPlaylists(next);
    setPlaylistPickerTarget(null);
    toast('재생목록에 트랙을 추가했습니다.', 'success');
  };

  const handleAddAllTracksToNewOrActivePlaylist = async (item: RonaMediaVaultItem) => {
    const refs: RonaMediaPlaylistItemRef[] = item.tracks.map((t) => ({
      itemId: item.id,
      trackIndex: t.index,
      title: item.trackCount > 1 ? `${item.title} - ${t.fileName}` : item.title,
      relPath: t.relPath,
      mediaKind: t.mediaKind,
      durationSec: t.durationSec,
    }));
    const now = Date.now();
    if (activePlaylist) {
      const next = playlists.map((pl) =>
        pl.id === activePlaylist.id
          ? { ...pl, items: [...pl.items, ...refs], updatedAt: now }
          : pl
      );
      await persistPlaylists(next);
      toast(`"${activePlaylist.name}" 재생목록에 ${refs.length}개 트랙을 담았습니다.`, 'success');
    } else {
      const created: RonaMediaPlaylist = {
        id: `pl_${now}`,
        name: item.title,
        backgroundAudioDefault: item.mediaKind === 'audio',
        items: refs,
        createdAt: now,
        updatedAt: now,
      };
      await persistPlaylists([created, ...playlists]);
      setSelectedPlaylistId(created.id);
      toast(`"${created.name}" 새 재생목록을 만들었습니다.`, 'success');
    }
  };

  const handleMovePlaylistTrack = async (plId: string, idx: number, dir: -1 | 1) => {
    const pl = playlists.find((p) => p.id === plId);
    if (!pl) return;
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= pl.items.length) return;
    const copy = [...pl.items];
    const [moved] = copy.splice(idx, 1);
    copy.splice(targetIdx, 0, moved);
    await persistPlaylists(
      playlists.map((p) => (p.id === plId ? { ...p, items: copy, updatedAt: Date.now() } : p))
    );
  };

  const handleRemovePlaylistTrack = async (plId: string, idx: number) => {
    await persistPlaylists(
      playlists.map((p) =>
        p.id === plId
          ? { ...p, items: p.items.filter((_, i) => i !== idx), updatedAt: Date.now() }
          : p
      )
    );
  };

  const handleDeletePlaylist = async (pl: RonaMediaPlaylist) => {
    if (!window.confirm(`"${pl.name}" 재생목록을 삭제하시겠습니까? 보관함 원본 파일은 유지됩니다.`)) {
      return;
    }
    const next = playlists.filter((p) => p.id !== pl.id);
    await persistPlaylists(next);
    setSelectedPlaylistId(next[0]?.id || '');
  };

  // ==================== Settings & ASR Download Actions ====================

  const updateSettings = async (patch: Partial<RonaMediaSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    try {
      const saved = await window.rona.media.saveSettings(patch);
      setSettings((prev) => ({ ...prev, ...saved }));
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleDownloadAsrModel = async () => {
    const controller = new AbortController();
    asrAbortRef.current = controller;
    setAsrProgress({ phase: '다운로드 준비 중…', percent: 0 });
    try {
      const st = await window.rona.media.downloadAsrModel({
        signal: controller.signal,
        onProgress: (prog) => setAsrProgress(prog),
      });
      setSubStatus(st);
      toast('SenseVoice-small 온디바이스 음성인식 모델 다운로드 완료!', 'success');
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        toast('SenseVoice-small 다운로드가 취소되었습니다.', 'info');
      } else {
        toast(err instanceof Error ? err.message : String(err), 'error');
      }
    } finally {
      asrAbortRef.current = null;
      setAsrProgress(null);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col bg-[var(--kora-bg)] text-[var(--kora-text)]">
      {/* Top Module Navigation Header */}
      <header className="sticky top-0 z-20 border-b border-[var(--kora-border)] bg-[var(--kora-header)] px-4 py-2.5 backdrop-blur-md">
        <div className="mx-auto flex min-h-10 max-w-6xl flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-2.5">
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px]"
              style={{
                backgroundColor: 'color-mix(in srgb, #E11D48 13%, transparent)',
                border: '1px solid color-mix(in srgb, #E11D48 24%, transparent)',
                color: '#E11D48',
              }}
            >
              <Film className="h-4 w-4" strokeWidth={1.75} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <h1 className="truncate text-sm font-semibold tracking-tight text-[var(--kora-text)]">
                  RONA 미디어 플레이어
                </h1>
                <span className="shrink-0 rounded-lg bg-[var(--kora-accent-soft)] px-2 py-0.5 font-mono text-[10.5px] font-medium tabular-nums text-[var(--kora-accent-text)]">
                  v{moduleManifest.version}
                </span>
                {settings.koSubtitleEnabled && (
                  <span className="shrink-0 rounded-lg bg-emerald-500/14 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700 dark:text-emerald-300">
                    한글 자막 ON
                  </span>
                )}
              </div>
              <p className="truncate text-[11px] text-[var(--kora-text-muted)]">
                오프라인 보관함 · 실시간 한글 자막
              </p>
            </div>
          </div>

          <nav className="kora-segmented-track grid w-full grid-cols-3 gap-1 rounded-xl p-1 sm:inline-grid sm:w-auto sm:grid-cols-3">
            <button
              type="button"
              onClick={() => switchTab('library')}
              className={`inline-flex h-8 w-full min-w-0 items-center justify-center gap-1 whitespace-nowrap rounded-[8px] px-1.5 sm:px-2.5 text-xs transition-colors ${
                activeTab === 'library'
                  ? 'kora-segmented-thumb text-[var(--kora-text)] font-semibold'
                  : 'text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)] font-medium'
              }`}
            >
              <Film className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span className="truncate">보관함</span>
              <span className="shrink-0 font-mono text-[10px] opacity-75 tabular-nums">
                {items.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => switchTab('playlists')}
              className={`inline-flex h-8 w-full min-w-0 items-center justify-center gap-1 whitespace-nowrap rounded-[8px] px-1.5 sm:px-2.5 text-xs transition-colors ${
                activeTab === 'playlists'
                  ? 'kora-segmented-thumb text-[var(--kora-text)] font-semibold'
                  : 'text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)] font-medium'
              }`}
            >
              <ListMusic className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span className="truncate">재생목록</span>
              <span className="shrink-0 font-mono text-[10px] opacity-75 tabular-nums">
                {playlists.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                switchTab('settings');
                void window.rona.media
                  .getSubtitleStatus()
                  .then((st) => setSubStatus(st))
                  .catch(() => undefined);
              }}
              className={`inline-flex h-8 w-full min-w-0 items-center justify-center gap-1 whitespace-nowrap rounded-[8px] px-1.5 sm:px-2.5 text-xs transition-colors ${
                activeTab === 'settings'
                  ? 'kora-segmented-thumb text-[var(--kora-text)] font-semibold'
                  : 'text-[var(--kora-text-secondary)] hover:text-[var(--kora-text)] font-medium'
              }`}
            >
              <Sliders className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span className="truncate">자막 · 설정</span>
            </button>
          </nav>
        </div>
      </header>

      {/* Status / Busy Banner */}
      {(busyLabel || banner) && (
        <div className="mx-auto mt-3 w-full max-w-6xl px-4">
          {busyLabel && (
            <div className="flex items-center gap-2.5 rounded-xl border border-sky-500/30 bg-sky-500/10 px-3.5 py-2.5 text-xs font-medium text-sky-600 dark:text-sky-300">
              <RefreshCw className="h-4 w-4 animate-spin" />
              <span>{busyLabel}</span>
            </div>
          )}
          {!busyLabel && banner && (
            <div
              className={`flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                banner.tone === 'error'
                  ? 'border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-300'
                  : banner.tone === 'success'
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-zinc-300 bg-white text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300'
              }`}
            >
              <span className="min-w-0 flex-1 break-words">{banner.text}</span>
              <button
                type="button"
                onClick={() => setBanner(null)}
                aria-label="알림 닫기"
                className="shrink-0 rounded p-0.5 opacity-70 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Folder Subtitle Pre-Translation Batch Progress Bar */}
      {batchSubStatus && (batchSubStatus.active || batchSubStatus.totalTracks > 0) && (
        <div className="mx-auto mt-3 w-full max-w-6xl px-4">
          <div className="rounded-2xl border border-sky-500/35 bg-sky-500/10 p-3.5 text-xs dark:border-sky-500/30 dark:bg-sky-950/35">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <Languages className="h-4 w-4 shrink-0 text-sky-500" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 font-semibold text-sky-700 dark:text-sky-200">
                    <span className="truncate">
                      {batchSubStatus.phase || '폴더 자막 사전 번역'}
                    </span>
                    <span className="shrink-0 rounded-md bg-sky-500/20 px-1.5 py-0.5 font-mono text-[10px] tabular-nums">
                      완료 {batchSubStatus.completedTracks} / {batchSubStatus.totalTracks}
                    </span>
                    {batchSubStatus.skippedAlreadyKorean > 0 && (
                      <span className="shrink-0 rounded-md bg-zinc-500/15 px-1.5 py-0.5 text-[10px] text-zinc-600 dark:text-zinc-300">
                        한글 건너뜀 {batchSubStatus.skippedAlreadyKorean}
                      </span>
                    )}
                    {batchSubStatus.failedTracks > 0 && (
                      <span className="shrink-0 rounded-md bg-rose-500/20 px-1.5 py-0.5 text-[10px] text-rose-500">
                        실패 {batchSubStatus.failedTracks}
                      </span>
                    )}
                  </div>
                  {batchSubStatus.active && batchSubStatus.currentFileName && (
                    <p className="mt-0.5 truncate font-mono text-[11px] text-zinc-600 dark:text-zinc-300">
                      {batchSubStatus.currentRelPath || batchSubStatus.currentFileName}
                      {batchSubStatus.currentTrackTotalCues > 0
                        ? ` · ${batchSubStatus.currentTrackDoneCues}/${batchSubStatus.currentTrackTotalCues}줄`
                        : ''}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="font-mono text-xs font-bold text-sky-600 tabular-nums dark:text-sky-300">
                  {batchSubStatus.percent}%
                </span>
                {batchSubStatus.active ? (
                  <button
                    type="button"
                    onClick={() => void handleCancelFolderBatchTranslate()}
                    className="inline-flex h-8 items-center gap-1 rounded-xl bg-rose-600 px-2.5 text-[11px] font-semibold text-white hover:bg-rose-500"
                  >
                    <Square className="h-3 w-3 fill-current" />
                    <span>번역 중단</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setBatchSubStatus(null)}
                    aria-label="진행 표시 닫기"
                    className="rounded-lg p-1 text-zinc-500 hover:bg-zinc-500/15"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-sky-500/20">
              <div
                className="h-full bg-sky-500 transition-[width] duration-300"
                style={{ width: `${Math.max(batchSubStatus.active ? 3 : 0, Math.min(100, batchSubStatus.percent))}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-4 pb-24">
        {activeTab === 'library' && (
          <div className="flex flex-col gap-4">
            {/* Import & Filter Toolbar */}
            <section className="kora-surface flex flex-col gap-3 rounded-[22px] p-4">
              <div className="flex flex-col gap-3">
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex min-w-0 items-center gap-2 text-xs text-[var(--kora-text-secondary)]">
                    <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-500" strokeWidth={1.75} />
                    <span className="shrink-0 font-medium">보관 경로</span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(vaultPath);
                        toast('보관 경로를 복사했습니다.', 'success');
                      }}
                      title={`${vaultPath} · 탭하여 복사`}
                      className="kora-glass-tile min-w-0 flex-1 truncate rounded-lg px-2.5 py-1 text-left font-mono text-[11px] text-[var(--kora-text-secondary)] transition-colors hover:border-[var(--kora-border-strong)]"
                    >
                      {vaultPath}
                    </button>
                  </div>
                  <p className="pl-6 text-[11px] text-[var(--kora-text-muted)]">
                    {legacyVaultPath
                      ? '앱 전용 폴더 · 기존 보관함 연동 활성 · 경로를 탭하면 복사됩니다'
                      : '앱 전용 폴더 · 갤러리 미표시 · 경로를 탭하면 복사됩니다'}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <select
                    value={zipCharset}
                    onChange={(e) => setZipCharset(e.target.value)}
                    aria-label="ZIP 파일명 인코딩"
                    className="kora-input h-10 w-full min-w-0 truncate rounded-xl px-3 text-xs font-medium"
                  >
                    {ZIP_CHARSETS.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    disabled={Boolean(busyLabel)}
                    onClick={() => void handleImportZip()}
                    className="kora-btn-primary inline-flex h-10 w-full min-w-0 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold disabled:opacity-50"
                  >
                    <FileArchive className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                    <span className="truncate">ZIP 가져오기</span>
                  </button>

                  <button
                    type="button"
                    disabled={Boolean(busyLabel)}
                    onClick={() => void handlePickFiles()}
                    className="kora-btn-glass inline-flex h-10 w-full min-w-0 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-medium disabled:opacity-50"
                  >
                    <FolderOpen className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                    <span className="truncate">파일 추가</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void reloadAll()}
                    aria-label="보관함 새로고침"
                    className="kora-btn-glass inline-flex h-10 w-full min-w-0 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-medium"
                  >
                    <RefreshCw className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                    <span className="truncate">새로고침</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-col gap-2.5 border-t border-zinc-100 pt-3 dark:border-zinc-800/80 md:flex-row md:items-center md:justify-between">
                <div className="flex items-center gap-1.5 overflow-x-auto md:shrink-0">
                  {(
                    [
                      ['all', '전체'],
                      ['video', '영상'],
                      ['audio', '오디오'],
                      ['docs', '이미지·문서'],
                      ['kosrt', '한국어 자막'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setMediaFilter(key)}
                      className={`inline-flex h-8 shrink-0 items-center justify-center whitespace-nowrap rounded-lg px-2.5 text-xs font-semibold transition ${
                        mediaFilter === key
                          ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                          : 'text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex w-full min-w-0 items-center gap-2 md:max-w-sm md:flex-1">
                  <div className="relative min-w-0 flex-1">
                    <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="제목 또는 파일명 검색…"
                      className="h-9 w-full min-w-0 rounded-xl border border-zinc-200 bg-zinc-50 pr-3 pl-8 text-xs focus:border-rose-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => handleOpenSceneSearch()}
                    className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-rose-500/15 px-3 text-xs font-semibold text-rose-600 transition hover:bg-rose-500/25 dark:text-rose-300"
                  >
                    <Sparkles className="h-3.5 w-3.5 shrink-0" />
                    <span>장면 찾기</span>
                  </button>
                </div>
              </div>
            </section>

            {/* Media Card Grid */}
            {filteredItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-300 bg-white/50 py-16 text-center dark:border-zinc-800 dark:bg-[#121621]/50">
                <Film className="h-11 w-11 text-zinc-400" />
                <h2 className="mt-3 text-sm font-bold">보관된 미디어가 없습니다</h2>
                <p className="mt-1 max-w-md px-4 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                  {platform === 'web'
                    ? 'Android 앱에서 ZIP 가져오기로 영상이나 보이스팩을 추가하면 깨진 파일명을 정리해 보관함에 저장합니다.'
                    : 'ZIP 가져오기 또는 파일 추가 버튼으로 영상과 보이스팩을 등록해 보세요.'}
                </p>
              </div>
            ) : (
              <div className="space-y-4">
              <div className="media-card-grid">
                {visibleItems.map((item) => {
                  const isExpanded = expandedItemId === item.id;
                  const folderTree = buildMediaFolderTree(item, mediaFilter);
                  const attachmentCount = item.attachmentCount ?? item.attachments?.length ?? 0;
                  const standaloneSubCount = item.standaloneSubtitles?.length ?? 0;
                  const imageCount = item.imageCount ?? 0;
                  const docCount = item.documentCount ?? 0;
                  const archiveCount = item.archiveCount ?? 0;
                  const translatableCount =
                    item.translatableTrackCount ??
                    item.tracks.filter(isTrackTranslatableSubtitle).length;
                  const koSubCount =
                    item.koSubtitleTrackCount ??
                    item.tracks.filter(isTrackKoreanSubtitle).length;
                  const isItemBatchActive =
                    Boolean(batchSubStatus?.active && batchSubStatus.itemId === item.id);
                  const resumePct =
                    item.resumePositionMs && item.durationSec > 0
                      ? Math.min(100, Math.round((item.resumePositionMs / (item.durationSec * 1000)) * 100))
                      : 0;

                  const renderAttachmentRow = (att: RonaMediaAttachmentEntry) => {
                    const isExtracting = extractingZipKey === `${item.id}::${att.relPath}`;
                    const extLabel = (att.ext || 'FILE').toUpperCase();
                    return (
                      <div
                        key={`att-${att.relPath}`}
                        className="flex min-h-8 items-center justify-between gap-2 rounded-lg px-2 py-1 text-xs hover:bg-zinc-200/60 dark:hover:bg-zinc-800"
                      >
                        <button
                          type="button"
                          disabled={isExtracting}
                          onClick={() => handleOpenAttachment(item, att)}
                          title={att.relPath}
                          className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-medium disabled:opacity-50"
                        >
                          {att.kind === 'image' ? (
                            <ImageIcon className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                          ) : att.kind === 'text' ? (
                            <FileText className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                          ) : att.kind === 'pdf' ? (
                            <BookOpen className="h-3.5 w-3.5 shrink-0 text-rose-500" />
                          ) : att.kind === 'archive' ? (
                            <FileArchive className="h-3.5 w-3.5 shrink-0 text-sky-500" />
                          ) : (
                            <File className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                          )}
                          <span className="min-w-0 truncate">{att.fileName}</span>
                        </button>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <span className="inline-flex h-5 items-center rounded bg-zinc-500/15 px-1.5 font-mono text-[9.5px] font-bold text-zinc-600 dark:text-zinc-300">
                            {extLabel}
                          </span>
                          <span className="font-mono text-[10.5px] text-zinc-400 tabular-nums">
                            {formatBytes(att.sizeBytes)}
                          </span>
                          {att.kind === 'archive' ? (
                            <button
                              type="button"
                              disabled={Boolean(extractingZipKey)}
                              onClick={() => void handleExtractNestedZip(item, att)}
                              className="inline-flex h-6 items-center justify-center gap-1 rounded-md border border-sky-500/35 bg-sky-500/10 px-2 text-[10px] font-semibold text-sky-600 transition hover:bg-sky-500/20 disabled:opacity-45 dark:text-sky-300"
                            >
                              {isExtracting ? (
                                <RefreshCw className="h-2.5 w-2.5 shrink-0 animate-spin" />
                              ) : (
                                <FileArchive className="h-2.5 w-2.5 shrink-0" />
                              )}
                              <span>{isExtracting ? '해제 중' : '압축 해제'}</span>
                            </button>
                          ) : att.kind === 'other' ? (
                            <button
                              type="button"
                              onClick={() => void handleOpenExternalPlayer(item.id, 0, att.relPath)}
                              title="외부 앱으로 열기"
                              className="inline-flex h-6 items-center justify-center gap-1 rounded-md border border-zinc-300 bg-zinc-100 px-2 text-[10px] font-semibold text-zinc-600 transition hover:bg-zinc-200 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
                            >
                              <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                              <span>외부 앱</span>
                            </button>
                          ) : null}
                        </div>
                      </div>
                    );
                  };

                  const renderStandaloneSubtitleRow = (sub: RonaMediaStandaloneSubtitleEntry) => {
                    const extLabel = (sub.ext || 'SUB').toUpperCase();
                    return (
                      <div
                        key={`sub-${sub.relPath}`}
                        className="flex min-h-8 items-center justify-between gap-2 rounded-lg px-2 py-1 text-xs hover:bg-zinc-200/60 dark:hover:bg-zinc-800"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            void loadTextAttachment(item.id, sub.relPath, sub.fileName, 'auto')
                          }
                          title={`${sub.relPath} 대본 열람`}
                          className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-medium"
                        >
                          <FileText className="h-3.5 w-3.5 shrink-0 text-teal-500" />
                          <span className="min-w-0 truncate">{sub.fileName}</span>
                        </button>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              void loadTextAttachment(item.id, sub.relPath, sub.fileName, 'auto')
                            }
                            className="inline-flex h-6 items-center justify-center rounded-md border border-teal-500/35 bg-teal-500/10 px-1.5 text-[10px] font-bold text-teal-600 transition hover:bg-teal-500/20 dark:text-teal-300"
                          >
                            대본 보기
                          </button>
                          <span className="inline-flex h-5 items-center rounded bg-zinc-500/15 px-1.5 font-mono text-[9.5px] font-bold text-zinc-600 dark:text-zinc-300">
                            {extLabel}
                          </span>
                          <span className="font-mono text-[10.5px] text-zinc-400 tabular-nums">
                            {formatBytes(sub.sizeBytes)}
                          </span>
                        </div>
                      </div>
                    );
                  };

                  const renderTrackRow = (tr: RonaMediaTrackEntry) => {
                    const isKo = isTrackKoreanSubtitle(tr);
                    const canPreTranslate = isTrackTranslatableSubtitle(tr);
                    const subRelPath = getTrackSubtitleRelPath(item, tr);
                    const openTrackSubtitle = (e: React.MouseEvent) => {
                      e.stopPropagation();
                      if (!subRelPath) return;
                      const subFileName = subRelPath.split('/').pop() || subRelPath;
                      void loadTextAttachment(item.id, subRelPath, subFileName, 'auto');
                    };
                    return (
                      <div
                        key={`${tr.index}-${tr.relPath}`}
                        className="flex min-h-8 items-center justify-between gap-2 rounded-lg px-2 py-1 text-xs hover:bg-zinc-200/60 dark:hover:bg-zinc-800"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            void handleOpenPlayer({
                              itemId: item.id,
                              trackIndex: tr.index,
                              koSubtitle: settings.koSubtitleEnabled,
                            })
                          }
                          title={tr.relPath}
                          className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-medium"
                        >
                          {tr.mediaKind === 'audio' ? (
                            <Headphones className="h-3.5 w-3.5 shrink-0 text-sky-500" />
                          ) : (
                            <Film className="h-3.5 w-3.5 shrink-0 text-rose-500" />
                          )}
                          <span className="min-w-0 truncate">
                            <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
                              {tr.index + 1}.
                            </span>{' '}
                            {tr.fileName}
                          </span>
                        </button>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {isKo ? (
                            subRelPath ? (
                              <button
                                type="button"
                                onClick={openTrackSubtitle}
                                title={`${subRelPath} 대본 열람`}
                                className="inline-flex h-6 items-center justify-center rounded-md bg-sky-500/20 px-1.5 text-[10px] font-bold text-sky-600 transition hover:bg-sky-500/30 dark:text-sky-400"
                              >
                                한국어 자막
                              </button>
                            ) : (
                              <span className="inline-flex h-5 items-center rounded bg-sky-500/20 px-1.5 text-[9.5px] font-bold text-sky-600 dark:text-sky-400">
                                한국어 자막
                              </span>
                            )
                          ) : canPreTranslate ? (
                            subRelPath ? (
                              <button
                                type="button"
                                onClick={openTrackSubtitle}
                                title={`${subRelPath} 대본 열람`}
                                className="inline-flex h-6 items-center justify-center rounded-md bg-emerald-500/20 px-1.5 text-[10px] font-bold text-emerald-600 transition hover:bg-emerald-500/30 dark:text-emerald-400"
                              >
                                번역 대기
                              </button>
                            ) : (
                              <span className="inline-flex h-5 items-center rounded bg-emerald-500/20 px-1.5 text-[9.5px] font-bold text-emerald-600 dark:text-emerald-400">
                                번역 대기
                              </span>
                            )
                          ) : tr.hasExternalSubtitle ? (
                            subRelPath ? (
                              <button
                                type="button"
                                onClick={openTrackSubtitle}
                                title={`${subRelPath} 대본 열람`}
                                className="inline-flex h-6 items-center justify-center rounded-md bg-zinc-500/15 px-1.5 text-[10px] font-semibold text-zinc-600 transition hover:bg-zinc-500/25 dark:text-zinc-300"
                              >
                                외부 자막
                              </button>
                            ) : (
                              <span className="inline-flex h-5 items-center rounded bg-zinc-500/15 px-1.5 text-[9.5px] font-semibold text-zinc-500 dark:text-zinc-400">
                                외부 자막
                              </span>
                            )
                          ) : null}
                          <span className="font-mono text-[10.5px] text-zinc-400 tabular-nums">
                            {formatDuration(tr.durationSec)}
                          </span>
                          {playlists.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setPlaylistPickerTarget({ item, track: tr })
                              }
                              title="재생목록에 추가"
                              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-zinc-500 transition hover:bg-zinc-300 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  };

                  const renderFolderNode = (node: MediaFolderTreeNode, depth = 0): React.ReactNode => {
                    const collapsed = Boolean(collapsedFolders[`${item.id}::${node.key}`]);
                    return (
                      <div
                        key={node.key}
                        style={{ marginLeft: depth > 0 ? 10 : 0 }}
                        className="rounded-lg border border-zinc-200/70 bg-white/75 dark:border-zinc-800/90 dark:bg-zinc-950/60"
                      >
                        <div className="flex min-h-8 items-center justify-between gap-2 px-2 py-1">
                          <button
                            type="button"
                            onClick={() => toggleSubfolderAccordion(item.id, node.key)}
                            className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs font-semibold text-zinc-800 hover:text-rose-500 dark:text-zinc-100"
                          >
                            {collapsed ? (
                              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-rose-500" />
                            )}
                            {collapsed ? (
                              <Folder className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                            ) : (
                              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                            )}
                            <span className="min-w-0 truncate">{node.name}</span>
                            <span className="inline-flex h-5 shrink-0 items-center rounded bg-zinc-200/80 px-1.5 font-mono text-[10px] text-zinc-600 tabular-nums dark:bg-zinc-800 dark:text-zinc-300">
                              {node.totalEntryCount}
                            </span>
                            {node.koTrackCount > 0 && (
                              <span className="inline-flex h-5 shrink-0 items-center rounded bg-sky-500/15 px-1.5 text-[9.5px] font-semibold text-sky-600 tabular-nums dark:text-sky-400">
                                한글 {node.koTrackCount}/{node.totalTrackCount}
                              </span>
                            )}
                          </button>
                          {node.totalTrackCount > 0 && (
                            <button
                              type="button"
                              disabled={Boolean(batchSubStatus?.active)}
                              onClick={() =>
                                void handleStartFolderBatchTranslate(
                                  item,
                                  node.diskPrefix,
                                  batchRetranslateMode
                                )
                              }
                              title={
                                batchRetranslateMode
                                  ? `${node.name} 하위 폴더 자막 전체 재번역`
                                  : `${node.name} 하위 폴더 비한국어 자막 일괄 사전 번역`
                              }
                              className="inline-flex h-6 shrink-0 items-center justify-center gap-1 rounded-md border border-sky-500/35 bg-sky-500/10 px-2 text-[10px] font-semibold text-sky-600 transition hover:bg-sky-500/20 disabled:opacity-40 dark:text-sky-300"
                            >
                              <Languages className="h-3 w-3 shrink-0" />
                              <span>
                                {batchRetranslateMode
                                  ? '재번역'
                                  : node.translatableTrackCount > 0
                                    ? `자막 번역 ${node.translatableTrackCount}`
                                    : '자막 번역'}
                              </span>
                            </button>
                          )}
                        </div>
                        {!collapsed && (
                          <div className="space-y-1 border-t border-[var(--kora-border)] px-1.5 py-1.5">
                            {node.children.map((child) => renderFolderNode(child, depth + 1))}
                            {node.directTracks.map((tr) => renderTrackRow(tr))}
                            {node.directAttachments.map((att) => renderAttachmentRow(att))}
                            {node.directStandaloneSubtitles.map((sub) =>
                              renderStandaloneSubtitleRow(sub)
                            )}
                          </div>
                        )}
                      </div>
                    );
                  };

                  return (
                    <article
                      key={item.id}
                      className="kora-surface flex flex-col overflow-hidden rounded-[22px] hover:border-[var(--kora-border-strong)]"
                    >
                      {/* 16:9 Thumbnail Area */}
                      <div
                        onClick={() => {
                          if (item.trackCount > 0) {
                            void handleOpenPlayer({
                              itemId: item.id,
                              koSubtitle: settings.koSubtitleEnabled,
                            });
                          } else {
                            setExpandedItemId(isExpanded ? null : item.id);
                          }
                        }}
                        className="group relative aspect-video w-full cursor-pointer bg-[#12161F]"
                      >
                        {item.thumbDataUrl ? (
                          <img
                            src={item.thumbDataUrl}
                            alt={item.title}
                            loading="lazy"
                            decoding="async"
                            className="block h-full w-full object-cover transition-opacity duration-150 group-hover:opacity-95"
                          />
                        ) : (
                          <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-[#12161F]">
                            {item.mediaKind === 'audio' ? (
                              <Headphones className="h-9 w-9 text-[var(--kora-accent)]" strokeWidth={1.5} />
                            ) : (
                              <Film className="h-9 w-9 text-[var(--kora-text-muted)]" strokeWidth={1.5} />
                            )}
                            <span className="text-[11px] font-medium text-zinc-400">
                              {item.mediaKind === 'audio' ? '오디오 팩' : '로컬 미디어'}
                            </span>
                          </div>
                        )}

                        <div className="absolute top-2 left-2 flex flex-wrap items-center gap-1">
                          {item.vaultOrigin === 'kora_vault' && (
                            <span className="rounded-md bg-amber-500/90 px-1.5 py-0.5 text-[10px] font-bold text-black">
                              기존 보관함
                            </span>
                          )}
                          {item.trackCount > 1 && (
                            <span className="rounded-md bg-black/75 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                              {item.trackCount}개 트랙
                            </span>
                          )}
                          {(item.subtitleCount ?? 0) > 0 && (
                            <span className="rounded-md bg-emerald-600/90 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                              자막 {item.subtitleCount}
                            </span>
                          )}
                          {attachmentCount > 0 && (
                            <span className="rounded-md bg-violet-600/90 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                              파일 {attachmentCount}
                            </span>
                          )}
                          {item.width > 0 && item.height > 0 && (
                            <span className="rounded-md bg-black/75 px-1.5 py-0.5 font-mono text-[10px] text-zinc-200">
                              {item.height}p
                            </span>
                          )}
                        </div>

                        <div className="absolute right-2 bottom-2 flex items-center gap-1">
                          {item.hasKoSrt && (
                            <span className="inline-flex items-center gap-0.5 rounded-md bg-sky-600/95 px-1.5 py-0.5 text-[10px] font-bold text-white">
                              <Languages className="h-3 w-3" /> .ko.srt
                            </span>
                          )}
                          {item.durationSec > 0 && (
                            <span className="rounded-md bg-black/80 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-white">
                              {formatDuration(item.durationSec)}
                            </span>
                          )}
                        </div>

                        {resumePct > 1 && (
                          <div className="absolute inset-x-0 bottom-0 h-1 bg-white/20">
                            <div
                              className="h-full bg-rose-500"
                              style={{ width: `${resumePct}%` }}
                            />
                          </div>
                        )}
                      </div>

                      {/* Card Metadata & Actions */}
                      <div className="flex flex-1 flex-col justify-between gap-3 p-4">
                        <div>
                          <h3 className="line-clamp-1 text-sm font-semibold text-[var(--kora-text)]" title={item.title}>
                            {item.title}
                          </h3>
                          <p className="mt-0.5 text-[11px] text-[var(--kora-text-muted)] tabular-nums">
                            {item.videoCount > 0 ? `영상 ${item.videoCount}개 ` : ''}
                            {item.audioCount > 0 ? `오디오 ${item.audioCount}개 ` : ''}
                            {(item.subtitleCount ?? 0) > 0 ? `자막 ${item.subtitleCount}개 ` : ''}
                            {imageCount > 0 ? `이미지 ${imageCount}개 ` : ''}
                            {docCount > 0 ? `문서 ${docCount}개 ` : ''}
                            {archiveCount > 0 ? `ZIP ${archiveCount}개 ` : ''}·{' '}
                            {formatBytes(item.totalSizeBytes)}
                            {item.resumePositionMs && item.resumePositionMs > 2000
                              ? ` · 이어보기 ${formatMsClock(item.resumePositionMs)}`
                              : ''}
                          </p>
                        </div>

                        <div className="flex flex-col gap-1.5">
                          <div className="grid grid-cols-2 gap-1.5">
                            {item.trackCount > 0 ? (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleOpenPlayer({
                                    itemId: item.id,
                                    koSubtitle: settings.koSubtitleEnabled,
                                  })
                                }
                                className="kora-btn-primary inline-flex h-9 w-full min-w-0 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold"
                              >
                                <Play className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                                <span className="truncate">재생</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setExpandedItemId(isExpanded ? null : item.id)}
                                className="kora-btn-primary inline-flex h-9 w-full min-w-0 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold"
                              >
                                <FolderOpen className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                                <span className="truncate">파일 열람</span>
                              </button>
                            )}

                            <button
                              type="button"
                              disabled={Boolean(batchSubStatus?.active)}
                              title={
                                batchRetranslateMode
                                  ? '폴더 및 모든 하위 폴더 자막 강제 재번역'
                                  : '폴더 및 모든 하위 폴더 비한국어 자막 일괄 사전 번역'
                              }
                              onClick={() =>
                                void handleStartFolderBatchTranslate(item, '', batchRetranslateMode)
                              }
                              className={`inline-flex h-9 w-full min-w-0 items-center justify-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium tabular-nums transition-colors disabled:opacity-45 ${
                                isItemBatchActive
                                  ? 'border-[var(--kora-accent)] bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)] font-semibold'
                                  : translatableCount > 0
                                    ? 'border-[var(--kora-border-strong)] bg-[var(--kora-accent-soft)] text-[var(--kora-accent-text)]'
                                    : 'kora-btn-glass text-[var(--kora-text-secondary)]'
                              }`}
                            >
                              <Languages className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                              <span className="truncate">
                                {isItemBatchActive
                                  ? '번역 중'
                                  : batchRetranslateMode
                                    ? '폴더 재번역'
                                    : translatableCount > 0
                                      ? `자막 번역 ${translatableCount}`
                                      : '자막 번역'}
                              </span>
                            </button>
                          </div>

                          <div className="grid grid-cols-6 gap-1.5">
                            <button
                              type="button"
                              title="장면 찾기"
                              aria-label="장면 찾기"
                              onClick={() => handleOpenSceneSearch(item)}
                              className="kora-btn-glass inline-flex h-8 w-full items-center justify-center rounded-xl text-[var(--kora-accent-text)]"
                            >
                              <Sparkles className="h-3.5 w-3.5" strokeWidth={1.75} />
                            </button>

                            <button
                              type="button"
                              title="백그라운드 재생"
                              aria-label="백그라운드 재생"
                              onClick={() =>
                                void handleOpenPlayer({
                                  itemId: item.id,
                                  backgroundPlay: true,
                                  koSubtitle: settings.koSubtitleEnabled,
                                })
                              }
                              className="kora-btn-glass inline-flex h-8 w-full items-center justify-center rounded-xl text-[var(--kora-text-secondary)]"
                            >
                              <Headphones className="h-3.5 w-3.5" strokeWidth={1.75} />
                            </button>

                            <button
                              type="button"
                              title="재생목록에 추가"
                              aria-label="재생목록에 추가"
                              onClick={() => {
                                if (item.trackCount === 1 && item.tracks[0]) {
                                  if (playlists.length === 0) {
                                    void handleAddAllTracksToNewOrActivePlaylist(item);
                                  } else {
                                    setPlaylistPickerTarget({ item, track: item.tracks[0] });
                                  }
                                } else {
                                  void handleAddAllTracksToNewOrActivePlaylist(item);
                                }
                              }}
                              className="kora-btn-glass inline-flex h-8 w-full items-center justify-center rounded-xl text-[var(--kora-text-secondary)]"
                            >
                              <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
                            </button>

                            <button
                              type="button"
                              title="스트림 주소 보기"
                              aria-label="스트림 주소 보기"
                              onClick={() => void handleShowRangeStreamInfo(item, 0)}
                              className="kora-btn-glass inline-flex h-8 w-full items-center justify-center rounded-xl text-[var(--kora-text-secondary)]"
                            >
                              <Link2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                            </button>

                            <button
                              type="button"
                              title="외부 플레이어로 열기"
                              aria-label="외부 플레이어로 열기"
                              onClick={() => void handleOpenExternalPlayer(item.id, 0)}
                              className="kora-btn-glass inline-flex h-8 w-full items-center justify-center rounded-xl text-[var(--kora-text-secondary)]"
                            >
                              <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.75} />
                            </button>

                            <button
                              type="button"
                              title="보관함에서 삭제"
                              aria-label="보관함에서 삭제"
                              onClick={() => void handleDeleteVaultItem(item)}
                              className="kora-btn-glass inline-flex h-8 w-full items-center justify-center rounded-xl text-rose-500"
                            >
                              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                            </button>
                          </div>
                        </div>

                        {(item.trackCount > 1 ||
                          item.hasKoSrt ||
                          folderTree.hasSubfolders ||
                          attachmentCount > 0 ||
                          standaloneSubCount > 0) && (
                          <div className="flex min-h-7 flex-wrap items-center justify-between gap-2 border-t border-zinc-100 pt-2 text-[11px] dark:border-zinc-800">
                            {item.trackCount > 1 ||
                            folderTree.hasSubfolders ||
                            attachmentCount > 0 ||
                            standaloneSubCount > 0 ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedItemId(isExpanded ? null : item.id)
                                }
                                className="inline-flex h-7 items-center gap-1 rounded-lg px-1 -ml-1 font-semibold text-zinc-600 transition hover:text-rose-500 dark:text-zinc-300"
                              >
                                {isExpanded ? (
                                  <ChevronUp className="h-3.5 w-3.5 shrink-0" />
                                ) : (
                                  <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                                )}
                                <span className="truncate">
                                  {folderTree.hasSubfolders
                                    ? `폴더 트리 · ${folderTree.allFolderKeys.length}개 폴더 · ${item.trackCount + attachmentCount + standaloneSubCount}개 항목`
                                    : attachmentCount > 0
                                      ? `파일 목록 · 트랙 ${item.trackCount} · 동봉 ${attachmentCount}${standaloneSubCount > 0 ? ` · 자막 ${standaloneSubCount}` : ''}`
                                      : item.trackCount > 1
                                        ? `개별 트랙 보기 · ${item.trackCount}${standaloneSubCount > 0 ? ` · 자막 ${standaloneSubCount}` : ''}`
                                        : `단독 자막 보기 · ${standaloneSubCount}`}
                                </span>
                              </button>
                            ) : (
                              <span />
                            )}

                            <div className="flex items-center gap-2.5">
                              {koSubCount > 0 && (
                                <label className="inline-flex h-7 cursor-pointer items-center gap-1 text-[10.5px] text-zinc-500 dark:text-zinc-400">
                                  <input
                                    type="checkbox"
                                    checked={batchRetranslateMode}
                                    onChange={(e) => setBatchRetranslateMode(e.target.checked)}
                                    className="h-3 w-3 rounded accent-sky-500"
                                  />
                                  <span>재번역 포함</span>
                                </label>
                              )}
                              {item.hasKoSrt && (
                                <button
                                  type="button"
                                  onClick={() => void handleClearKoSrt(item)}
                                  className="inline-flex h-7 items-center text-sky-600 hover:underline dark:text-sky-400"
                                >
                                  .ko.srt 캐시 초기화
                                </button>
                              )}
                            </div>
                          </div>
                        )}

                        {isExpanded &&
                          (item.tracks.length > 0 ||
                            attachmentCount > 0 ||
                            standaloneSubCount > 0) && (
                            <div className="max-h-96 space-y-1.5 overflow-y-auto rounded-xl bg-zinc-50 p-2 dark:bg-zinc-900/90">
                              {folderTree.hasSubfolders ? (
                                <>
                                  <div className="flex min-h-7 items-center justify-between gap-2 px-2 pb-0.5 text-[10.5px] text-zinc-500 dark:text-zinc-400">
                                    <span className="truncate tabular-nums">
                                      하위 폴더 {folderTree.allFolderKeys.length}개
                                      {koSubCount > 0 ? ` · 한국어 자막 ${koSubCount}/${item.trackCount}` : ''}
                                      {attachmentCount > 0 ? ` · 동봉 ${attachmentCount}` : ''}
                                      {standaloneSubCount > 0 ? ` · 단독 자막 ${standaloneSubCount}` : ''}
                                    </span>
                                    <div className="flex shrink-0 items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setAllSubfoldersCollapsed(item.id, folderTree.allFolderKeys, false)
                                        }
                                        className="inline-flex h-6 items-center justify-center rounded-md px-1.5 font-semibold transition hover:bg-zinc-200/70 hover:text-rose-500 dark:hover:bg-zinc-800"
                                      >
                                        모두 펼치기
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setAllSubfoldersCollapsed(item.id, folderTree.allFolderKeys, true)
                                        }
                                        className="inline-flex h-6 items-center justify-center rounded-md px-1.5 font-semibold transition hover:bg-zinc-200/70 hover:text-rose-500 dark:hover:bg-zinc-800"
                                      >
                                        모두 접기
                                      </button>
                                    </div>
                                  </div>
                                  {(folderTree.rootTracks.length > 0 ||
                                    folderTree.rootAttachments.length > 0 ||
                                    folderTree.rootStandaloneSubtitles.length > 0) && (
                                    <div className="space-y-1 pb-1">
                                      {folderTree.rootTracks.map((tr) => renderTrackRow(tr))}
                                      {folderTree.rootAttachments.map((att) =>
                                        renderAttachmentRow(att)
                                      )}
                                      {folderTree.rootStandaloneSubtitles.map((sub) =>
                                        renderStandaloneSubtitleRow(sub)
                                      )}
                                    </div>
                                  )}
                                  {folderTree.children.map((node) => renderFolderNode(node, 0))}
                                </>
                              ) : (
                                <>
                                  {folderTree.rootTracks.map((tr) => renderTrackRow(tr))}
                                  {folderTree.rootAttachments.map((att) =>
                                    renderAttachmentRow(att)
                                  )}
                                  {folderTree.rootStandaloneSubtitles.map((sub) =>
                                    renderStandaloneSubtitleRow(sub)
                                  )}
                                </>
                              )}
                            </div>
                          )}
                      </div>
                    </article>
                  );
                })}
              </div>
              {hasMoreMediaItems && (
                <div
                  ref={loadMoreSentinelRef}
                  className="flex items-center justify-center pt-1 pb-2"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setVisibleMediaCount((prev) =>
                        Math.min(filteredItems.length, prev + MEDIA_GRID_PAGE_SIZE)
                      )
                    }
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-zinc-200 bg-white px-4 text-xs font-semibold text-zinc-700 transition hover:border-rose-400 hover:text-rose-600 dark:border-zinc-800 dark:bg-[#121621] dark:text-zinc-200 dark:hover:border-rose-500/60 dark:hover:text-rose-300"
                  >
                    <span>
                      {Math.min(MEDIA_GRID_PAGE_SIZE, filteredItems.length - visibleItems.length)}개 더 보기
                    </span>
                    <span className="text-[11px] font-mono text-zinc-400 tabular-nums">
                      ({visibleItems.length} / {filteredItems.length})
                    </span>
                  </button>
                </div>
              )}
              </div>
            )}
          </div>
        )}

        {/* ==================== Playlists Tab ==================== */}
        {activeTab === 'playlists' && (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
            {/* Playlist Sidebar */}
            <aside className="flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-4 md:col-span-4 dark:border-zinc-800 dark:bg-[#121621]">
              <h2 className="text-sm font-bold">내 재생목록</h2>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={newPlaylistName}
                  onChange={(e) => setNewPlaylistName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleCreatePlaylist();
                  }}
                  placeholder="새 재생목록 이름"
                  className="h-9 min-w-0 flex-1 rounded-xl border border-zinc-200 bg-zinc-50 px-3 text-xs focus:border-rose-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900"
                />
                <button
                  type="button"
                  onClick={() => void handleCreatePlaylist()}
                  className="inline-flex h-9 shrink-0 items-center justify-center gap-1 rounded-xl bg-rose-600 px-3 text-xs font-semibold text-white transition hover:bg-rose-500"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" />
                  <span>생성</span>
                </button>
              </div>

              {playlists.length === 0 ? (
                <p className="py-8 text-center text-xs text-zinc-500">
                  생성된 재생목록이 없습니다. 새 목록을 만들고 보관함 트랙을 담아보세요.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {playlists.map((pl) => (
                    <div
                      key={pl.id}
                      onClick={() => setSelectedPlaylistId(pl.id)}
                      className={`flex cursor-pointer items-center justify-between rounded-xl border px-3 py-2.5 transition ${
                        activePlaylist?.id === pl.id
                          ? 'border-rose-500/50 bg-rose-500/10'
                          : 'border-transparent bg-zinc-50 hover:bg-zinc-100 dark:bg-zinc-900/70 dark:hover:bg-zinc-800'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold">{pl.name}</p>
                        <p className="text-[11px] text-zinc-500">
                          {pl.items.length}개 트랙
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeletePlaylist(pl);
                        }}
                        aria-label="재생목록 삭제"
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-zinc-400 transition hover:bg-rose-500/10 hover:text-rose-500"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </aside>

            {/* Active Playlist Detail */}
            <section className="flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-4 md:col-span-8 dark:border-zinc-800 dark:bg-[#121621]">
              {!activePlaylist ? (
                <div className="flex flex-1 flex-col items-center justify-center py-16 text-center text-xs text-zinc-500">
                  <ListMusic className="mb-2 h-9 w-9 text-zinc-400" />
                  좌측에서 재생목록을 생성하거나 선택해 주세요.
                </div>
              ) : (
                <>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-zinc-100 pb-3 dark:border-zinc-800">
                    <div className="min-w-0">
                      <h3 className="truncate text-base font-bold">{activePlaylist.name}</h3>
                      <p className="text-xs text-zinc-500">
                        총 {activePlaylist.items.length}개 트랙
                      </p>
                    </div>
                    <div className="grid grid-cols-2 gap-2 w-full sm:w-auto shrink-0">
                      <button
                        type="button"
                        disabled={activePlaylist.items.length === 0}
                        onClick={() =>
                          void handleOpenPlayer({
                            playlistId: activePlaylist.id,
                            backgroundPlay: false,
                            koSubtitle: settings.koSubtitleEnabled,
                          })
                        }
                        className="inline-flex h-9 w-full min-w-0 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-40 whitespace-nowrap"
                      >
                        <Play className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">전체 재생</span>
                      </button>
                      <button
                        type="button"
                        disabled={activePlaylist.items.length === 0}
                        onClick={() =>
                          void handleOpenPlayer({
                            playlistId: activePlaylist.id,
                            backgroundPlay: true,
                            koSubtitle: settings.koSubtitleEnabled,
                          })
                        }
                        className="inline-flex h-9 w-full min-w-0 items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 text-xs font-semibold text-emerald-600 transition hover:bg-emerald-500/20 disabled:opacity-40 dark:text-emerald-300 whitespace-nowrap"
                      >
                        <Headphones className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">백그라운드 재생</span>
                      </button>
                    </div>
                  </div>

                  {activePlaylist.items.length === 0 ? (
                    <p className="py-12 text-center text-xs text-zinc-500">
                      보관함 탭의 카드에서 [+] 버튼을 눌러 이 재생목록에 영상이나 보이스팩 트랙을 추가하세요.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {activePlaylist.items.map((tr, idx) => (
                        <div
                          key={`${tr.itemId}_${tr.trackIndex}_${idx}`}
                          className="flex min-h-10 items-center justify-between gap-2 rounded-xl border border-zinc-100 bg-zinc-50/70 px-3 py-1.5 text-xs dark:border-zinc-800/80 dark:bg-zinc-900/60"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              void handleOpenPlayer({
                                playlistId: activePlaylist.id,
                                trackIndex: idx,
                                koSubtitle: settings.koSubtitleEnabled,
                              })
                            }
                            className="flex min-w-0 flex-1 items-center gap-2 text-left"
                          >
                            <span className="w-5 shrink-0 font-mono text-[11px] text-zinc-400 tabular-nums">
                              {idx + 1}
                            </span>
                            {tr.mediaKind === 'audio' ? (
                              <Headphones className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                            ) : (
                              <Film className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                            )}
                            <span className="truncate font-medium">{tr.title}</span>
                          </button>

                          <div className="flex shrink-0 items-center gap-1">
                            {tr.durationSec ? (
                              <span className="mr-1 font-mono text-[11px] text-zinc-400 tabular-nums">
                                {formatDuration(tr.durationSec)}
                              </span>
                            ) : null}
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => void handleMovePlaylistTrack(activePlaylist.id, idx, -1)}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-lg transition hover:bg-zinc-200 disabled:opacity-30 dark:hover:bg-zinc-800"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === activePlaylist.items.length - 1}
                              onClick={() => void handleMovePlaylistTrack(activePlaylist.id, idx, 1)}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-lg transition hover:bg-zinc-200 disabled:opacity-30 dark:hover:bg-zinc-800"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRemovePlaylistTrack(activePlaylist.id, idx)}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-rose-500 transition hover:bg-rose-500/10"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </section>
          </div>
        )}

        {/* ==================== Subtitle, Engine & HUD Settings Tab ==================== */}
        {activeTab === 'settings' && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* 1. Real-time Korean Subtitle & sherpa-onnx ASR Card */}
            <section className="flex flex-col gap-4 rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#121621]">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="flex items-center gap-2 text-sm font-bold">
                    <Languages className="h-4 w-4 shrink-0 text-sky-400" />
                    실시간 한글 자막
                  </h2>
                  <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                    연결된 .srt · .vtt · .ass · .lrc 자막이 있으면 음성 추출 없이 바로 표시하며, 외국어 자막은 텍스트만 번역해 .ko.srt로 저장할 수 있습니다.
                  </p>
                </div>
                <label className="inline-flex shrink-0 cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={settings.koSubtitleEnabled}
                    onChange={(e) =>
                      void updateSettings({ koSubtitleEnabled: e.target.checked })
                    }
                    className="h-4 w-4 accent-rose-600"
                  />
                  <span className="text-xs font-bold">
                    {settings.koSubtitleEnabled ? 'ON' : 'OFF'}
                  </span>
                </label>
              </div>

              {/* SenseVoice-small Status Box */}
              <div className="rounded-xl border border-zinc-200/80 bg-zinc-50 p-3.5 dark:border-zinc-800 dark:bg-zinc-900/70">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-bold">
                      <Cpu className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                      <span className="truncate">SenseVoice-small 음성 인식</span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                      {subStatus?.asrReady
                        ? `준비 완료 · ${subStatus.asrModelName}`
                        : '미설치 · 최초 1회 다운로드 필요 · 약 238MB'}
                    </p>
                  </div>

                  {subStatus?.asrReady ? (
                    <span className="inline-flex h-7 items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 text-[11px] font-bold text-emerald-500">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> 준비됨
                    </span>
                  ) : asrProgress ? (
                    <button
                      type="button"
                      onClick={() => asrAbortRef.current?.abort()}
                      className="inline-flex h-9 items-center justify-center gap-1 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 text-xs font-semibold text-rose-400 transition hover:bg-rose-500/20"
                    >
                      <X className="h-3.5 w-3.5 shrink-0" /> 취소
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleDownloadAsrModel()}
                      className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-sky-600 px-3 text-xs font-semibold text-white transition hover:bg-sky-500"
                    >
                      <Download className="h-3.5 w-3.5 shrink-0" />
                      <span>SenseVoice 다운로드</span>
                    </button>
                  )}
                </div>

                {asrProgress && (
                  <div className="mt-3 space-y-1">
                    <div className="flex justify-between text-[11px] text-zinc-400">
                      <span>{asrProgress.phase}</span>
                      <span>
                        {asrProgress.percent}%
                        {asrProgress.downloadedMB !== undefined
                          ? ` (${asrProgress.downloadedMB} / ${asrProgress.totalMB || 238} MB)`
                          : ''}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-700">
                      <div
                        className="h-full bg-[var(--kora-accent)] transition-[width]"
                        style={{ width: `${Math.min(100, asrProgress.percent)}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <label className="flex flex-col gap-1">
                  <span className="font-semibold text-zinc-600 dark:text-zinc-300">
                    원본 음성 언어
                  </span>
                  <select
                    value={settings.sourceLanguage}
                    onChange={(e) =>
                      void updateSettings({
                        sourceLanguage: e.target.value as RonaMediaSettings['sourceLanguage'],
                      })
                    }
                    className="h-9 rounded-xl border border-zinc-200 bg-zinc-50 px-2.5 text-xs dark:border-zinc-700 dark:bg-zinc-900"
                  >
                    <option value="auto">자동 감지</option>
                    <option value="ja">일본어</option>
                    <option value="en">영어</option>
                    <option value="zh">중국어</option>
                    <option value="ko">한국어</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="font-semibold text-zinc-600 dark:text-zinc-300">
                    선행 추출 구간: +{settings.lookAheadSec}초
                  </span>
                  <div className="flex h-9 items-center">
                    <input
                      type="range"
                      min={10}
                      max={15}
                      step={1}
                      value={settings.lookAheadSec}
                      onChange={(e) =>
                        void updateSettings({ lookAheadSec: Number(e.target.value) })
                      }
                      className="w-full accent-rose-600"
                    />
                  </div>
                </label>
              </div>
            </section>

            {/* 2. Translation Engine Auto-Swap Card */}
            <section className="flex flex-col gap-4 rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#121621]">
              <div>
                <h2 className="flex items-center gap-2 text-sm font-bold">
                  <Sparkles className="h-4 w-4 shrink-0 text-rose-400" />
                  번역 엔진 설정
                </h2>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  실시간 자막 및 비한국어 .srt 한국어 번역에 아래 번역 엔진을 공용으로 사용하며, 작업 후 메모리를 정리합니다.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                <label className="flex flex-col gap-1">
                  <span className="font-semibold text-zinc-600 dark:text-zinc-300">
                    번역 엔진
                  </span>
                  <select
                    value={settings.translationEngine}
                    onChange={(e) =>
                      void updateSettings({
                        translationEngine: e.target.value as RonaSubtitleTranslationEngine,
                      })
                    }
                    className="h-9 rounded-xl border border-zinc-200 bg-zinc-50 px-2.5 text-xs dark:border-zinc-700 dark:bg-zinc-900"
                  >
                    <option value="translategemma">TranslateGemma 4B · 기본</option>
                    <option value="uncensored_gguf">로컬 GGUF 모델</option>
                    <option value="remote_api">원격 API</option>
                    <option value="aicore">온디바이스 AICore</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="font-semibold text-zinc-600 dark:text-zinc-300">
                    로컬 번역 컨텍스트
                  </span>
                  <select
                    value={settings.translationContextSize}
                    onChange={(e) =>
                      void updateSettings({
                        translationContextSize: Number(e.target.value),
                      })
                    }
                    className="h-9 rounded-xl border border-zinc-200 bg-zinc-50 px-2.5 text-xs dark:border-zinc-700 dark:bg-zinc-900"
                  >
                    <option value={512}>512 토큰 · 최소 메모리</option>
                    <option value={768}>768 토큰 · 권장</option>
                    <option value={1024}>1024 토큰 · 최대</option>
                  </select>
                </label>
              </div>

              {(settings.translationEngine === 'translategemma' ||
                settings.translationEngine === 'uncensored_gguf') && (
                <div className="space-y-2 rounded-xl border border-zinc-200/80 bg-zinc-50 p-3 text-xs dark:border-zinc-800 dark:bg-zinc-900/70">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">
                      {settings.translationEngine === 'translategemma'
                        ? 'TranslateGemma 4B 모델'
                        : '로컬 GGUF 모델'}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void window.rona.models.openModelHub({
                          tab: 'hf',
                          hfFilter: 'translategemma',
                        })
                      }
                      className="shrink-0 text-[11px] font-bold text-rose-500 hover:underline"
                    >
                      모델 허브에서 받기 →
                    </button>
                  </div>

                  <select
                    value={
                      settings.translationEngine === 'translategemma'
                        ? settings.translateGemmaModelPath || ''
                        : settings.uncensoredGgufModelPath || ''
                    }
                    onChange={(e) =>
                      void updateSettings(
                        settings.translationEngine === 'translategemma'
                          ? { translateGemmaModelPath: e.target.value }
                          : { uncensoredGgufModelPath: e.target.value }
                      )
                    }
                    className="h-9 w-full rounded-xl border border-zinc-200 bg-white px-2.5 text-xs dark:border-zinc-700 dark:bg-zinc-800"
                  >
                    <option value="">자동 선택</option>
                    {(subStatus?.ggufCandidates || []).map((m) => (
                      <option key={m.path} value={m.path}>
                        {m.name} · {formatBytes(m.sizeBytes)}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {settings.translationEngine === 'remote_api' && (
                <div className="grid grid-cols-1 gap-2 rounded-xl border border-zinc-200/80 bg-zinc-50 p-3 text-xs dark:border-zinc-800 dark:bg-zinc-900/70">
                  <input
                    type="url"
                    value={settings.remoteApiBaseUrl || ''}
                    onChange={(e) => void updateSettings({ remoteApiBaseUrl: e.target.value })}
                    placeholder="API Base URL · https://api.openai.com/v1"
                    className="h-9 rounded-xl border border-zinc-200 bg-white px-2.5 text-xs dark:border-zinc-700 dark:bg-zinc-800"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={settings.remoteApiModel || ''}
                      onChange={(e) => void updateSettings({ remoteApiModel: e.target.value })}
                      placeholder="모델명 · gpt-4o-mini"
                      className="h-9 rounded-xl border border-zinc-200 bg-white px-2.5 text-xs dark:border-zinc-700 dark:bg-zinc-800"
                    />
                    <input
                      type="password"
                      value={settings.remoteApiKey || ''}
                      onChange={(e) => void updateSettings({ remoteApiKey: e.target.value })}
                      placeholder="API Key"
                      className="h-9 rounded-xl border border-zinc-200 bg-white px-2.5 text-xs dark:border-zinc-700 dark:bg-zinc-800"
                    />
                  </div>
                </div>
              )}

              <label className="flex items-center justify-between gap-2 text-xs">
                <span className="text-zinc-600 dark:text-zinc-300">
                  플레이어 종료 시 이전 메인 LLM 및 /slots/0 스냅샷 즉시 자동 복원
                </span>
                <input
                  type="checkbox"
                  checked={settings.autoRestoreMainLlmOnExit}
                  onChange={(e) =>
                    void updateSettings({ autoRestoreMainLlmOnExit: e.target.checked })
                  }
                  className="h-4 w-4 accent-rose-600"
                />
              </label>
            </section>

            {/* 3. Touch Gesture & 60fps HUD Tuning Card */}
            <section className="flex flex-col gap-4 rounded-2xl border border-zinc-200 bg-white p-4 lg:col-span-2 dark:border-zinc-800 dark:bg-[#121621]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="flex items-center gap-2 text-sm font-bold">
                    <Sliders className="h-4 w-4 shrink-0 text-emerald-400" />
                    터치 제스처 · 화면 설정
                  </h2>
                  <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                    더블탭 이동, 가로 탐색, 밝기·음량 드래그, 길게 눌러 배속 재생을 조절합니다.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => void window.rona.ui.useBuiltinFallback()}
                  className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-zinc-300 px-3 text-xs font-semibold text-zinc-600 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                  <span>기본 화면으로 전환</span>
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-2 lg:grid-cols-3">
                <label className="flex flex-col gap-1">
                  <span className="font-semibold">좌/우 더블탭 이동 시간</span>
                  <select
                    value={settings.doubleTapSeekSec}
                    onChange={(e) =>
                      void updateSettings({ doubleTapSeekSec: Number(e.target.value) })
                    }
                    className="h-9 rounded-xl border border-zinc-200 bg-zinc-50 px-2.5 text-xs dark:border-zinc-700 dark:bg-zinc-900"
                  >
                    <option value={5}>5초</option>
                    <option value={10}>10초 · 기본</option>
                    <option value={15}>15초</option>
                    <option value={30}>30초</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="font-semibold">길게 누르기 배속 재생</span>
                  <select
                    value={settings.longPressSpeed}
                    onChange={(e) =>
                      void updateSettings({ longPressSpeed: Number(e.target.value) })
                    }
                    className="h-9 rounded-xl border border-zinc-200 bg-zinc-50 px-2.5 text-xs dark:border-zinc-700 dark:bg-zinc-900"
                  >
                    <option value={1.5}>1.5x 배속</option>
                    <option value={2.0}>2.0x 배속 · 기본</option>
                    <option value={2.5}>2.5x 배속</option>
                    <option value={3.0}>3.0x 배속</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="font-semibold">
                    가로 시킹 드래그 감도: {settings.seekSensitivity.toFixed(1)}x
                  </span>
                  <div className="flex h-9 items-center">
                    <input
                      type="range"
                      min={0.5}
                      max={2.0}
                      step={0.1}
                      value={settings.seekSensitivity}
                      onChange={(e) =>
                        void updateSettings({ seekSensitivity: Number(e.target.value) })
                      }
                      className="w-full accent-rose-600"
                    />
                  </div>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="font-semibold">
                    세로 드래그 감도: {settings.verticalSensitivity.toFixed(1)}x
                  </span>
                  <div className="flex h-9 items-center">
                    <input
                      type="range"
                      min={0.5}
                      max={2.0}
                      step={0.1}
                      value={settings.verticalSensitivity}
                      onChange={(e) =>
                        void updateSettings({ verticalSensitivity: Number(e.target.value) })
                      }
                      className="w-full accent-rose-600"
                    />
                  </div>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="font-semibold">
                    한글 자막 글자 크기: {settings.subtitleFontSizeSp}sp
                  </span>
                  <div className="flex h-9 items-center">
                    <input
                      type="range"
                      min={14}
                      max={28}
                      step={1}
                      value={settings.subtitleFontSizeSp}
                      onChange={(e) =>
                        void updateSettings({ subtitleFontSizeSp: Number(e.target.value) })
                      }
                      className="w-full accent-rose-600"
                    />
                  </div>
                </label>

                <div className="flex flex-col justify-center gap-2">
                  <label className="flex items-center justify-between">
                    <span>오디오·보이스팩 백그라운드 재생 기본 ON</span>
                    <input
                      type="checkbox"
                      checked={settings.backgroundPlayForAudio}
                      onChange={(e) =>
                        void updateSettings({ backgroundPlayForAudio: e.target.checked })
                      }
                      className="h-4 w-4 accent-rose-600"
                    />
                  </label>
                  <label className="flex items-center justify-between">
                    <span>영상 백그라운드 음성 재생 기본 ON</span>
                    <input
                      type="checkbox"
                      checked={settings.backgroundPlayForVideo}
                      onChange={(e) =>
                        void updateSettings({ backgroundPlayForVideo: e.target.checked })
                      }
                      className="h-4 w-4 accent-rose-600"
                    />
                  </label>
                </div>
              </div>
            </section>
          </div>
        )}
      </main>

      {/* Bottom Live Background Mini Now-Playing Bar */}
      {playbackState.active && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-zinc-200 bg-white/95 px-4 py-2.5 shadow-lg backdrop-blur-md dark:border-zinc-800 dark:bg-[#111520]/95">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => void handleResumeMiniBarPlayer()}
              className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
            >
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
                <Headphones className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-xs font-bold">{playbackState.title || '재생 중'}</p>
                <p className="font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                  {formatMsClock(playbackState.positionMs)} / {formatMsClock(playbackState.durationMs)}
                  {playbackState.backgroundServiceRunning ? ' · 상단 알림 활성' : ''}
                </p>
              </div>
            </button>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  void window.rona.media
                    .controlPlayback({ action: 'prev' })
                    .then(setPlaybackState)
                }
                aria-label="이전"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <SkipBack className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() =>
                  void window.rona.media
                    .controlPlayback({ action: 'toggle' })
                    .then(setPlaybackState)
                }
                aria-label="재생/일시정지"
                className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-rose-600 text-white hover:bg-rose-500"
              >
                {playbackState.playing ? (
                  <Pause className="h-4 w-4" />
                ) : (
                  <Play className="h-4 w-4" />
                )}
              </button>
              <button
                type="button"
                onClick={() =>
                  void window.rona.media
                    .controlPlayback({ action: 'next' })
                    .then(setPlaybackState)
                }
                aria-label="다음"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <SkipForward className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() =>
                  void window.rona.media
                    .controlPlayback({ action: 'stop' })
                    .then(setPlaybackState)
                }
                aria-label="정지"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-rose-500 hover:bg-rose-500/10"
              >
                <Square className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 1. Post-Import Source .zip Deletion Recommendation Modal (<dialog>) */}
      <dialog
        ref={zipCleanupDialogRef}
        aria-labelledby="zip-del-modal-title"
        onClose={() => setPendingZipCleanup(null)}
        className="m-auto w-full max-w-md rounded-[24px] border border-[var(--kora-border-strong)] bg-[var(--kora-surface-modal)] p-5 text-[var(--kora-text)] backdrop:bg-black/60"
      >
        <h1 id="zip-del-modal-title" className="text-base font-semibold">
          가져오기 완료 · 원본 .zip 삭제 권장
        </h1>
        <p className="mt-2 text-xs leading-relaxed text-[var(--kora-text-secondary)]">
          {pendingZipCleanup?.recommendMessage}
        </p>
        {pendingZipCleanup && (
          <div className="kora-glass-tile mt-3 space-y-1 rounded-xl p-3 text-xs">
            <p className="break-all font-semibold text-[var(--kora-text)]">{pendingZipCleanup.sourceZipName}</p>
            <p className="text-[var(--kora-text-muted)] tabular-nums">
              용량: {formatBytes(pendingZipCleanup.sourceZipSizeBytes || 0)} · 복구 인코딩:{' '}
              {pendingZipCleanup.recoveredCharset}
            </p>
          </div>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            autoFocus
            onClick={() => setPendingZipCleanup(null)}
            className="kora-btn-glass inline-flex h-9 items-center justify-center rounded-xl px-3.5 text-xs font-medium"
          >
            나중에 직접 삭제
          </button>
          <button
            type="button"
            onClick={() => void handleConfirmDeleteSourceZip()}
            className="inline-flex h-9 items-center justify-center rounded-xl bg-rose-600 px-3.5 text-xs font-semibold text-white hover:bg-rose-500"
          >
            원본 .zip 즉시 삭제
          </button>
        </div>
      </dialog>

      {/* 2. Playlist Picker Modal (<dialog>) */}
      <dialog
        ref={playlistPickerDialogRef}
        aria-labelledby="pl-pick-modal-title"
        onClose={() => setPlaylistPickerTarget(null)}
        className="m-auto w-full max-w-sm rounded-[24px] border border-[var(--kora-border-strong)] bg-[var(--kora-surface-modal)] p-5 text-[var(--kora-text)] backdrop:bg-black/60"
      >
        <h1 id="pl-pick-modal-title" className="text-sm font-semibold">
          담을 재생목록 선택
        </h1>
        <p className="mt-1 truncate text-xs text-[var(--kora-text-muted)]">
          {playlistPickerTarget?.track.fileName}
        </p>
        <div className="mt-3 max-h-60 space-y-1.5 overflow-y-auto">
          {playlists.map((pl) => (
            <button
              key={pl.id}
              type="button"
              onClick={() => {
                if (playlistPickerTarget) {
                  void handleAddTrackToPlaylist(
                    pl.id,
                    playlistPickerTarget.item,
                    playlistPickerTarget.track
                  );
                }
              }}
              className="kora-btn-glass flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-xs font-medium"
            >
              <span>{pl.name}</span>
              <span className="text-[var(--kora-text-muted)] font-mono tabular-nums">{pl.items.length}곡</span>
            </button>
          ))}
        </div>
        <div className="mt-4 flex justify-end">
          <button
            type="button"
            autoFocus
            onClick={() => setPlaylistPickerTarget(null)}
            className="kora-btn-glass inline-flex h-9 items-center justify-center rounded-xl px-3.5 text-xs font-medium"
          >
            닫기
          </button>
        </div>
      </dialog>

      {/* 3. HTTP Range Stream Info Modal (<dialog>) */}
      <dialog
        ref={streamInfoDialogRef}
        aria-labelledby="stream-modal-title"
        onClose={() => setStreamInfoModal(null)}
        className="m-auto w-full max-w-md rounded-[24px] border border-[var(--kora-border-strong)] bg-[var(--kora-surface-modal)] p-5 text-[var(--kora-text)] backdrop:bg-black/60"
      >
        <h1 id="stream-modal-title" className="text-sm font-semibold">
          HTTP 206 Range 스트림 엔드포인트
        </h1>
        <p className="mt-1 truncate text-xs text-[var(--kora-text-muted)]">{streamInfoModal?.title}</p>
        {streamInfoModal && (
          <div className="mt-3 space-y-2 text-xs">
            <div className="kora-glass-tile rounded-xl p-2.5">
              <p className="text-[11px] font-medium text-[var(--kora-text-muted)]">Loopback Range URL</p>
              <p className="mt-1 break-all font-mono text-[11px] text-[var(--kora-accent-text)]">{streamInfoModal.url}</p>
            </div>
            <p className="text-[11px] text-[var(--kora-text-muted)] tabular-nums">
              MIME: {streamInfoModal.mimeType} · 크기: {formatBytes(streamInfoModal.sizeBytes)} · 대용량 즉시 시킹 지원
            </p>
          </div>
        )}
        <div className="mt-4 flex justify-end gap-2">
          {streamInfoModal && (
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(streamInfoModal.url);
                toast('HTTP Range 스트림 URL을 복사했습니다.', 'success');
              }}
              className="kora-btn-primary inline-flex h-9 items-center justify-center rounded-xl px-3.5 text-xs font-semibold"
            >
              URL 복사
            </button>
          )}
          <button
            type="button"
            autoFocus
            onClick={() => setStreamInfoModal(null)}
            className="kora-btn-glass inline-flex h-9 items-center justify-center rounded-xl px-3.5 text-xs font-medium"
          >
            닫기
          </button>
        </div>
      </dialog>

      {/* 4. Scene Finder Modal (<dialog>) */}
      <dialog
        ref={sceneSearchDialogRef}
        aria-labelledby="scene-modal-title"
        onClose={() => setSceneSearchTarget(null)}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-[24px] border border-[var(--kora-border-strong)] bg-[var(--kora-surface-modal)] p-5 text-[var(--kora-text)] backdrop:bg-black/60"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Sparkles className="h-4 w-4 shrink-0 text-rose-400" />
            <h1 id="scene-modal-title" className="truncate text-sm font-bold">
              장면 찾기
            </h1>
          </div>
          <button
            type="button"
            onClick={() => setSceneSearchTarget(null)}
            aria-label="닫기"
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {items.length > 1 && sceneSearchTarget && (
          <select
            value={sceneSearchTarget.id}
            onChange={(e) => {
              const found = items.find((it) => it.id === e.target.value);
              if (found) {
                setSceneSearchTarget(found);
                setSceneHits([]);
                setSceneHint('');
              }
            }}
            aria-label="대상 영상 선택"
            className="mt-3 h-10 w-full min-w-0 truncate rounded-xl border border-zinc-700 bg-zinc-800 px-3 text-xs font-medium text-zinc-100"
          >
            {items.map((it) => (
              <option key={it.id} value={it.id}>
                {it.title}
              </option>
            ))}
          </select>
        )}

        {items.length <= 1 && sceneSearchTarget && (
          <p className="mt-1 truncate text-xs text-zinc-400">{sceneSearchTarget.title}</p>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleRunSceneSearch();
          }}
          className="mt-3 flex items-center gap-2"
        >
          <input
            type="text"
            value={sceneQuery}
            onChange={(e) => setSceneQuery(e.target.value)}
            placeholder="예: 바닷가 대화, 웃는 장면"
            className="h-10 min-w-0 flex-1 rounded-xl border border-zinc-700 bg-zinc-800 px-3 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-rose-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={sceneBusy}
            className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
          >
            {sceneBusy ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Search className="h-3.5 w-3.5" />
            )}
            <span>찾기</span>
          </button>
        </form>

        {sceneHint && (
          <p className="mt-2.5 break-words text-xs text-zinc-400">{sceneHint}</p>
        )}

        {sceneHits.length > 0 && (
          <div className="mt-3 max-h-64 space-y-1.5 overflow-y-auto">
            {sceneHits.map((hit, idx) => (
              <button
                key={`${hit.timestampMs}-${idx}`}
                type="button"
                onClick={() => {
                  const target = sceneSearchTarget;
                  setSceneSearchTarget(null);
                  if (target) {
                    void handleOpenPlayer({
                      itemId: hit.itemId || target.id,
                      trackIndex: hit.trackIndex ?? 0,
                      startPositionMs: hit.timestampMs,
                      koSubtitle: settings.koSubtitleEnabled,
                    });
                  }
                }}
                className="flex w-full items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-800/80 px-3 py-2.5 text-left transition hover:border-rose-500/60 hover:bg-zinc-800"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="shrink-0 rounded-md bg-rose-500/20 px-1.5 py-0.5 font-mono text-[11px] font-bold text-rose-300 tabular-nums">
                      {formatMsClock(hit.timestampMs)}
                    </span>
                    <span className="truncate text-xs font-semibold text-zinc-100">
                      {hit.snippet || '일치하는 장면'}
                    </span>
                  </div>
                </div>
                <span className="shrink-0 text-[11px] font-semibold text-rose-400">
                  {Math.round((hit.score || 0) * 100)}%
                </span>
              </button>
            ))}
          </div>
        )}

        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={() => setSceneSearchTarget(null)}
            className="h-9 rounded-xl border border-zinc-700 px-3.5 text-xs font-semibold text-zinc-300 hover:bg-zinc-800"
          >
            닫기
          </button>
        </div>
      </dialog>

      {/* 5. Fullscreen In-App Image Viewer Modal (<dialog>) */}
      <dialog
        ref={imageViewerDialogRef}
        aria-label="이미지 뷰어"
        onClose={() => setImageViewer(null)}
        className="m-0 h-dvh max-h-none w-screen max-w-none border-0 bg-black/95 p-0 text-zinc-100 backdrop:bg-black/90"
      >
        {imageViewer && (
          <div className="flex h-full w-full flex-col">
            <header className="flex items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-950/90 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-bold text-white">
                  {imageViewer.images[imageViewer.index]?.fileName || '이미지'}
                </p>
                <p className="font-mono text-[10px] text-zinc-400">
                  {imageViewer.index + 1} / {imageViewer.images.length} ·{' '}
                  {formatBytes(imageViewer.images[imageViewer.index]?.sizeBytes || 0)} ·{' '}
                  {Math.round(imageZoom * 100)}%
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    const next = Math.max(1, Number((imageZoom - 0.5).toFixed(2)));
                    setImageZoom(next);
                    if (next <= 1) setImagePan({ x: 0, y: 0 });
                  }}
                  aria-label="축소"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
                >
                  <ZoomOut className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setImageZoom(1);
                    setImagePan({ x: 0, y: 0 });
                  }}
                  className="inline-flex h-8 items-center justify-center rounded-lg bg-zinc-800 px-2 font-mono text-[11px] font-semibold text-zinc-200 tabular-nums hover:bg-zinc-700"
                >
                  100%
                </button>
                <button
                  type="button"
                  onClick={() => setImageZoom((z) => Math.min(5, Number((z + 0.5).toFixed(2))))}
                  aria-label="확대"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
                >
                  <ZoomIn className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const cur = imageViewer.images[imageViewer.index];
                    if (cur) void handleOpenExternalPlayer(imageViewer.itemId, 0, cur.relPath);
                  }}
                  title="외부 앱으로 열기"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
                >
                  <ExternalLink className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setImageViewer(null)}
                  aria-label="닫기"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </header>

            <div
              className="relative flex flex-1 touch-none items-center justify-center overflow-hidden bg-black select-none"
              onTouchStart={(e) => {
                const st = imageTouchRef.current;
                if (e.touches.length === 2) {
                  const dx = e.touches[0].clientX - e.touches[1].clientX;
                  const dy = e.touches[0].clientY - e.touches[1].clientY;
                  st.mode = 'pinch';
                  st.startDist = Math.hypot(dx, dy);
                  st.startZoom = imageZoom;
                } else if (e.touches.length === 1) {
                  const now = Date.now();
                  if (now - st.lastTapAt < 280) {
                    st.lastTapAt = 0;
                    if (imageZoom > 1.05) {
                      setImageZoom(1);
                      setImagePan({ x: 0, y: 0 });
                    } else {
                      setImageZoom(2.2);
                    }
                    return;
                  }
                  st.lastTapAt = now;
                  st.mode = 'pan';
                  st.startX = e.touches[0].clientX;
                  st.startY = e.touches[0].clientY;
                  st.startPanX = imagePan.x;
                  st.startPanY = imagePan.y;
                }
              }}
              onTouchMove={(e) => {
                const st = imageTouchRef.current;
                if (st.mode === 'pinch' && e.touches.length === 2 && st.startDist > 0) {
                  const dx = e.touches[0].clientX - e.touches[1].clientX;
                  const dy = e.touches[0].clientY - e.touches[1].clientY;
                  const dist = Math.hypot(dx, dy);
                  const next = Math.max(1, Math.min(5, st.startZoom * (dist / st.startDist)));
                  setImageZoom(next);
                  if (next <= 1.01) setImagePan({ x: 0, y: 0 });
                } else if (st.mode === 'pan' && e.touches.length === 1 && imageZoom > 1.05) {
                  const dx = e.touches[0].clientX - st.startX;
                  const dy = e.touches[0].clientY - st.startY;
                  setImagePan({ x: st.startPanX + dx, y: st.startPanY + dy });
                }
              }}
              onTouchEnd={(e) => {
                const st = imageTouchRef.current;
                if (
                  st.mode === 'pan' &&
                  imageZoom <= 1.05 &&
                  imageViewer.images.length > 1 &&
                  e.changedTouches.length === 1
                ) {
                  const dx = e.changedTouches[0].clientX - st.startX;
                  if (Math.abs(dx) > 55) {
                    void loadImageAtViewerIndex(
                      imageViewer.itemId,
                      imageViewer.images,
                      imageViewer.index + (dx < 0 ? 1 : -1)
                    );
                  }
                }
                if (e.touches.length === 0) {
                  st.mode = 'none';
                }
              }}
            >
              {imageViewer.loading ? (
                <div className="flex items-center gap-2 text-xs text-zinc-400">
                  <RefreshCw className="h-4 w-4 animate-spin" />
                  <span>이미지 불러오는 중…</span>
                </div>
              ) : imageViewer.error ? (
                <div className="px-4 text-center text-xs text-rose-400">
                  <p>{imageViewer.error}</p>
                  <button
                    type="button"
                    onClick={() => {
                      const cur = imageViewer.images[imageViewer.index];
                      if (cur) void handleOpenExternalPlayer(imageViewer.itemId, 0, cur.relPath);
                    }}
                    className="mt-3 rounded-xl bg-zinc-800 px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    외부 앱으로 열기
                  </button>
                </div>
              ) : (
                <img
                  src={imageViewer.url}
                  alt={imageViewer.images[imageViewer.index]?.fileName || '이미지'}
                  onError={() => {
                    if (imageViewer.fallbackUrl && imageViewer.url !== imageViewer.fallbackUrl) {
                      setImageViewer((prev) =>
                        prev ? { ...prev, url: prev.fallbackUrl } : prev
                      );
                    } else {
                      setImageViewer((prev) =>
                        prev ? { ...prev, error: '이 이미지 형식을 표시할 수 없습니다.' } : prev
                      );
                    }
                  }}
                  style={{
                    transform: `translate3d(${imagePan.x}px, ${imagePan.y}px, 0) scale(${imageZoom})`,
                    transition: imageTouchRef.current.mode === 'none' ? 'transform 120ms ease-out' : 'none',
                  }}
                  className="max-h-full max-w-full object-contain"
                  draggable={false}
                />
              )}

              {imageViewer.images.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      void loadImageAtViewerIndex(
                        imageViewer.itemId,
                        imageViewer.images,
                        imageViewer.index - 1
                      )
                    }
                    aria-label="이전 이미지"
                    className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full bg-black/65 p-2.5 text-white hover:bg-black/85"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void loadImageAtViewerIndex(
                        imageViewer.itemId,
                        imageViewer.images,
                        imageViewer.index + 1
                      )
                    }
                    aria-label="다음 이미지"
                    className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full bg-black/65 p-2.5 text-white hover:bg-black/85"
                  >
                    <ChevronRight className="h-5 w-5" />
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </dialog>

      {/* 6. In-App Text / Script Reader Modal (<dialog>) */}
      <dialog
        ref={textReaderDialogRef}
        aria-labelledby="text-reader-title"
        onClose={() => setTextReader(null)}
        className="m-auto h-[88dvh] max-h-[88dvh] w-[calc(100%-1.5rem)] max-w-3xl rounded-2xl border border-zinc-700 bg-zinc-950 p-0 text-zinc-100 backdrop:bg-black/75"
      >
        {textReader && (
          <div className="flex h-full flex-col">
            <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-zinc-800 px-4 py-3">
              <div className="min-w-0 flex-1">
                <h1 id="text-reader-title" className="truncate text-sm font-bold text-white">
                  {textReader.fileName}
                </h1>
                <p className="mt-0.5 font-mono text-[10px] text-zinc-400">
                  {textReader.result
                    ? `${textReader.result.charset} · ${formatBytes(textReader.result.sizeBytes)}`
                    : '불러오는 중…'}
                </p>
              </div>
              <div className="flex items-center gap-1.5 w-full sm:w-auto">
                <select
                  value={textReader.charsetPref}
                  onChange={(e) =>
                    void loadTextAttachment(
                      textReader.itemId,
                      textReader.relPath,
                      textReader.fileName,
                      e.target.value
                    )
                  }
                  aria-label="텍스트 인코딩 선택"
                  className="h-8 flex-1 sm:flex-none min-w-0 rounded-lg border border-zinc-700 bg-zinc-900 px-2 text-[11px] font-semibold text-zinc-200"
                >
                  {TEXT_VIEWER_CHARSETS.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <div className="grid grid-cols-3 h-8 shrink-0 items-center rounded-lg border border-zinc-700 bg-zinc-900 p-0.5 text-[10px]">
                  {(
                    [
                      ['sm', '작게'],
                      ['md', '보통'],
                      ['lg', '크게'],
                    ] as const
                  ).map(([sz, lbl]) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => setTextFontSize(sz)}
                      className={`inline-flex h-full items-center justify-center rounded-md px-2 font-semibold whitespace-nowrap ${
                        textFontSize === sz
                          ? 'bg-zinc-700 text-white'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                {textReader.result && (
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(textReader.result?.text || '');
                      toast('본문 텍스트를 복사했습니다.', 'success');
                    }}
                    title="복사"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    void handleOpenExternalPlayer(textReader.itemId, 0, textReader.relPath)
                  }
                  title="외부 앱으로 열기"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setTextReader(null)}
                  aria-label="닫기"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </header>

            <div className="flex-1 overflow-y-auto px-4 py-3">
              {textReader.loading ? (
                <div className="flex h-40 items-center justify-center gap-2 text-xs text-zinc-400">
                  <RefreshCw className="h-4 w-4 animate-spin" />
                  <span>인코딩 분석 및 본문 불러오는 중…</span>
                </div>
              ) : textReader.error ? (
                <div className="py-10 text-center text-xs text-rose-400">{textReader.error}</div>
              ) : textReader.result ? (
                <>
                  {textReader.result.truncated && (
                    <div className="mb-3 flex items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-300">
                      <span>파일 용량이 커서 앞부분 512KB만 표시하고 있습니다.</span>
                      <button
                        type="button"
                        onClick={() =>
                          void handleOpenExternalPlayer(textReader.itemId, 0, textReader.relPath)
                        }
                        className="shrink-0 rounded-lg bg-amber-500/20 px-2 py-1 font-semibold text-amber-200"
                      >
                        외부 앱으로 열기
                      </button>
                    </div>
                  )}
                  <pre
                    className={`font-sans whitespace-pre-wrap break-words leading-relaxed text-zinc-200 ${
                      textFontSize === 'sm'
                        ? 'text-xs'
                        : textFontSize === 'lg'
                          ? 'text-base'
                          : 'text-sm'
                    }`}
                  >
                    {textReader.result.text || '내용이 비어 있습니다.'}
                  </pre>
                </>
              ) : null}
            </div>
          </div>
        )}
      </dialog>

      {/* 7. In-App PDF Booklet / Document Viewer Modal (<dialog>) */}
      <dialog
        ref={pdfViewerDialogRef}
        aria-labelledby="pdf-viewer-title"
        onClose={() => setPdfViewer(null)}
        className="m-0 h-dvh max-h-none w-screen max-w-none border-0 bg-zinc-950 p-0 text-zinc-100 backdrop:bg-black/90"
      >
        {pdfViewer && (
          <div className="flex h-full w-full flex-col">
            <header className="flex items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-950/95 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <h1 id="pdf-viewer-title" className="truncate text-xs font-bold text-white">
                  {pdfViewer.fileName}
                </h1>
                <p className="font-mono text-[10px] text-zinc-400">
                  {pdfViewer.pageCount > 0
                    ? `${pdfViewer.pageIndex + 1} / ${pdfViewer.pageCount} 페이지`
                    : '불러오는 중…'}{' '}
                  · {Math.round(pdfZoom * 100)}%
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => setPdfZoom((z) => Math.max(1, Number((z - 0.35).toFixed(2))))}
                  aria-label="축소"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
                >
                  <ZoomOut className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setPdfZoom((z) => Math.min(3.5, Number((z + 0.35).toFixed(2))))}
                  aria-label="확대"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
                >
                  <ZoomIn className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void handleOpenExternalPlayer(pdfViewer.itemId, 0, pdfViewer.relPath)
                  }
                  className="inline-flex h-8 items-center justify-center gap-1 rounded-lg bg-zinc-800 px-2.5 text-[11px] font-semibold text-zinc-100 hover:bg-zinc-700"
                >
                  <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                  <span>외부 앱</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPdfViewer(null)}
                  aria-label="닫기"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </header>

            <div
              className="relative flex flex-1 items-center justify-center overflow-auto bg-zinc-900 p-3"
              onTouchStart={(e) => {
                if (e.touches.length === 2) {
                  const dx = e.touches[0].clientX - e.touches[1].clientX;
                  const dy = e.touches[0].clientY - e.touches[1].clientY;
                  pdfTouchRef.current.startDist = Math.hypot(dx, dy);
                  pdfTouchRef.current.startZoom = pdfZoom;
                } else if (e.touches.length === 1) {
                  pdfTouchRef.current.startDist = 0;
                  pdfTouchRef.current.startX = e.touches[0].clientX;
                }
              }}
              onTouchMove={(e) => {
                if (e.touches.length === 2 && pdfTouchRef.current.startDist > 0) {
                  const dx = e.touches[0].clientX - e.touches[1].clientX;
                  const dy = e.touches[0].clientY - e.touches[1].clientY;
                  const next = Math.max(
                    1,
                    Math.min(3.5, pdfTouchRef.current.startZoom * (Math.hypot(dx, dy) / pdfTouchRef.current.startDist))
                  );
                  setPdfZoom(next);
                }
              }}
              onTouchEnd={(e) => {
                if (
                  pdfTouchRef.current.startDist === 0 &&
                  pdfZoom <= 1.05 &&
                  pdfViewer.pageCount > 1 &&
                  e.changedTouches.length === 1
                ) {
                  const dx = e.changedTouches[0].clientX - pdfTouchRef.current.startX;
                  if (Math.abs(dx) > 60) {
                    const target = pdfViewer.pageIndex + (dx < 0 ? 1 : -1);
                    if (target >= 0 && target < pdfViewer.pageCount) {
                      void renderPdfPageAt(
                        pdfViewer.itemId,
                        pdfViewer.relPath,
                        target,
                        pdfViewer.pageCount
                      );
                    }
                  }
                }
              }}
            >
              {pdfViewer.loading && !pdfViewer.pageDataUrl ? (
                <div className="flex items-center gap-2 text-xs text-zinc-400">
                  <RefreshCw className="h-4 w-4 animate-spin" />
                  <span>페이지 렌더링 중…</span>
                </div>
              ) : pdfViewer.error ? (
                <div className="text-center text-xs text-rose-400">
                  <p>{pdfViewer.error}</p>
                  <button
                    type="button"
                    onClick={() =>
                      void handleOpenExternalPlayer(pdfViewer.itemId, 0, pdfViewer.relPath)
                    }
                    className="mt-3 rounded-xl bg-zinc-800 px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    외부 앱으로 열기
                  </button>
                </div>
              ) : pdfViewer.pageDataUrl ? (
                <img
                  src={pdfViewer.pageDataUrl}
                  alt={`${pdfViewer.fileName} ${pdfViewer.pageIndex + 1}페이지`}
                  style={{
                    width: `${Math.round(pdfZoom * 100)}%`,
                    maxWidth: pdfZoom > 1 ? 'none' : '900px',
                  }}
                  className="mx-auto block h-auto rounded-lg bg-white shadow-2xl"
                />
              ) : null}
            </div>

            {pdfViewer.pageCount > 1 && (
              <footer className="flex items-center justify-between gap-2 border-t border-zinc-800 bg-zinc-950 px-4 py-2.5">
                <button
                  type="button"
                  disabled={pdfViewer.pageIndex <= 0 || pdfViewer.loading}
                  onClick={() =>
                    void renderPdfPageAt(
                      pdfViewer.itemId,
                      pdfViewer.relPath,
                      pdfViewer.pageIndex - 1,
                      pdfViewer.pageCount
                    )
                  }
                  className="inline-flex h-9 items-center gap-1 rounded-xl bg-zinc-800 px-3 text-xs font-semibold text-white hover:bg-zinc-700 disabled:opacity-40"
                >
                  <ChevronLeft className="h-4 w-4" />
                  <span>이전</span>
                </button>
                <div className="flex items-center gap-2 text-xs">
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0, pdfViewer.pageCount - 1)}
                    value={pdfViewer.pageIndex}
                    onChange={(e) =>
                      void renderPdfPageAt(
                        pdfViewer.itemId,
                        pdfViewer.relPath,
                        Number(e.target.value),
                        pdfViewer.pageCount
                      )
                    }
                    className="w-36 accent-rose-500 sm:w-56"
                  />
                  <span className="font-mono text-[11px] text-zinc-300 tabular-nums">
                    {pdfViewer.pageIndex + 1} / {pdfViewer.pageCount}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={pdfViewer.pageIndex >= pdfViewer.pageCount - 1 || pdfViewer.loading}
                  onClick={() =>
                    void renderPdfPageAt(
                      pdfViewer.itemId,
                      pdfViewer.relPath,
                      pdfViewer.pageIndex + 1,
                      pdfViewer.pageCount
                    )
                  }
                  className="inline-flex h-9 items-center gap-1 rounded-xl bg-zinc-800 px-3 text-xs font-semibold text-white hover:bg-zinc-700 disabled:opacity-40"
                >
                  <span>다음</span>
                  <ChevronRight className="h-4 w-4" />
                </button>
              </footer>
            )}
          </div>
        )}
      </dialog>
    </div>
  );
};
