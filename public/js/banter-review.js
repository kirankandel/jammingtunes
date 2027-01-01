// In the deck's settings: the banter lines guests didn't get, for the host to retire or keep, and the
// retired ones, each with a way back.

/**
 * @param {{ reported: HTMLElement, retired: HTMLDetailsElement, status: HTMLElement, badge: HTMLElement }} parts
 * @returns {(review: { reports: number[], retired: number }) => void} fetches the lines when the counts change
 */
export function attachBanterReview({ reported, retired, status, badge }) {
  let shown = null;

  async function load(key) {
    try {
      const response = await fetch("/api/host/banter");
      if (!response.ok) throw new Error(`Loading the banter to review failed with ${response.status}`);
      const lines = await response.json();
      reported.hidden = lines.reported.length === 0;
      reported.querySelector("ul").replaceChildren(...lines.reported.map(renderReported));
      retired.hidden = lines.retired.length === 0;
      retired.querySelector("summary").textContent = lines.retired.length === 1 ? "1 retired line" : `${lines.retired.length} retired lines`;
      retired.querySelector("ul").replaceChildren(...lines.retired.map(({ line, example }) => renderLine(example, [["Bring back", line, "bring-back"]])));
      status.hidden = true;
    } catch (error) {
      console.error(error);
      // The next room update tries again.
      if (shown === key) shown = null;
    }
  }

  function renderReported({ line, example, people }) {
    return renderLine(example, [["Retire", line, "retire"], ["Keep", line, "keep"]], people === 1 ? "1 person didn't get it" : `${people} people didn't get it`);
  }

  function renderLine(example, actions, detail) {
    const item = document.createElement("li");
    const text = Object.assign(document.createElement("span"), { textContent: example });
    if (detail) text.append(Object.assign(document.createElement("small"), { textContent: detail }));
    const buttons = Object.assign(document.createElement("div"), { className: "banter-review-actions" });
    for (const [label, line, decision] of actions) {
      const button = Object.assign(document.createElement("button"), { type: "button", className: "text-button", textContent: label });
      button.setAttribute("aria-label", `${label}: ${example}`);
      button.addEventListener("click", () => decide(line, decision, button));
      buttons.append(button);
    }
    item.append(text, buttons);
    return item;
  }

  async function decide(line, decision, button) {
    button.disabled = true;
    try {
      const response = await fetch("/api/host/banter", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ line, decision }) });
      // Already decided from another deck: the list is about to catch up.
      if (!response.ok && response.status !== 404) throw new Error(`Deciding on a line failed with ${response.status}`);
    } catch (error) {
      console.error(error);
      button.disabled = false;
      status.textContent = "That didn't go through. Try again.";
      status.hidden = false;
    }
  }

  return function render(review) {
    badge.hidden = review.reports.length === 0;
    badge.textContent = String(review.reports.length);
    badge.setAttribute("aria-label", `${review.reports.length} banter to review`);
    const key = JSON.stringify(review);
    if (key === shown) return;
    shown = key;
    load(key);
  };
}
