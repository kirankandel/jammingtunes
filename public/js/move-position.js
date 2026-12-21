// A number field beside the ↑ ↓ buttons, so a song can go straight to a position instead of
// taking one click per place. It sends a position counted from 1, as the list shows it.

/**
 * @param {{ id: string, position: number, total: number, label: string }} options
 *   position is the song's current place, from 1; total is how many places it can take.
 */
export function positionInput({ id, position, total, label }) {
  const input = document.createElement("input");
  input.type = "number";
  input.className = "move-position";
  input.inputMode = "numeric";
  input.min = "1";
  input.max = String(total);
  input.value = String(position);
  input.disabled = total < 2;
  input.dataset.positionId = id;
  input.dataset.current = String(position);
  input.setAttribute("aria-label", label);
  return input;
}

/**
 * Sends a move when a field in the container changes (Enter, or leaving the field).
 * @param {HTMLElement} container
 * @param {(id: string) => string} moveUrl
 * @param {(message: string) => void} onError
 */
export function attachPositionMoves(container, moveUrl, onError) {
  container.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && event.target.matches("input[data-position-id]")) event.target.blur();
  });
  container.addEventListener("change", async (event) => {
    const input = event.target.closest("input[data-position-id]");
    if (!input) return;
    const position = Number(input.value);
    if (!Number.isInteger(position) || position < 1 || String(position) === input.dataset.current) {
      input.value = input.dataset.current;
      return;
    }
    input.disabled = true;
    try {
      const response = await fetch(moveUrl(input.dataset.positionId), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ position }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "Couldn't move that song.");
    } catch (error) {
      console.error(error);
      onError(error instanceof Error ? error.message : "Couldn't move that song.");
      input.value = input.dataset.current;
      input.disabled = false;
    }
  });
}
