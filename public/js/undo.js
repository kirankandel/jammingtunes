// Removing a song is a tap away from a mis-tap, so removals wait a few seconds behind an Undo
// before reaching the server. Pages hide pending songs themselves (see isPending) and re-render.

const UNDO_WINDOW_MS = 5000;

/**
 * @param {{ deleteUrl: (trackId: string) => string, onChange: () => void, onError: (message: string) => void }} options
 */
export function createUndoableRemoval({ deleteUrl, onChange, onError }) {
  const pending = new Map();
  const toast = buildToast();
  let toastTrackId = null;

  async function commit(trackId) {
    if (!pending.has(trackId)) return;
    clearTimeout(pending.get(trackId));
    pending.delete(trackId);
    if (toastTrackId === trackId) hideToast();
    try {
      // keepalive lets the request finish even if the page is closing.
      const response = await fetch(deleteUrl(trackId), { method: "DELETE", keepalive: true });
      // 404: it already played or was removed elsewhere, which is what the guest wanted anyway.
      if (!response.ok && response.status !== 404) {
        onError((await response.json().catch(() => null))?.error ?? "Couldn't remove that song.");
      }
    } catch (error) {
      console.error(error);
      onError("Couldn't reach the host to remove that song.");
    }
    onChange();
  }

  function remove(trackId, title) {
    if (pending.has(trackId)) return;
    pending.set(trackId, setTimeout(() => commit(trackId), UNDO_WINDOW_MS));
    showToast(trackId, title);
    onChange();
  }

  function undo() {
    const trackId = toastTrackId;
    if (!trackId || !pending.has(trackId)) return;
    clearTimeout(pending.get(trackId));
    pending.delete(trackId);
    hideToast();
    onChange();
  }

  function showToast(trackId, title) {
    toastTrackId = trackId;
    toast.text.textContent = `Removed “${title}”.`;
    toast.root.hidden = false;
  }

  function hideToast() {
    toastTrackId = null;
    toast.root.hidden = true;
  }

  toast.undo.addEventListener("click", undo);
  // Leaving the page shouldn't silently cancel a removal the guest meant.
  window.addEventListener("pagehide", () => {
    for (const trackId of [...pending.keys()]) commit(trackId);
  });

  return { remove, isPending: (trackId) => pending.has(trackId) };
}

function buildToast() {
  const root = document.createElement("div");
  root.className = "undo-toast";
  root.setAttribute("role", "status");
  root.hidden = true;
  const text = document.createElement("span");
  text.className = "undo-text";
  const undo = Object.assign(document.createElement("button"), { type: "button", className: "undo-button", textContent: "Undo" });
  root.append(text, undo);
  document.body.append(root);
  return { root, text, undo };
}
