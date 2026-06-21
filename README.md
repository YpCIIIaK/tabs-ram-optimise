# TabResurrect — Tab Suspender & Memory Saver

Chromium spends roughly 300–500 MB of RAM per open tab. TabResurrect suspends
idle background tabs to give that memory back to the system, then reloads them
instantly when you return. It shows exactly how much RAM you're saving.

## What it does

- **Auto-suspend** background tabs after a configurable idle time (default 30 min).
- **Live savings metric** — estimated RAM freed right now and over the lifetime.
- **Per-tab control** — suspend or wake any tab from the popup; star a site to
  never suspend it.
- **Safety guards** — never suspends the active tab, and optionally skips pinned
  tabs, tabs playing audio, tabs where you typed text, and tabs loaded by
  submitting a form (POST) that can't be safely reloaded.
- Uses Chrome's native `tabs.discard`, so suspended tabs stay in the tab strip
  and the back/forward history is preserved.

## How suspending works

A suspended tab is *discarded*: Chrome drops its renderer process (freeing the
memory) but keeps the tab entry. Clicking it reloads the page.

MV3 has no API for real per-tab memory, so the figure is `suspended tabs ×
per-tab MB`. To keep it honest, the per-tab number **self-calibrates**: for the
first several discards TabResurrect samples system free memory (via
`system.memory`) right before and after, and once it has a few plausible
measurements it switches from the starting estimate to the measured average for
your machine. The popup shows which basis is in use.

## Build

```bash
npm install
npm run build -w @ext-suite/tab-resurrect
```

Load `apps/tab-resurrect/dist` via `chrome://extensions` → Developer mode →
Load unpacked.

## Permissions

- `tabs` — list tabs and call `tabs.discard` / `tabs.reload`.
- `storage` — settings, lifetime stats, per-tab activity timers.
- `alarms` — the once-a-minute idle sweep.
- `webRequest` + `<all_urls>` — detect top-frame POST navigations to protect them.
- `system.memory` — sample free RAM to calibrate the per-tab savings figure.
- content script `formwatch.js` — flags tabs where the user typed text so they
  aren't suspended.
