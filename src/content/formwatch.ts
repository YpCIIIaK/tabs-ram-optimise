// Lightweight form-input watcher. Tells the service worker whether this tab has
// unsaved text the user typed, so auto-suspend can skip it. Fires at most once
// per dirty/clean transition — no per-keystroke chatter.

let dirty = false;

function report(next: boolean) {
  if (next === dirty) return;
  dirty = next;
  chrome.runtime.sendMessage({ type: 'form-dirty', dirty }).catch(() => {});
}

function looksLikeInput(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) {
    const t = el.type;
    return t !== 'button' && t !== 'submit' && t !== 'checkbox' && t !== 'radio';
  }
  return false;
}

document.addEventListener(
  'input',
  (e) => {
    if (looksLikeInput(e.target)) report(true);
  },
  true
);

// Submitting or resetting the form clears the unsaved state.
document.addEventListener('submit', () => report(false), true);
document.addEventListener('reset', () => report(false), true);
