// TabResurrect service worker.
// Tracks per-tab activity and discards idle background tabs to free memory.
// Discarded tabs stay in the tab strip and reload instantly when clicked.

import {
  DEFAULT_SETTINGS,
  DEFAULT_STATS,
  Settings,
  Stats,
  TabRow,
  PopupState,
  RuntimeMessage,
} from '../types';

const SETTINGS_KEY = 'settings';
const STATS_KEY = 'stats';
const ACTIVE_KEY = 'lastActive'; // session: { [tabId]: epochMs }
const DIRTY_KEY = 'formDirty'; // session: { [tabId]: true }
const POST_KEY = 'postNav'; // session: { [tabId]: true } — top-frame loaded via POST
const ALARM = 'sweep';

// ---- settings & stats (local storage) ---------------------------------------

async function getSettings(): Promise<Settings> {
  const got = await chrome.storage.local.get(SETTINGS_KEY);
  return { ...DEFAULT_SETTINGS, ...(got[SETTINGS_KEY] as Settings | undefined) };
}
async function setSettings(s: Settings): Promise<void> {
  await chrome.storage.local.set({ [SETTINGS_KEY]: s });
}
async function getStats(): Promise<Stats> {
  const got = await chrome.storage.local.get(STATS_KEY);
  return { ...DEFAULT_STATS, ...(got[STATS_KEY] as Stats | undefined) };
}

// Per-tab MB figure: once we have a few real measurements, use their average
// (accurate for this machine); until then fall back to the configured estimate.
// Every branch is guarded so the result is always a finite, positive number.
function estimateMb(settings: Settings): number {
  const v = settings.mbPerTab;
  return Number.isFinite(v) && v > 0 ? v : DEFAULT_SETTINGS.mbPerTab;
}
function measuredAvg(stats: Stats): number | null {
  if (stats.measuredCount < 3 || !(stats.measuredMb > 0)) return null;
  const avg = stats.measuredMb / stats.measuredCount;
  return Number.isFinite(avg) && avg > 0 ? avg : null;
}
function calibratedPerTab(stats: Stats, settings: Settings): number {
  return measuredAvg(stats) ?? estimateMb(settings);
}

async function recordSuspend(measuredMb: number | null): Promise<void> {
  const [s, settings] = await Promise.all([getStats(), getSettings()]);
  s.totalSuspended += 1;
  if (measuredMb != null) {
    s.measuredMb += measuredMb;
    s.measuredCount += 1;
    s.mbSavedTotal += measuredMb;
  } else {
    s.mbSavedTotal += calibratedPerTab(s, settings);
  }
  await chrome.storage.local.set({ [STATS_KEY]: s });
}

// ---- per-tab activity (session storage) -------------------------------------

async function getMap(key: string): Promise<Record<string, number | boolean>> {
  const got = await chrome.storage.session.get(key);
  return (got[key] as Record<string, number | boolean>) ?? {};
}
async function touch(tabId: number): Promise<void> {
  const m = (await getMap(ACTIVE_KEY)) as Record<string, number>;
  m[tabId] = Date.now();
  await chrome.storage.session.set({ [ACTIVE_KEY]: m });
}
async function forget(tabId: number): Promise<void> {
  const active = (await getMap(ACTIVE_KEY)) as Record<string, number>;
  const dirty = (await getMap(DIRTY_KEY)) as Record<string, boolean>;
  const post = (await getMap(POST_KEY)) as Record<string, boolean>;
  delete active[tabId];
  delete dirty[tabId];
  delete post[tabId];
  await chrome.storage.session.set({
    [ACTIVE_KEY]: active,
    [DIRTY_KEY]: dirty,
    [POST_KEY]: post,
  });
}
async function setFlag(key: string, tabId: number, on: boolean): Promise<void> {
  const m = (await getMap(key)) as Record<string, boolean>;
  if (on) m[tabId] = true;
  else delete m[tabId];
  await chrome.storage.session.set({ [key]: m });
}
const setDirty = (tabId: number, dirty: boolean) => setFlag(DIRTY_KEY, tabId, dirty);

// ---- helpers ----------------------------------------------------------------

function hostOf(url: string | undefined): string {
  if (!url) return '';
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

// chrome://, edge://, the Web Store and already-discarded tabs cannot be discarded.
function isDiscardable(tab: chrome.tabs.Tab): boolean {
  if (tab.discarded || tab.active) return false;
  const url = tab.url ?? tab.pendingUrl ?? '';
  if (!/^https?:/i.test(url)) return false;
  if (/^https?:\/\/chrome\.google\.com\/webstore/i.test(url)) return false;
  if (/^https?:\/\/chromewebstore\.google\.com/i.test(url)) return false;
  return true;
}

async function eligibleForAuto(
  tab: chrome.tabs.Tab,
  s: Settings,
  dirty: Record<string, boolean>,
  post: Record<string, boolean>
): Promise<boolean> {
  if (!isDiscardable(tab)) return false;
  if (s.neverPinned && tab.pinned) return false;
  if (s.neverAudible && tab.audible) return false;
  if (s.neverFormInput && tab.id != null && (dirty[tab.id] || post[tab.id])) return false;
  if (s.allowlist.includes(hostOf(tab.url))) return false;
  return true;
}

async function availBytes(): Promise<number | null> {
  try {
    const info = await chrome.system.memory.getInfo();
    return info.availableCapacity;
  } catch {
    return null;
  }
}
const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function discardTab(tabId: number): Promise<boolean> {
  // Measure the real RAM freed for the first handful of discards to calibrate the
  // per-tab figure; after that, skip the measurement so sweeps stay fast.
  const stats = await getStats();
  const measure = stats.measuredCount < 8;
  const before = measure ? await availBytes() : null;

  try {
    await chrome.tabs.discard(tabId);
  } catch {
    return false;
  }

  let freedMb: number | null = null;
  if (before != null) {
    await delay(900); // let the renderer process tear down and RAM be reclaimed
    const after = await availBytes();
    if (after != null) {
      const d = (after - before) / 1e6;
      // Keep only plausible single-tab values; system memory is noisy and other
      // processes may allocate/free during the window.
      if (d >= 30 && d <= 1500) freedMb = d;
    }
  }

  await recordSuspend(freedMb);
  await refreshBadge();
  return true;
}

// ---- auto-suspend sweep ------------------------------------------------------

async function sweep(): Promise<void> {
  const s = await getSettings();
  if (!s.enabled) return;
  const now = Date.now();
  const idleMs = s.idleMinutes * 60_000;
  const active = (await getMap(ACTIVE_KEY)) as Record<string, number>;
  const dirty = (await getMap(DIRTY_KEY)) as Record<string, boolean>;
  const post = (await getMap(POST_KEY)) as Record<string, boolean>;
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (tab.id == null) continue;
    const last = active[tab.id] ?? now; // unseen tabs start their clock now
    if (now - last < idleMs) continue;
    if (!(await eligibleForAuto(tab, s, dirty, post))) continue;
    await discardTab(tab.id);
  }
}

// ---- badge ------------------------------------------------------------------

async function refreshBadge(): Promise<void> {
  const tabs = await chrome.tabs.query({ discarded: true });
  const n = tabs.length;
  await chrome.action.setBadgeText({ text: n ? String(n) : '' });
  await chrome.action.setBadgeBackgroundColor({ color: '#1f6feb' });
}

// ---- popup state ------------------------------------------------------------

async function buildPopupState(): Promise<PopupState> {
  const [s, stats] = await Promise.all([getSettings(), getStats()]);
  const active = (await getMap(ACTIVE_KEY)) as Record<string, number>;
  const dirty = (await getMap(DIRTY_KEY)) as Record<string, boolean>;
  const post = (await getMap(POST_KEY)) as Record<string, boolean>;
  const now = Date.now();

  const winTabs = await chrome.tabs.query({ currentWindow: true });
  const rows: TabRow[] = winTabs.map((t) => {
    const host = hostOf(t.url);
    const last = t.id != null ? active[t.id] : undefined;
    const prot = t.id != null && !t.active && (!!dirty[t.id] || !!post[t.id]);
    return {
      id: t.id ?? -1,
      title: t.title || host || '(untitled)',
      url: t.url ?? '',
      host,
      favIconUrl: t.favIconUrl,
      active: !!t.active,
      pinned: !!t.pinned,
      audible: !!t.audible,
      discarded: !!t.discarded,
      idleMin:
        t.active || last == null ? undefined : Math.floor((now - last) / 60_000),
      allowlisted: host ? s.allowlist.includes(host) : false,
      protected: prot,
    };
  });
  // Idle background tabs first, then active/pinned; keeps the actionable ones on top.
  rows.sort((a, b) => (b.idleMin ?? -1) - (a.idleMin ?? -1));

  // Counts reflect the window the user is looking at (matching the list above).
  const suspendedNow = winTabs.filter((t) => t.discarded).length;
  const perTabMb = calibratedPerTab(stats, s);

  return {
    settings: s,
    stats,
    tabs: rows,
    suspendedNow,
    mbSavedNow: suspendedNow * perTabMb,
    perTabMb,
    calibrated: measuredAvg(stats) != null,
    totalTabs: winTabs.length,
  };
}

// ---- manual commands --------------------------------------------------------

async function suspendInactive(): Promise<void> {
  const s = await getSettings();
  const dirty = (await getMap(DIRTY_KEY)) as Record<string, boolean>;
  const post = (await getMap(POST_KEY)) as Record<string, boolean>;
  const tabs = await chrome.tabs.query({ currentWindow: true });
  for (const tab of tabs) {
    if (tab.id == null) continue;
    // Manual "suspend inactive" ignores the idle timer but still respects the
    // safety guards (pinned/audio/forms/allowlist) the user configured.
    if (!(await eligibleForAuto(tab, s, dirty, post))) continue;
    await discardTab(tab.id);
  }
}

async function restoreAll(): Promise<void> {
  const tabs = await chrome.tabs.query({ discarded: true });
  for (const tab of tabs) {
    if (tab.id == null) continue;
    try {
      await chrome.tabs.reload(tab.id);
    } catch {
      /* ignore */
    }
  }
  await refreshBadge();
}

async function toggleAllowHost(host: string, allow: boolean): Promise<void> {
  const s = await getSettings();
  const set = new Set(s.allowlist);
  if (allow) set.add(host);
  else set.delete(host);
  s.allowlist = [...set];
  await setSettings(s);
}

// ---- message router ---------------------------------------------------------

chrome.runtime.onMessage.addListener((msg: RuntimeMessage | { type: string }, sender, send) => {
  (async () => {
    switch (msg.type) {
      case 'form-dirty': {
        const tabId = sender.tab?.id;
        if (tabId != null) await setDirty(tabId, !!(msg as any).dirty);
        send({ ok: true });
        break;
      }
      case 'get-popup-state':
        send(await buildPopupState());
        break;
      case 'suspend-tab':
        send({ ok: await discardTab((msg as any).tabId) });
        break;
      case 'restore-tab':
        try {
          await chrome.tabs.reload((msg as any).tabId);
          await refreshBadge();
          send({ ok: true });
        } catch {
          send({ ok: false });
        }
        break;
      case 'suspend-inactive':
        await suspendInactive();
        send({ ok: true });
        break;
      case 'restore-all':
        await restoreAll();
        send({ ok: true });
        break;
      case 'toggle-allow-host':
        await toggleAllowHost((msg as any).host, (msg as any).allow);
        send({ ok: true });
        break;
      case 'get-settings':
        send(await getSettings());
        break;
      case 'set-settings':
        await setSettings((msg as any).settings);
        await scheduleAlarm();
        send({ ok: true });
        break;
      case 'get-stats':
        send(await getStats());
        break;
      case 'clear-stats':
        await chrome.storage.local.set({ [STATS_KEY]: DEFAULT_STATS });
        send({ ok: true });
        break;
      default:
        send({ ok: false });
    }
  })();
  return true; // async response
});

// ---- activity tracking & lifecycle ------------------------------------------

chrome.tabs.onActivated.addListener(({ tabId }) => void touch(tabId));
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === 'complete' || info.audible !== undefined) void touch(tabId);
  if (info.discarded) void refreshBadge();
});
chrome.tabs.onRemoved.addListener((tabId) => {
  void forget(tabId);
  void refreshBadge();
});
chrome.windows.onFocusChanged.addListener(async (winId) => {
  if (winId === chrome.windows.WINDOW_ID_NONE) return;
  const [tab] = await chrome.tabs.query({ active: true, windowId: winId });
  if (tab?.id != null) await touch(tab.id);
});

// A top-frame navigation made with POST (e.g. the page shown right after
// submitting a form) cannot be safely reloaded — discarding it would trigger a
// "confirm form resubmission" or lose the result. We can't detect this from the
// page, so we watch the request method here and protect such tabs automatically.
chrome.webRequest.onBeforeRequest.addListener(
  (d) => {
    if (d.tabId < 0 || d.frameId !== 0) return;
    void setFlag(POST_KEY, d.tabId, d.method === 'POST');
  },
  { urls: ['<all_urls>'], types: ['main_frame'] }
);

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === ALARM) void sweep();
});

async function scheduleAlarm(): Promise<void> {
  // Check at most once a minute; the idle threshold itself can be much longer.
  await chrome.alarms.create(ALARM, { periodInMinutes: 1 });
}

async function init(): Promise<void> {
  await scheduleAlarm();
  // Seed activity clock so freshly opened tabs aren't suspended immediately.
  const tabs = await chrome.tabs.query({});
  const now = Date.now();
  const m: Record<string, number> = {};
  for (const t of tabs) if (t.id != null) m[t.id] = now;
  await chrome.storage.session.set({ [ACTIVE_KEY]: m });
  await refreshBadge();
}

chrome.runtime.onInstalled.addListener(() => void init());
chrome.runtime.onStartup.addListener(() => void init());
