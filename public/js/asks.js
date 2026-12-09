// Guests' requests to the host, e.g. "Emma and Jack ask to pause", shown on the deck and to
// co-hosts. Pause and resume get a one-click button; volume asks are answered with the volume
// control, which clears them on the server. Anyone with host powers can dismiss one.

const ASK_TEXT = { pause: "to pause", resume: "to resume", louder: "to turn it up", quieter: "to turn it down" };
const ASK_ACTION = { pause: "Pause", resume: "Resume" };

/**
 * @param {HTMLUListElement} list
 * @param {{ act: (kind: "pause" | "resume") => void | Promise<void> }} handlers
 */
export function attachAsks(list, { act }) {
  list.addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-ask-action]");
    if (!button) return;
    // Pausing or resuming clears the ask on the server by itself; dismissing clears it explicitly.
    if (button.dataset.askAction === "act") return act(button.dataset.kind);
    button.disabled = true;
    try {
      const response = await fetch(`/api/host/asks/${button.dataset.kind}`, { method: "DELETE" });
      if (!response.ok) throw new Error(`Dismiss failed with ${response.status}`);
    } catch (error) {
      console.error(error);
      button.disabled = false;
    }
  });

  /** @param {Array<{kind: string, names: string[]}>} asks */
  return function renderAsks(asks) {
    list.hidden = asks.length === 0;
    list.replaceChildren(...asks.map(renderAsk));
  };
}

function renderAsk(ask) {
  const item = document.createElement("li");
  item.className = "ask";
  const text = Object.assign(document.createElement("span"), { className: "ask-text" });
  text.append(
    Object.assign(document.createElement("strong"), { textContent: joinNames(ask.names) }),
    ` ${ask.names.length === 1 ? "asks" : "ask"} ${ASK_TEXT[ask.kind]}`,
  );
  item.append(text);
  if (ASK_ACTION[ask.kind]) item.append(askButton(ASK_ACTION[ask.kind], "act", ask.kind));
  item.append(askButton("Dismiss", "dismiss", ask.kind));
  return item;
}

function askButton(label, action, kind) {
  const button = Object.assign(document.createElement("button"), { type: "button", className: "text-button", textContent: label });
  button.dataset.askAction = action;
  button.dataset.kind = kind;
  return button;
}

function joinNames(names) {
  if (names.length <= 2) return names.join(" and ");
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
}
