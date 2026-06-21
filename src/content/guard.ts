// MAIN world. Detects pages that ask to confirm before leaving (a beforeunload
// handler) — the universal signal that a page holds unsaved state. Discarding
// such a tab would silently bypass that warning and lose the user's work, so we
// flag it to the service worker (via the isolated formwatch bridge) and keep it
// loaded. Runs at document_start so we patch before the page registers anything.

let announced = false;
function announce(): void {
  if (announced) return;
  announced = true;
  window.postMessage({ __tabresurrect: 'protect' }, '*');
}

const origAdd = window.addEventListener;
window.addEventListener = function (this: Window, type: string, ...rest: any[]) {
  if (type === 'beforeunload') announce();
  return (origAdd as any).call(this, type, ...rest);
} as typeof window.addEventListener;

// Some pages assign window.onbeforeunload directly instead of addEventListener.
let onbu: unknown = null;
try {
  Object.defineProperty(window, 'onbeforeunload', {
    configurable: true,
    get() {
      return onbu;
    },
    set(v) {
      onbu = v;
      if (v) announce();
    },
  });
} catch {
  /* property locked down — fall back to the addEventListener hook only */
}
