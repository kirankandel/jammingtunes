// @mentions in chat: typing "@" suggests the people in the room, and a mention shows bold in
// that person's chat colour. Names may contain spaces, so a mention is matched against the names
// actually present (longest first) rather than "@ and one word".
import { nameTone } from "./name-tone.js";

const MAX_SUGGESTIONS = 6;

/**
 * Splits a message into plain text and mentions of known people.
 * @param {string} text
 * @param {Array<{seatId: string, name: string}>} people
 * @returns {Array<string | {seatId: string, name: string}>}
 */
export function mentionParts(text, people) {
  const named = people.filter((person) => person.name).sort((a, b) => b.name.length - a.name.length);
  if (named.length === 0 || !text.includes("@")) return [text];
  // One capture group per person, so the match itself says who was named; looking the name up
  // again with a different case rule could miss (e.g. "İ"), and a missing person broke the chat.
  const pattern = new RegExp(`@(?:${named.map((person) => `(${escapeRegExp(person.name)})`).join("|")})(?![\\p{L}\\p{N}])`, "giu");
  const parts = [];
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const person = named[match.slice(1).findIndex((group) => group !== undefined)];
    if (match.index > last) parts.push(text.slice(last, match.index));
    parts.push(person ?? match[0]);
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

/** Parts from mentionParts as DOM nodes, with mentions bold in the mentioned person's colour. */
export function renderMentionParts(parts) {
  return parts.map((part) =>
    typeof part === "string"
      ? document.createTextNode(part)
      : Object.assign(document.createElement("strong"), { className: `chat-mention ${nameTone(part.seatId)}`, textContent: `@${part.name}` }),
  );
}

/**
 * Suggests people while typing "@" in a chat box (WAI-ARIA combobox with a listbox).
 * @param {{ input: HTMLInputElement, people: () => Array<{seatId: string, name: string}> }} options
 */
export function attachMentionComplete({ input, people }) {
  const list = Object.assign(document.createElement("ul"), { className: "mention-list", id: `${input.id}-mentions` });
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "People to mention");
  list.hidden = true;
  input.closest("form").append(list);
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-controls", list.id);
  input.setAttribute("aria-expanded", "false");

  let matches = [];
  let active = 0;

  // The "@word" being typed right before the caret, if any.
  function query() {
    const before = input.value.slice(0, input.selectionStart ?? input.value.length);
    const match = /(?:^|\s)@([\p{L}\p{N} '._-]{0,24})$/u.exec(before);
    return match ? { text: match[1], start: before.length - match[1].length - 1 } : null;
  }

  function update() {
    const typed = query();
    const needle = typed?.text.toLocaleLowerCase() ?? "";
    matches = typed ? people().filter((person) => person.name.toLocaleLowerCase().startsWith(needle)).slice(0, MAX_SUGGESTIONS) : [];
    active = 0;
    render();
  }

  function render() {
    list.hidden = matches.length === 0;
    input.setAttribute("aria-expanded", String(!list.hidden));
    list.replaceChildren(
      ...matches.map((person, index) => {
        const option = Object.assign(document.createElement("li"), {
          className: `mention-option ${nameTone(person.seatId)}`,
          id: `${list.id}-${index}`,
          textContent: `@${person.name}`,
        });
        option.setAttribute("role", "option");
        option.setAttribute("aria-selected", String(index === active));
        return option;
      }),
    );
    if (list.hidden) input.removeAttribute("aria-activedescendant");
    else input.setAttribute("aria-activedescendant", `${list.id}-${active}`);
  }

  function choose(person) {
    const typed = query();
    if (!typed) return;
    const caret = input.selectionStart ?? input.value.length;
    const inserted = `@${person.name} `;
    input.value = input.value.slice(0, typed.start) + inserted + input.value.slice(caret);
    const position = typed.start + inserted.length;
    input.setSelectionRange(position, position);
    matches = [];
    render();
    input.focus();
  }

  input.addEventListener("input", update);
  input.addEventListener("blur", () => setTimeout(() => ((matches = []), render()), 120));
  input.addEventListener("keydown", (event) => {
    if (list.hidden) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      active = (active + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length;
      render();
    } else if (event.key === "Enter" || event.key === "Tab") {
      // Picking a name must not also send the half-written message.
      event.preventDefault();
      event.stopPropagation();
      choose(matches[active]);
    } else if (event.key === "Escape") {
      matches = [];
      render();
    }
  });
  // pointerdown, so the pick lands before the input's blur closes the list.
  list.addEventListener("pointerdown", (event) => {
    const option = event.target.closest(".mention-option");
    if (!option) return;
    event.preventDefault();
    choose(matches[Number(option.id.split("-").at(-1))]);
  });
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
