// Popup: live memory savings, quick actions and a per-tab list.
import { PopupState, Settings, RuntimeMessage } from '../../types';

function send<T = any>(msg: RuntimeMessage): Promise<T> {
  return chrome.runtime.sendMessage(msg);
}
function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing`);
  return el;
}

/** Render an MB amount as MB or GB with one decimal. */
function fmtSize(mb: number): { value: string; unit: string } {
  if (mb >= 1024) return { value: (mb / 1024).toFixed(1), unit: 'GB' };
  return { value: String(Math.round(mb)), unit: 'MB' };
}

function badge(t: PopupState['tabs'][number]): string {
  if (t.discarded) return '<span class="badge zzz">suspended</span>';
  if (t.active) return '<span class="badge active">active</span>';
  if (t.protected) return '<span class="badge keep" title="Has unsaved data — kept loaded">kept loaded</span>';
  if (t.audible) return '<span class="badge audio">audio</span>';
  if (t.pinned) return '<span class="badge pin">pinned</span>';
  return '';
}

function metaLine(t: PopupState['tabs'][number]): string {
  if (t.discarded) return t.host || 'suspended';
  if (t.active) return t.host || 'this tab';
  if (t.idleMin != null) {
    const m = t.idleMin;
    const idle = m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
    return `${t.host} · idle ${idle}`;
  }
  return t.host;
}

function renderTabs(state: PopupState): void {
  const ul = $('tabs');
  ul.innerHTML = '';
  if (!state.tabs.length) {
    ul.innerHTML = '<li class="empty">No tabs.</li>';
    return;
  }
  for (const t of state.tabs) {
    const li = document.createElement('li');

    const fav = document.createElement('img');
    fav.className = 'fav';
    if (t.favIconUrl) fav.src = t.favIconUrl;

    const main = document.createElement('div');
    main.className = 't-main';
    main.innerHTML =
      `<div class="t-title">${escapeHtml(t.title)}${badge(t)}</div>` +
      `<div class="t-meta">${escapeHtml(metaLine(t))}</div>`;

    // allowlist star (only meaningful for real http(s) hosts)
    const star = document.createElement('button');
    star.className = 'iconbtn star' + (t.allowlisted ? ' on' : '');
    star.textContent = '★';
    star.title = t.allowlisted ? 'Never suspended — click to allow' : 'Never suspend this site';
    star.disabled = !t.host;
    star.onclick = async () => {
      await send({ type: 'toggle-allow-host', host: t.host, allow: !t.allowlisted });
      await refresh();
    };

    // suspend / wake
    const act = document.createElement('button');
    act.className = 'iconbtn';
    if (t.discarded) {
      act.textContent = '↻';
      act.title = 'Restore tab';
      act.onclick = async () => {
        await send({ type: 'restore-tab', tabId: t.id });
        await refresh();
      };
    } else {
      act.textContent = '💤';
      act.title = 'Suspend tab';
      act.disabled = t.active;
      act.onclick = async () => {
        await send({ type: 'suspend-tab', tabId: t.id });
        await refresh();
      };
    }

    li.append(fav, main, star, act);
    ul.appendChild(li);
  }
}

function render(state: PopupState): void {
  const s = state.settings;
  ($('autoToggle') as HTMLInputElement).checked = s.enabled;
  $('autoState').textContent = s.enabled
    ? `Auto-suspend after ${s.idleMinutes} min idle`
    : 'Auto-suspend off — manual only';
  ($('idle') as HTMLSelectElement).value = String(s.idleMinutes);

  const now = fmtSize(state.mbSavedNow);
  $('savedNow').textContent = now.value;
  $('savedUnit').textContent = now.unit;
  $('heroBasis').textContent = state.calibrated
    ? `measured ≈ ${Math.round(state.perTabMb)} MB/tab on this PC`
    : `estimate ${Math.round(state.perTabMb)} MB/tab — calibrating…`;
  $('suspendedNow').textContent = String(state.suspendedNow);
  $('totalTabs').textContent = String(state.totalTabs);

  $('lifeTabs').textContent = String(state.stats.totalSuspended);
  const life = fmtSize(state.stats.mbSavedTotal);
  $('lifeSaved').textContent = `${life.value} ${life.unit}`;

  renderTabs(state);
}

async function refresh(): Promise<void> {
  const state = await send<PopupState>({ type: 'get-popup-state' });
  render(state);
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!)
  );
}

const WARN_KEY = 'warnDismissed';

async function warnDismissed(): Promise<boolean> {
  const got = await chrome.storage.local.get(WARN_KEY);
  return !!got[WARN_KEY];
}
async function showWarnIfNeeded(enabled: boolean): Promise<void> {
  const show = enabled && !(await warnDismissed());
  $('warn').hidden = !show;
}

async function patchSettings(patch: Partial<Settings>): Promise<void> {
  const current = await send<Settings>({ type: 'get-settings' });
  await send({ type: 'set-settings', settings: { ...current, ...patch } });
  if (patch.enabled !== undefined) await showWarnIfNeeded(patch.enabled);
  await refresh();
}

function wire(): void {
  ($('autoToggle') as HTMLInputElement).addEventListener('change', (e) =>
    patchSettings({ enabled: (e.target as HTMLInputElement).checked })
  );
  ($('idle') as HTMLSelectElement).addEventListener('change', (e) =>
    patchSettings({ idleMinutes: Number((e.target as HTMLSelectElement).value) })
  );
  $('suspendInactive').addEventListener('click', async () => {
    await send({ type: 'suspend-inactive' });
    await refresh();
  });
  $('restoreAll').addEventListener('click', async () => {
    await send({ type: 'restore-all' });
    await refresh();
  });
  $('openOptions').addEventListener('click', (e) => {
    e.preventDefault();
    chrome.runtime.openOptionsPage();
  });
  $('warnOk').addEventListener('click', async () => {
    await chrome.storage.local.set({ [WARN_KEY]: true });
    $('warn').hidden = true;
  });
}

async function start(): Promise<void> {
  wire();
  await refresh();
  const s = await send<Settings>({ type: 'get-settings' });
  await showWarnIfNeeded(s.enabled);
}

start();
