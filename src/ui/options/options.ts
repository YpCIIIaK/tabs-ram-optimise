// Options page: full settings, allowlist management and lifetime stats.
import { Settings, Stats, RuntimeMessage } from '../../types';

function send<T = any>(msg: RuntimeMessage): Promise<T> {
  return chrome.runtime.sendMessage(msg);
}
function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing`);
  return el;
}

let settings: Settings;

function fmtSize(mb: number): string {
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  return `${Math.round(mb)} MB`;
}

function renderStats(stats: Stats): void {
  $('stTabs').textContent = String(stats.totalSuspended);
  $('stSaved').textContent = fmtSize(stats.mbSavedTotal);
}

function renderAllowlist(): void {
  const ul = $('allowlist');
  ul.innerHTML = '';
  if (!settings.allowlist.length) {
    ul.innerHTML = '<li class="empty">No sites yet.</li>';
    return;
  }
  for (const host of settings.allowlist) {
    const li = document.createElement('li');
    const span = document.createElement('span');
    span.textContent = host;
    const rm = document.createElement('button');
    rm.className = 'rm';
    rm.textContent = '✕';
    rm.title = 'Remove';
    rm.onclick = async () => {
      settings.allowlist = settings.allowlist.filter((h) => h !== host);
      await save();
      renderAllowlist();
    };
    li.append(span, rm);
    ul.appendChild(li);
  }
}

function renderSettings(): void {
  ($('enabled') as HTMLInputElement).checked = settings.enabled;
  ($('idle') as HTMLSelectElement).value = String(settings.idleMinutes);
  ($('mbPerTab') as HTMLInputElement).value = String(settings.mbPerTab);
  ($('neverPinned') as HTMLInputElement).checked = settings.neverPinned;
  ($('neverAudible') as HTMLInputElement).checked = settings.neverAudible;
  ($('neverFormInput') as HTMLInputElement).checked = settings.neverFormInput;
  renderAllowlist();
}

async function save(): Promise<void> {
  await send({ type: 'set-settings', settings });
}

function normalizeHost(raw: string): string {
  let v = raw.trim().toLowerCase();
  if (!v) return '';
  try {
    if (/^https?:\/\//.test(v)) v = new URL(v).hostname;
  } catch {
    /* keep raw */
  }
  return v.replace(/^www\./, '');
}

function wire(): void {
  ($('enabled') as HTMLInputElement).addEventListener('change', async (e) => {
    settings.enabled = (e.target as HTMLInputElement).checked;
    await save();
  });
  ($('idle') as HTMLSelectElement).addEventListener('change', async (e) => {
    settings.idleMinutes = Number((e.target as HTMLSelectElement).value);
    await save();
  });
  ($('mbPerTab') as HTMLInputElement).addEventListener('change', async (e) => {
    const n = Number((e.target as HTMLInputElement).value);
    settings.mbPerTab = Math.max(50, Math.min(2000, n || 350));
    ($('mbPerTab') as HTMLInputElement).value = String(settings.mbPerTab);
    await save();
  });
  for (const key of ['neverPinned', 'neverAudible', 'neverFormInput'] as const) {
    ($(key) as HTMLInputElement).addEventListener('change', async (e) => {
      settings[key] = (e.target as HTMLInputElement).checked;
      await save();
    });
  }
  $('allowAdd').addEventListener('click', async () => {
    const input = $('allowInput') as HTMLInputElement;
    const host = normalizeHost(input.value);
    if (host && !settings.allowlist.includes(host)) {
      settings.allowlist.push(host);
      await save();
      renderAllowlist();
    }
    input.value = '';
  });
  ($('allowInput') as HTMLInputElement).addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('allowAdd').click();
  });
  $('clearStats').addEventListener('click', async () => {
    await send({ type: 'clear-stats' });
    renderStats({ totalSuspended: 0, mbSavedTotal: 0 });
  });
}

async function init(): Promise<void> {
  settings = await send<Settings>({ type: 'get-settings' });
  renderSettings();
  renderStats(await send<Stats>({ type: 'get-stats' }));
  wire();
}

init();
