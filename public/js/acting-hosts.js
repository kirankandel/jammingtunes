// Who has the deck open on another device, on every open deck, with a way to end it.

/** @param {{ list: HTMLElement, mySeatId: () => string | null, onEnd: (person: { seatId: string, name: string }) => void }} options */
export function attachActingHosts({ list, mySeatId, onEnd }) {
  return function render(people) {
    list.hidden = people.length === 0;
    list.replaceChildren(...people.map((person) => (person.seatId === mySeatId() ? myRow() : row(person, onEnd))));
  };
}

function myRow() {
  const item = document.createElement("li");
  item.append(
    Object.assign(document.createElement("span"), { textContent: "You're acting as host" }),
    Object.assign(document.createElement("a"), { className: "text-button", href: "/room.html", textContent: "My room page" }),
  );
  return item;
}

function row(person, onEnd) {
  const item = document.createElement("li");
  const end = Object.assign(document.createElement("button"), { type: "button", className: "text-button", textContent: "End" });
  end.setAttribute("aria-label", `End ${person.name}'s hosting`);
  end.addEventListener("click", () => onEnd(person));
  item.append(Object.assign(document.createElement("span"), { textContent: `${person.name} is acting as host` }), end);
  return item;
}
