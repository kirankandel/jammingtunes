// The button that switches a song between Up next and its owner's saved list. The server swaps it
// with the owner's last queued song or first saved song; the lists redraw from the room update.

/**
 * @param {{ id: string, text: string, label: string, className: string }} options
 */
export function swapButton({ id, text, label, className }) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = text;
  button.dataset.swapId = id;
  button.setAttribute("aria-label", label);
  return button;
}

/**
 * @param {HTMLElement} container
 * @param {(id: string) => string} swapUrl
 * @param {(message: string) => void} onError
 */
export function attachSwapButtons(container, swapUrl, onError) {
  container.addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-swap-id]");
    if (!button) return;
    button.disabled = true;
    try {
      const response = await fetch(swapUrl(button.dataset.swapId), { method: "POST" });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "Couldn't switch that song.");
    } catch (error) {
      console.error(error);
      onError(error instanceof Error ? error.message : "Couldn't switch that song.");
      button.disabled = false;
    }
  });
}
