// Shared types for TabResurrect.

export interface Settings {
  /** Master auto-suspend switch. When off, tabs are only suspended manually. */
  enabled: boolean;
  /** Suspend a background tab after it has been idle this many minutes. */
  idleMinutes: number;
  /** Never auto-suspend pinned tabs. */
  neverPinned: boolean;
  /** Never auto-suspend tabs that are playing audio. */
  neverAudible: boolean;
  /** Never auto-suspend a tab that has unsaved form input (best-effort). */
  neverFormInput: boolean;
  /** Per-tab memory estimate (MB) used for the savings metric. */
  mbPerTab: number;
  /** Domains that are never auto-suspended. */
  allowlist: string[];
}

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  idleMinutes: 30,
  neverPinned: true,
  neverAudible: true,
  neverFormInput: true,
  mbPerTab: 350,
  allowlist: [],
};

export interface Stats {
  /** Lifetime count of tabs auto/manually suspended. */
  totalSuspended: number;
  /** Lifetime estimated MB freed (sum of mbPerTab at each suspend). */
  mbSavedTotal: number;
}

export const DEFAULT_STATS: Stats = { totalSuspended: 0, mbSavedTotal: 0 };

/** Snapshot of one tab for the popup list. */
export interface TabRow {
  id: number;
  title: string;
  url: string;
  host: string;
  favIconUrl?: string;
  active: boolean;
  pinned: boolean;
  audible: boolean;
  discarded: boolean;
  /** Minutes since last activity (undefined for the active tab). */
  idleMin?: number;
  allowlisted: boolean;
  /** Held loaded because it has unsaved input / a leave-warning / POST result. */
  protected: boolean;
}

export interface PopupState {
  settings: Settings;
  stats: Stats;
  /** Tabs in the current window. */
  tabs: TabRow[];
  /** Currently suspended tab count across all windows. */
  suspendedNow: number;
  /** Live estimated MB freed right now (suspendedNow * mbPerTab). */
  mbSavedNow: number;
  totalTabs: number;
}

export type RuntimeMessage =
  | { type: 'get-popup-state' }
  | { type: 'suspend-tab'; tabId: number }
  | { type: 'restore-tab'; tabId: number }
  | { type: 'suspend-inactive' }
  | { type: 'restore-all' }
  | { type: 'toggle-allow-host'; host: string; allow: boolean }
  | { type: 'get-settings' }
  | { type: 'set-settings'; settings: Settings }
  | { type: 'get-stats' }
  | { type: 'clear-stats' };
